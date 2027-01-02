import { afterAll, describe, expect, it, vi } from 'vitest';
import { chatTime } from '../src/ui/chat-times';

// In its own file: once a time zone is set, removing it again does not bring the PC's own zone back everywhere.
vi.stubEnv('TZ', 'America/Los_Angeles');
vi.stubGlobal('navigator', { language: 'en-GB' });
afterAll(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('chat times when clocks change', () => {
  it('uses the preceding local date when clocks move forward', () => {
    const monday = new Date(2026, 2, 9, 0, 30).getTime();
    expect(new Date(monday).getTimezoneOffset()).toBe(420);
    expect(chatTime(new Date(2026, 2, 8, 12).getTime(), monday)).toBe('Yesterday 12:00');
    expect(chatTime(new Date(2026, 2, 7, 12).getTime(), monday)).toBe('Sat 12:00');
  });

  it('uses the preceding local date when clocks move back', () => {
    const sunday = new Date(2026, 10, 1, 23, 30).getTime();
    expect(new Date(sunday).getTimezoneOffset()).toBe(480);
    expect(chatTime(new Date(2026, 9, 31, 12).getTime(), sunday)).toBe('Yesterday 12:00');
    expect(chatTime(new Date(2026, 10, 1, 12).getTime(), sunday)).toBe('Today 12:00');
  });
});
