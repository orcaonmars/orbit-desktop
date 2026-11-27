import { afterEach, expect, it, vi } from 'vitest';
import { QuickRegistration, QuickVisibility, quickBounds, quickDefault, quickOptions, quickThread } from '../src/quick-ask';

afterEach(() => vi.useRealTimers());

it('registers only while enabled and removes its shortcut on change and shutdown', () => {
  const register = vi.fn(() => true);
  const unregister = vi.fn();
  const show = vi.fn();
  const keys = new QuickRegistration(register, unregister, show);
  expect(keys.apply(quickDefault)).toBe(true);
  expect(register).not.toHaveBeenCalled();
  expect(keys.apply({ ...quickDefault, enabled: true })).toBe(true);
  expect(register).toHaveBeenCalledWith('Alt+Shift+Space', show);
  expect(keys.apply({ enabled: true, key: 'Ctrl+Alt+O' })).toBe(true);
  expect(unregister).toHaveBeenCalledWith('Alt+Shift+Space');
  keys.close();
  expect(unregister).toHaveBeenCalledWith('Ctrl+Alt+O');
});

it('reports conflicts and rejects unsupported shortcut settings', () => {
  const unregister = vi.fn();
  const keys = new QuickRegistration(() => false, unregister, () => undefined);
  expect(keys.apply({ ...quickDefault, enabled: true })).toBe(false);
  keys.close();
  expect(unregister).not.toHaveBeenCalled();
  expect(quickOptions({ enabled: true, key: 'Ctrl+Esc' })).toBeUndefined();
});

it('keeps a hidden draft for five minutes and cancels clearing when reopened', () => {
  vi.useFakeTimers();
  const clear = vi.fn();
  const window = new QuickVisibility(clear);
  window.hide();
  vi.advanceTimersByTime(299_999);
  expect(clear).not.toHaveBeenCalled();
  window.show();
  vi.advanceTimersByTime(2);
  expect(clear).not.toHaveBeenCalled();
  window.hide();
  vi.advanceTimersByTime(300_000);
  expect(clear).toHaveBeenCalledOnce();
});

it('centres on the chosen display and clamps window size', () => {
  const display = { x: -1920, y: 0, width: 1920, height: 1080 };
  const work = { ...display, height: 1040 };
  expect(quickBounds(display, work, 800)).toEqual({ x: -1280, y: 238, width: 640, height: 480 });
  expect(quickBounds(display, work, 10).height).toBe(72);
});

it('creates a normal titled chat with the default connection and persona', () => {
  const thread = quickThread('chat', 'ask', 'First line\nNext line',
    { id: 'local', model: 'Test', url: 'http://127.0.0.1:1/v1', kind: 'lmstudio', name: 'Local' }, 'Tutor', 7);
  expect(thread).toMatchObject({ id: 'chat', title: 'First line', persona: 'Tutor', mode: 'chat', updated: 7 });
  expect(thread.messages).toEqual([{ id: 'ask', role: 'user', text: 'First line\nNext line', status: 'done' }]);
  expect(thread.steps).toBeUndefined();
  expect(thread.workspace).toBeUndefined();
});
