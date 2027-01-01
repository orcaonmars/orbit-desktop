import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatTime, chatTimes } from '../src/ui/chat-times';
import { decodeHistory, defaultData } from '../src/main/history-codec';

const now = new Date(2026, 11, 16, 21, 30).getTime();
const hour = 3_600_000;

beforeEach(() => vi.stubGlobal('navigator', { language: 'en-GB' }));
afterEach(() => vi.unstubAllGlobals());

describe('chat times', () => {
  it('writes English dates the way this PC does, and American where the system language is not English', () => {
    const old = new Date(2026, 2, 3, 9, 5).getTime();
    const read = (language: string) => { vi.stubGlobal('navigator', { language }); return chatTime(old, now).replace(/\s/g, ' '); };
    expect(read('en-US')).toBe('Mar 3, 2026, 9:05 AM');
    expect(read('en-GB')).toBe('3 Mar 2026, 09:05');
    expect(read('de-DE')).toBe('Mar 3, 2026, 9:05 AM');
    expect(read('en-@')).toBe('Mar 3, 2026, 9:05 AM');
  });

  it('reads as today, yesterday, a weekday or a full date', () => {
    expect(chatTime(now - hour, now)).toBe('Today 20:30');
    expect(chatTime(now - 24 * hour, now)).toBe('Yesterday 21:30');
    expect(chatTime(now - 72 * hour, now)).toMatch(/^Sun 21:30$/);
    expect(chatTime(new Date(2026, 2, 3, 9, 5).getTime(), now)).toBe('3 Mar 2026, 09:05');
  });

  it('shows the start and the last continuation, and leaves out what it does not know', () => {
    expect(chatTimes({ created: now - 2 * hour, updated: now - hour }, now)).toEqual(['Started Today 19:30', 'Last continued Today 20:30']);
    expect(chatTimes({ created: now - hour, updated: now - hour + 5_000 }, now)).toEqual(['Started Today 20:30']);
    expect(chatTimes({ updated: now - hour }, now)).toEqual(['Last active Today 20:30']);
    expect(chatTimes({ created: Number.NaN, updated: 0 }, now)).toEqual([]);
  });

  it('keeps a saved chat whose start time is damaged', () => {
    const data = defaultData();
    const chat = { id: 'c1', title: 'Old', mode: 'chat', updated: 1000, created: 5000, messages: [] };
    const decoded = decodeHistory(JSON.stringify({ ...data, threads: [chat] }));
    const thread = decoded.data.threads.find(item => item.id === 'c1');
    expect(thread).toBeDefined();
    expect(thread!.created).toBeUndefined();
  });
});
