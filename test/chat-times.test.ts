import { afterEach, describe, expect, it, vi } from 'vitest';
import { chatTime, chatTimes } from '../src/ui/chat-times';
import { decodeHistory, defaultData } from '../src/main/history-codec';

const now = new Date(2026, 11, 16, 21, 30).getTime();
const hour = 3_600_000;

afterEach(() => vi.unstubAllEnvs());

describe('chat times', () => {
  it('reads as today, yesterday, a weekday or a full date', () => {
    expect(chatTime(now - hour, now)).toBe('Today 20:30');
    expect(chatTime(now - 24 * hour, now)).toBe('Yesterday 21:30');
    expect(chatTime(now - 72 * hour, now)).toMatch(/^Sun 21:30$/);
    expect(chatTime(new Date(2026, 2, 3, 9, 5).getTime(), now)).toBe('3 Mar 2026, 09:05');
  });

  it('uses the preceding local date when clocks move forward', () => {
    vi.stubEnv('TZ', 'America/Los_Angeles');
    const monday = new Date(2026, 2, 9, 0, 30).getTime();
    expect(chatTime(new Date(2026, 2, 8, 12).getTime(), monday)).toBe('Yesterday 12:00');
    expect(chatTime(new Date(2026, 2, 7, 12).getTime(), monday)).toBe('Sat 12:00');
  });

  it('uses the preceding local date when clocks move back', () => {
    vi.stubEnv('TZ', 'America/Los_Angeles');
    const sunday = new Date(2026, 10, 1, 23, 30).getTime();
    expect(chatTime(new Date(2026, 9, 31, 12).getTime(), sunday)).toBe('Yesterday 12:00');
    expect(chatTime(new Date(2026, 10, 1, 12).getTime(), sunday)).toBe('Today 12:00');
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
