import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { QuickRegistration, QuickVisibility, quickBounds, quickDefault, quickOptions, quickThread, registerQuick, replaceQuick, snipKeys, snipOptions, type QuickKey, type QuickOptions, type SnipKey } from '../src/quick-ask';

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

it('resets a hidden reply after five minutes unless Quick Ask reopens', () => {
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

it('keeps Snip to ask off for older settings and only on while Quick ask is on', () => {
  expect(quickOptions({ enabled: true, key: 'Ctrl+Alt+O' })).toEqual({ enabled: true, key: 'Ctrl+Alt+O' });
  expect(snipOptions(quickDefault)).toEqual({ enabled: false, key: snipKeys[0] });
  const on = quickOptions({ enabled: true, key: 'Ctrl+Alt+O', snip: true, snipKey: 'Ctrl+Alt+S' })!;
  expect(on).toEqual({ enabled: true, key: 'Ctrl+Alt+O', snip: true, snipKey: 'Ctrl+Alt+S' });
  expect(snipOptions(on)).toEqual({ enabled: true, key: 'Ctrl+Alt+S' });
  expect(snipOptions({ ...on, enabled: false })).toEqual({ enabled: false, key: 'Ctrl+Alt+S' });
  expect(quickOptions({ enabled: true, key: 'Ctrl+Alt+O', snip: 'yes' })).toBeUndefined();
  expect(quickOptions({ enabled: true, key: 'Ctrl+Alt+O', snip: true, snipKey: 'PrintScreen' })).toBeUndefined();
});

it('registers the snip shortcut on its own and gives it back when turned off', () => {
  const register = vi.fn(() => true);
  const unregister = vi.fn();
  const snip = vi.fn();
  const keys = new QuickRegistration<(typeof snipKeys)[number]>(register, unregister, snip);
  expect(keys.apply({ enabled: true, key: 'Alt+Shift+S' })).toBe(true);
  expect(register).toHaveBeenCalledWith('Alt+Shift+S', snip);
  expect(keys.apply({ enabled: false, key: 'Alt+Shift+S' })).toBe(true);
  expect(unregister).toHaveBeenCalledWith('Alt+Shift+S');
});

it('keeps what worked when a new shortcut is taken, for both windows', () => {
  const held = new Map<string, () => void>(), taken = new Set(['Ctrl+Alt+O', 'Ctrl+Alt+S']);
  const registration = <K extends string>() => new QuickRegistration<K>((key, action) => !taken.has(key) && Boolean(held.set(key, action)), key => { held.delete(key); }, vi.fn());
  const ask = registration<QuickKey>(), snip = registration<SnipKey>();
  const before: QuickOptions = { enabled: true, key: 'Alt+Shift+Space', snip: true, snipKey: 'Alt+Shift+S' };
  expect(registerQuick(before, ask, snip)).toEqual({ options: before });
  for (const change of [{ key: 'Ctrl+Alt+O' }, { snipKey: 'Ctrl+Alt+S' }, { key: 'Ctrl+Shift+O', snipKey: 'Ctrl+Alt+S' }] as Partial<QuickOptions>[]) {
    const { options, notice } = replaceQuick({ ...before, ...change }, before, ask, snip);
    expect(options).toEqual(before);
    expect(notice).toBeTruthy();
    expect([...held.keys()].sort()).toEqual(['Alt+Shift+S', 'Alt+Shift+Space']);
  }
  const moved = { ...before, key: 'Ctrl+Shift+O' as const };
  expect(replaceQuick(moved, before, ask, snip)).toEqual({ options: moved });
  expect([...held.keys()].sort()).toEqual(['Alt+Shift+S', 'Ctrl+Shift+O']);
  // In Settings, where the notice is next to the switch, only the shortcut that is taken goes off.
  expect(registerQuick({ ...moved, key: 'Ctrl+Alt+O' }, ask, snip).options).toMatchObject({ enabled: false });
});

it('attaches a snip to the quick question as an image', () => {
  const snip = { id: 'a'.repeat(32), kind: 'image' as const, name: 'Snip from Notepad.png', size: 90, mime: 'image/png', width: 20, height: 10 };
  const thread = quickThread('chat', 'ask', 'What does this say?',
    { id: 'local', model: 'Test', url: 'http://127.0.0.1:1/v1', kind: 'lmstudio', name: 'Local' }, undefined, 7, [snip]);
  expect(thread.messages).toEqual([{ id: 'ask', role: 'user', text: 'What does this say?', status: 'done', attachments: [snip] }]);
  expect(thread.created).toBe(7);
});

it('removes an unsent snip before the attachment store closes on quit', () => {
  // The store clears unsent files only when they are message drafts. A waiting snip is not one, so quit has to drop it.
  const source = readFileSync(resolve('src/main/index.ts'), 'utf8').replace(/\r\n/g, '\n');
  const quit = source.slice(source.indexOf("app.on('before-quit'"));
  expect(quit).toMatch(/snipping\?\.abort\(\);\n\s*void Promise\.allSettled\(\[dropSnip\(\),[^\n]*\)\.then\(\(\) => uploads\.close\(\)\)/);
});
