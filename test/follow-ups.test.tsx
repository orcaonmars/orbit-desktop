import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { followUps } from '../src/follow-up';
import { screenshotDraft, screenshotPreset, screenshotWords, type ScreenshotResult } from '../src/screenshot-results';
import type { Message } from '../src/shared';
import { FollowUpChips } from '../src/ui/follow-up-chips';
import { ScreenshotPresets, ScreenshotReview } from '../src/ui/screenshot-review';
import { decodeHistory, defaultData } from '../src/main/history-codec';
import { ThoughtLine } from '../src/ui/visuals';

const chat = { mode: 'chat' as const };
const ask = (text: string, extra: Partial<Message> = {}): Message => ({ id: 'q', role: 'user', text, status: 'done', ...extra });
const answer = (text: string, extra: Partial<Message> = {}): Message => ({ id: 'a', role: 'assistant', text, status: 'done', ...extra });

describe('follow-up questions', () => {
  it('picks a fixed pair from bounded cues and never quotes the reply', () => {
    expect(followUps(chat, [ask('Fix my loop'), answer('Try this:\n```js\nfor (;;) {}\n```')], 1)).toEqual(['How do I test it?', 'What could break?']);
    expect(followUps(chat, [ask('Plan a trip to Lisbon'), answer('Day one: the old town.')], 1)).toEqual(['What should I book?', 'Where can I save?']);
    expect(followUps(chat, [ask('Hi'), answer('Hello there.')], 1)).toEqual(['What’s an example?', 'Why does that matter?']);
    expect(followUps(chat, [ask('What’s an example?'), answer('Here is one.')], 1)).toEqual(['What am I missing?', 'Why does that matter?']);
  });

  it('stays out of tasks, temporary chats, unfinished or tool replies and screenshot presets', () => {
    const pair = [ask('Hi'), answer('Hello.')];
    expect(followUps({ mode: 'act' }, pair, 1)).toEqual([]);
    expect(followUps({ mode: 'chat', temporary: true }, pair, 1)).toEqual([]);
    expect(followUps(undefined, pair, 1)).toEqual([]);
    for (const patch of [{ status: 'streaming' as const }, { error: 'x' }, { displayOnly: true }, { budgetReached: true },
      { toolCalls: [{ id: 't', name: 'read_file', arguments: '{}' }] }, { text: '   ' }]) {
      expect(followUps(chat, [ask('Hi'), answer('Hello.', patch as Partial<Message>)], 1)).toEqual([]);
    }
    expect(followUps(chat, [ask(screenshotDraft('notes', '')), answer('Photo | Heading | Paragraph')], 1)).toEqual([]);
    expect(followUps(chat, [answer('Hello.')], 0)).toEqual([]);
  });

  it('fills only an empty message box', () => {
    const empty = renderToStaticMarkup(<FollowUpChips questions={['Why?']} draft="" use={() => {}}/>);
    expect(empty).toContain('aria-label="Suggested follow-up questions"');
    expect(empty).not.toContain('disabled');
    expect(renderToStaticMarkup(<FollowUpChips questions={['Why?']} draft="typing" use={() => {}}/>)).toContain('disabled');
    expect(renderToStaticMarkup(<FollowUpChips questions={[]} draft="" use={() => {}}/>)).toBe('');
  });

  it('keeps the off switch across restarts and ignores a damaged value', () => {
    expect(decodeHistory(JSON.stringify({ ...defaultData(), hideFollowUps: true })).data.hideFollowUps).toBe(true);
    expect(decodeHistory(JSON.stringify({ ...defaultData(), hideFollowUps: 'yes' })).data.hideFollowUps).toBe(false);
  });

  it('keeps Always show thinking the same way, and off until it is chosen', () => {
    expect(defaultData().showThinking).toBeUndefined();
    expect(decodeHistory(JSON.stringify({ ...defaultData(), showThinking: true })).data.showThinking).toBe(true);
    expect(decodeHistory(JSON.stringify({ ...defaultData(), showThinking: 1 })).data.showThinking).toBe(false);
    const closed = renderToStaticMarkup(<ThoughtLine text="Count the birds." milliseconds={8000}/>);
    expect(closed).toContain('Thought for 8 seconds');
    expect(closed).toContain('hidden=""');
    const open = renderToStaticMarkup(<ThoughtLine text="Count the birds." milliseconds={8000} shown/>);
    expect(open).toContain('aria-expanded="true"');
    expect(open).not.toContain('hidden=""');
  });

  it('takes every text size on offer, and no other', () => {
    for (const zoom of [.85, 1.15, 1.5, 2]) expect(decodeHistory(JSON.stringify({ ...defaultData(), zoom })).data.zoom).toBe(zoom);
    expect(decodeHistory(JSON.stringify({ ...defaultData(), zoom: .5 })).data.zoom).not.toBe(.5);
  });

  it('keeps Reduce motion the same way, and leaves it to the computer until it is chosen', () => {
    expect(defaultData().reduceMotion).toBeUndefined();
    expect(decodeHistory(JSON.stringify({ ...defaultData(), reduceMotion: true })).data.reduceMotion).toBe(true);
    expect(decodeHistory(JSON.stringify({ ...defaultData(), reduceMotion: 1 })).data.reduceMotion).toBe(false);
  });
});

describe('screenshot results on the PC', () => {
  it('toggles a preset on and back to the person’s own words', () => {
    const words = 'Only the December ones.';
    const draft = screenshotDraft('receipts', words);
    expect(screenshotWords(draft)).toBe(words);
    expect(screenshotWords(words)).toBe(words);
    const html = renderToStaticMarkup(<ScreenshotPresets draft={draft} setDraft={() => {}}/>);
    expect(html).toContain('aria-pressed="true">Receipts');
    expect(html).toContain('aria-pressed="false">Chat timeline');
    expect(screenshotPreset(screenshotDraft('timeline', words))).toBe('timeline');
  });

  it('shows rows against photo numbers, counts photos without a row and blocks saving temporary chats', () => {
    const result: ScreenshotResult = { kind: 'receipts', missing: 1, rows: [{ photo: 2, fields: ['Corner Market', 'Not visible', '4.10', 'USD'] }] };
    const html = renderToStaticMarkup(<ScreenshotReview result={result} canSave save={() => {}}/>);
    expect(html).toContain('1 row');
    expect(html).toContain('1 photo without a row');
    expect(html).toContain('Save as CSV');
    expect(html).toContain('<th scope="col">Merchant</th>');
    const notes = renderToStaticMarkup(<ScreenshotReview result={{ ...result, kind: 'notes', rows: [{ photo: 1, fields: ['Plan', 'Text'] }] }}
      canSave={false} save={() => {}}/>);
    expect(notes).toContain('Temporary chats can’t be saved.');
    expect(notes).not.toContain('<button');
  });
});
