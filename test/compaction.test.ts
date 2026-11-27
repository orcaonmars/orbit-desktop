import { expect, it } from 'vitest';
import type { Message } from '../src/shared';
import { activeSummary, compactionCut, contextTurns, estimateContext, estimateTokens, shouldCompact,
  summaryTurnId, transcriptForSummary, validSummary } from '../src/main/compaction';
import { contextLabel } from '../src/ui/utility-panels';

const turn = (id: string, role: Message['role'], text = id): Message => ({ id, role, text, status: 'done' });
const task = (count: number) => Array.from({ length: count }, (_, index) =>
  turn('m' + index, index % 3 === 0 ? 'user' : index % 3 === 1 ? 'assistant' : 'tool'));

it('estimates tokens on the high side and triggers at 80 percent', () => {
  expect(estimateTokens('x'.repeat(360))).toBe(100);
  expect(estimateContext('abc', [{ text: 'abcd' }])).toBe(1 + 2 + 4);
  expect(shouldCompact(7999, 10_000)).toBe(false);
  expect(shouldCompact(8000, 10_000)).toBe(true);
  expect(shouldCompact(9000, undefined)).toBe(false);
});

it('keeps recent turns and never cuts between a tool request and its result', () => {
  const messages = task(20);
  const cut = compactionCut(messages)!;
  expect(cut.from).toBe(0);
  expect(messages[cut.to].role).not.toBe('tool');
  expect(messages.length - cut.to).toBeGreaterThanOrEqual(6);
  expect(cut.upTo).toBe(messages[cut.to - 1].id);
  expect(compactionCut(task(8))).toBeUndefined();
});

it('continues from an earlier summary instead of summarizing the same messages twice', () => {
  const messages = task(30);
  const first = compactionCut(messages)!;
  const summary = { text: 'notes', upTo: first.upTo, created: 1, replaced: first.to };
  expect(compactionCut(messages, summary)).toBeUndefined();
  const longer = task(45);
  const second = compactionCut(longer, summary)!;
  expect(second.from).toBe(first.to);
});

it('sends the summary in place of older messages', () => {
  const messages = task(20);
  const summary = { text: 'Goal: fix the parser', upTo: 'm9', created: 1, replaced: 10 };
  const turns = contextTurns(messages, summary);
  expect(turns[0].id).toBe(summaryTurnId);
  expect(turns[0].role).toBe('user');
  expect(turns[0].text).toContain('Goal: fix the parser');
  expect(turns[1].role).not.toBe('tool');
  expect(turns.some(item => item.id === 'm5')).toBe(false);
  expect(turns.at(-1)?.id).toBe('m19');
});

it('ignores a summary whose cut point is not on the current branch', () => {
  const messages = task(12);
  const summary = { text: 'notes', upTo: 'elsewhere', created: 1, replaced: 4 };
  expect(activeSummary(messages, summary)).toBeUndefined();
  expect(contextTurns(messages, summary)).toEqual(messages);
});

it('builds a transcript without dividers or failed replies and shortens long tool output', () => {
  const messages = [turn('a', 'user', 'Fix it'), { ...turn('b', 'assistant', 'oops'), status: 'error' as const },
    { ...turn('c', 'assistant', 'divider'), displayOnly: true }, turn('d', 'tool', 'x'.repeat(5000))];
  const text = transcriptForSummary(messages, { text: 'Earlier notes', upTo: 'z', created: 1, replaced: 2 });
  expect(text).toContain('Earlier summary:\nEarlier notes');
  expect(text).toContain('Owner:\nFix it');
  expect(text).not.toContain('oops');
  expect(text).not.toContain('divider');
  expect(text).toContain('[shortened]');
  expect(text.length).toBeLessThan(3000);
  expect(transcriptForSummary([turn('a', 'user', 'y'.repeat(500))], undefined, 100)).toContain('[The oldest part is left out]');
});

it('validates saved summaries', () => {
  expect(validSummary({ text: 'a', upTo: 'm1', created: 1, replaced: 3 })).toBe(true);
  expect(validSummary({ text: '', upTo: 'm1', created: 1, replaced: 3 })).toBe(false);
  expect(validSummary({ text: 'a', upTo: 'm1', created: 1, replaced: -1 })).toBe(false);
  expect(validSummary('notes')).toBe(false);
});

it('labels the context meter with token counts', () => {
  expect(contextLabel(12_400, 32_000, 39, true)).toBe('About 12,400 of 32,000 tokens used (39%). Orbit summarizes older work at 80%. Select to summarize now.');
  expect(contextLabel(6000, 8000, 75, false)).toContain('Older messages may be left out.');
});
