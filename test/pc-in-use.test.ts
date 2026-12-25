import { describe, expect, it } from 'vitest';
import { awaySeconds, pcInUse } from '../src/main/pc-in-use';

const says = (state: 'active' | 'idle' | 'locked' | 'unknown') => {
  const asked: number[] = [];
  return { asked, getSystemIdleState(seconds: number) { asked.push(seconds); return state; } };
};

describe('whether someone is at the PC', () => {
  it('counts a minute after the last input, and not a locked or idle PC', () => {
    const monitor = says('active');
    expect(pcInUse(monitor, 'win32', {})).toBe(true);
    expect(monitor.asked).toEqual([awaySeconds]);
    for (const state of ['idle', 'locked', 'unknown'] as const) expect(pcInUse(says(state), 'win32', {})).toBe(false);
  });

  it('never holds alerts back when the system can’t tell', () => {
    expect(pcInUse({ getSystemIdleState() { throw new Error('No monitor'); } }, 'darwin', {})).toBe(false);
    expect(pcInUse(says('active'), 'linux', { XDG_SESSION_TYPE: 'wayland' })).toBe(false);
    expect(pcInUse(says('active'), 'linux', { WAYLAND_DISPLAY: 'wayland-0' })).toBe(false);
    expect(pcInUse(says('active'), 'linux', { XDG_SESSION_TYPE: 'x11' })).toBe(true);
  });
});
