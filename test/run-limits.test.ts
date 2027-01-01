import { describe, expect, it } from 'vitest';
import { estimateTokens, summaryTurnId } from '../src/main/compaction';
import { recentTurns, unknownContext } from '../src/main/run-limits';
import { replyWatch } from '../src/continuity-status';
import type { Message } from '../src/shared';

const turn = (id: number | string, role: Message['role'] = 'user', text = 'Word '.repeat(8)): Message => ({ id: String(id), role, text });
const chat = (count: number, text?: string) => Array.from({ length: count }, (_, i) => turn(i, i % 2 ? 'assistant' : 'user', text));
const ids = (messages: Message[]) => messages.map(message => message.id);

describe('what goes out with a request', () => {
  it('sends a long chat of short messages whole', () => {
    const messages = chat(300);
    expect(recentTurns(messages)).toEqual({ turns: messages, left: 0 });
  });

  it('keeps the newest messages that fit and counts the others', () => {
    const { turns, left } = recentTurns(chat(100, 'a'.repeat(3600)), 20_000);
    expect(left).toBe(100 - turns.length);
    expect(ids(turns)).toEqual(ids(chat(100).slice(left)));
    expect(turns.reduce((sum, item) => sum + estimateTokens(item.text), 0)).toBeLessThanOrEqual(16_000);
    expect(turns.length).toBeGreaterThan(10);
  });

  it('makes room for the instructions', () => {
    const messages = chat(100, 'a'.repeat(3600));
    expect(recentTurns(messages, 20_000, 'b'.repeat(36_000)).left).toBeGreaterThan(recentTurns(messages, 20_000).left);
  });

  it('never loses what the owner asked for in a long task', () => {
    const steps = Array.from({ length: 80 }, (_, i) => [
      { ...turn('call' + i, 'assistant', ''), toolCalls: [{ id: 'c' + i, name: 'read_file', arguments: '{}' }] }, { ...turn('result' + i, 'tool', 'x'.repeat(1900)), toolId: 'c' + i }]).flat();
    const { turns, left } = recentTurns([turn('ask'), ...steps], 8000);
    expect(turns[0].id).toBe('ask');
    expect(turns[1].role).toBe('assistant');
    expect(turns.at(-1)?.id).toBe('result79');
    expect(left).toBeGreaterThan(0);
  });

  it('keeps the summary first and sends the newest message even when it is too long', () => {
    const summary = turn(summaryTurnId);
    expect(ids(recentTurns([summary, ...chat(10), turn('new', 'user', 'a'.repeat(900_000))], 4000).turns)).toEqual([summaryTurnId, 'new']);
  });

  it('counts Chinese as about one token for each character', () => {
    expect(estimateTokens('你好世界')).toBe(4);
    expect(estimateTokens('abcdefghij')).toBe(3);
    const messages = chat(100, '字'.repeat(3000));
    expect(recentTurns(messages).turns.length).toBeLessThanOrEqual(unknownContext / 3000);
  });
});

it('says under the reply that older messages were not sent', () => {
  const facts = { enabled: true, status: 'done', stallSeconds: 90 } as const;
  expect(replyWatch({ ...facts, leftOut: 12 })?.detail).toBe('The oldest 12 messages didn’t fit, so they weren’t sent.');
  expect(replyWatch({ ...facts, leftOut: 1 })?.detail).toBe('The oldest message didn’t fit, so it wasn’t sent.');
  expect(replyWatch(facts)).toBeUndefined();
});
