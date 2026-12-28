import { expect, it, vi } from 'vitest';
import { hintFrom, ariaKeys, keysOf, shortcuts, type Shortcut } from '../src/ui/shortcuts';
import { tooltipPlace, tooltipText } from '../src/ui/tooltip';

const view = { width: 800, height: 600 }, tip = { width: 100, height: 24 };

it('sits centered under its control', () => {
  expect(tooltipPlace({ left: 200, top: 100, bottom: 132, width: 32 }, tip, view)).toEqual({ left: 166, top: 138 });
});
it('goes over the control at the bottom and stays inside both sides', () => {
  expect(tooltipPlace({ left: 0, top: 560, bottom: 592, width: 32 }, tip, view)).toEqual({ left: 8, top: 530 });
  expect(tooltipPlace({ left: 780, top: 0, bottom: 20, width: 20 }, tip, view)).toEqual({ left: 692, top: 26 });
});
it('says nothing that the control already says in full', () => {
  expect(tooltipText('Garden plan', 'Garden plan', false, '')).toBe('');
  expect(tooltipText('Garden plan', 'Garden plan', true, '')).toBe('Garden plan');
  expect(tooltipText('New chat', '', false, 'Ctrl+N')).toBe('New chat');
  expect(tooltipText(' ', '', true, 'Ctrl+N')).toBe('');
});
it.each(['win32', 'darwin'])('prints the same keys as every other hint on %s', platform => {
  vi.stubGlobal('window', { orbit: { platform } });
  try {
    for (const action of Object.keys(shortcuts) as Shortcut[]) if (!['edit-last', 'delete'].includes(action)) expect(hintFrom(ariaKeys(action))).toBe(keysOf(action));
  } finally { vi.unstubAllGlobals(); }
  expect(hintFrom(null)).toBe('');
});
