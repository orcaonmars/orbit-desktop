import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { QuickWindow } from '../src/main/quick-window';

vi.mock('electron', () => {
  const display = { x: 0, y: 0, width: 1600, height: 900 };
  return {
    BrowserWindow: class extends EventEmitter {
      visible = false;
      webContents = Object.assign(new EventEmitter(), { send: vi.fn(), setWindowOpenHandler: vi.fn(), getZoomFactor: () => 1 });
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

it('fits Quick ask to the zoomed content without compounding zoom each time it opens', async () => {
  const quick = new QuickWindow();
  try {
    const window = await quick.show('orbit://app', false);
    if (!window) throw new Error('Missing Quick ask window');
    vi.spyOn(window.webContents, 'getZoomFactor').mockReturnValue(1.5);
    const resize = vi.spyOn(window, 'setBounds');
    quick.resize(120);
    expect(resize).toHaveBeenLastCalledWith(expect.objectContaining({ height: 180 }));
    await quick.show('orbit://app', false);
    expect(resize).toHaveBeenLastCalledWith(expect.objectContaining({ height: 180 }));
    quick.resize(400);
    expect(resize).toHaveBeenLastCalledWith(expect.objectContaining({ height: 480 }));
  } finally { quick.close(); }
});

it('hides with Escape and resets the previous answer after five minutes', async () => {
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

it('sizes a zoomed draft once, including after reopening and resetting zoom', async () => {
  const quick = new QuickWindow();
  try {
    const window = (await quick.show('orbit://app', false))!;
    const zoom = vi.spyOn(window.webContents, 'getZoomFactor').mockReturnValue(1.5);
    const bounds = vi.spyOn(window, 'setBounds');
    quick.resize(180);
    expect(bounds).toHaveBeenLastCalledWith(expect.objectContaining({ height: 270 }));
    quick.hide();
    await quick.show('orbit://app', false);
    expect(bounds).toHaveBeenLastCalledWith(expect.objectContaining({ height: 270 }));
    zoom.mockReturnValue(1);
    await quick.show('orbit://app', false);
    expect(bounds).toHaveBeenLastCalledWith(expect.objectContaining({ height: 180 }));
  } finally { quick.close(); }
});

it('does not show or focus the panel if a snip is cancelled while its page is loading', async () => {
  const panel = new QuickWindow(), cancel = new AbortController();
  try {
    const opening = panel.show('orbit://app', false, cancel.signal);
    const window = panel.window!;
    const focus = vi.spyOn(window, 'focus');
    cancel.abort();
    await opening;
    expect(window.isVisible()).toBe(false);
    expect(focus).not.toHaveBeenCalled();
    expect(window.webContents.send).not.toHaveBeenCalledWith('orbit:quickShown');
  } finally { panel.close(); }
});
