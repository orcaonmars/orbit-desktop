import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { QuickWindow } from '../src/main/quick-window';

vi.mock('electron', () => {
  const display = { x: 0, y: 0, width: 1600, height: 900 };
  return {
    BrowserWindow: class extends EventEmitter {
      visible = false;
      webContents = Object.assign(new EventEmitter(), { send: vi.fn(), setWindowOpenHandler: vi.fn() });
      setBounds() {}
      loadURL() { return Promise.resolve(); }
      show() { this.visible = true; }
      hide() { this.visible = false; }
      focus() {}
      destroy() { this.visible = false; this.emit('closed'); }
      isDestroyed() { return false; }
      isVisible() { return this.visible; }
    },
    screen: { getCursorScreenPoint: () => ({ x: 50, y: 50 }),
      getDisplayNearestPoint: () => ({ bounds: display, workArea: display }) },
  };
});

it('keeps the same Quick ask window when blur hides it', async () => {
  const quick = new QuickWindow();
  try {
    const window = await quick.show('orbit://app', false);
    expect(window?.isVisible()).toBe(true);
    window?.emit('blur');
    expect(window?.isVisible()).toBe(false);
    expect(await quick.show('orbit://app', false)).toBe(window);
    expect(window?.isVisible()).toBe(true);
  } finally { quick.close(); }
});

it('hides with Escape and discards the hidden draft after five minutes', async () => {
  vi.useFakeTimers();
  const quick = new QuickWindow();
  try {
    const window = await quick.show('orbit://app', false);
    if (!window) throw new Error('Missing Quick ask window');
    const send = vi.spyOn(window.webContents, 'send');
    const preventDefault = vi.fn();
    window.webContents.emit('before-input-event', { preventDefault }, { type: 'keyDown', key: 'Escape' });
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(window.isVisible()).toBe(false);
    vi.advanceTimersByTime(300_000);
    expect(send).toHaveBeenCalledWith('orbit:quickReset');
  } finally { quick.close(); vi.useRealTimers(); }
});
