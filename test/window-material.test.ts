import { EventEmitter } from 'node:events';
import { beforeEach, expect, it, vi } from 'vitest';
import { nativeTheme, type BrowserWindowConstructorOptions } from 'electron';
import { createShellWindow } from '../src/main/window-material';

const create = vi.hoisted(() => vi.fn());
vi.mock('electron', () => ({
  nativeTheme: new EventEmitter(),
  systemPreferences: { getColor: (role: string) => role === 'window' ? '#000060' : '#FFFF00' },
  BrowserWindow: class extends EventEmitter {
    constructor(options: BrowserWindowConstructorOptions) { super(); create(options); }
    webContents = Object.assign(new EventEmitter(), { send: vi.fn() });
    isDestroyed = vi.fn(() => false);
    setBackgroundMaterial = vi.fn();
    setBackgroundColor = vi.fn();
    setTitleBarOverlay = vi.fn();
  },
}));

const options = { width: 1280, height: 800, useContentSize: true, show: false,
  webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } };
const supported = '10.0.22621';
beforeEach(() => {
  create.mockReset();
  nativeTheme.removeAllListeners();
  Object.assign(nativeTheme, { shouldUseDarkColors: true, shouldUseHighContrastColors: false,
    inForcedColorsMode: false, prefersReducedTransparency: false });
});

it.each(['', '6.3.9600', '10.0.19045', '10.0.22000', '10.0.22620', '10.0.22621-invalid'])(
  'keeps unsupported platforms and builds opaque: %s', version => {
    const { target } = createShellWindow(options, () => 'dark', version);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ ...options, backgroundColor: '#111315' }));
    expect(create.mock.calls[0][0]).not.toHaveProperty('backgroundMaterial');
    Object.assign(nativeTheme, { shouldUseDarkColors: false });
    nativeTheme.emit('updated');
    expect(target.setBackgroundMaterial).not.toHaveBeenCalled();
    expect(target.setBackgroundColor).toHaveBeenCalledWith('#F6F7F8');
  });

it('keeps fixture captures deterministic even on a current Windows build', () => {
  createShellWindow({ webPreferences: { offscreen: true } }, () => 'midnight', '10.0.26100');
  expect(create.mock.calls[0][0].backgroundColor).toBe('#000000');
  expect(nativeTheme.listenerCount('updated')).toBe(0);
});

it('uses native Mica without a transparent window, resends on reload and detaches on close', () => {
  const { target } = createShellWindow(options, () => 'dark', supported);
  expect(create.mock.calls[0][0]).toEqual({ ...options, backgroundMaterial: 'mica', titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: '#A6ADB4', height: 52 } });
  target.webContents.emit('dom-ready');
  target.webContents.emit('dom-ready');
  expect(target.webContents.send).toHaveBeenCalledTimes(2);
  expect(target.webContents.send).toHaveBeenLastCalledWith('orbit:mica', true);
  Object.assign(nativeTheme, { shouldUseDarkColors: false });
  nativeTheme.emit('updated');
  expect(target.setTitleBarOverlay).toHaveBeenLastCalledWith({ color: '#00000000', symbolColor: '#4A5158', height: 52 });
  expect(target.setBackgroundMaterial).not.toHaveBeenCalled();
  target.emit('closed');
  expect(nativeTheme.listenerCount('updated')).toBe(0);
});

it.each(['shouldUseHighContrastColors', 'inForcedColorsMode', 'prefersReducedTransparency'])(
  'honors %s at startup and across live preference changes', setting => {
    const reduced = setting === 'prefersReducedTransparency';
    const color = reduced ? '#000000' : '#000060';
    const symbolColor = reduced ? '#A6ADB4' : '#FFFF00';
    Object.assign(nativeTheme, { [setting]: true });
    const { target } = createShellWindow(options, () => 'midnight', '10.0.26100.1');
    expect(create.mock.calls[0][0]).toMatchObject({ backgroundColor: color,
      titleBarOverlay: { color, symbolColor, height: 52 } });
    expect(create.mock.calls[0][0]).not.toHaveProperty('backgroundMaterial');
    Object.assign(nativeTheme, { [setting]: false });
    nativeTheme.emit('updated');
    expect(target.setBackgroundMaterial).toHaveBeenLastCalledWith('mica');
    expect(target.webContents.send).toHaveBeenLastCalledWith('orbit:mica', true);
    Object.assign(nativeTheme, { [setting]: true });
    nativeTheme.emit('updated');
    expect(target.setBackgroundMaterial).toHaveBeenLastCalledWith('none');
    expect(target.setBackgroundColor).toHaveBeenLastCalledWith(color);
    expect(target.setTitleBarOverlay).toHaveBeenLastCalledWith({ color, symbolColor, height: 52 });
    expect(target.webContents.send).toHaveBeenLastCalledWith('orbit:mica', false);
  });

it('falls back once if material creation fails and never masks a failing solid constructor', () => {
  create.mockImplementationOnce(() => { throw new Error('Unavailable'); });
  const { target, refresh } = createShellWindow(options, () => 'dark', supported);
  expect(create).toHaveBeenCalledTimes(2);
  expect(create.mock.calls[1][0]).toMatchObject({ ...options, backgroundColor: '#111315' });
  refresh();
  expect(target.setBackgroundMaterial).not.toHaveBeenCalled();
  create.mockImplementation(() => { throw new Error('Cannot create'); });
  expect(() => createShellWindow(options, () => 'dark', supported)).toThrow('Cannot create');
});

it('restores an opaque surface and stays solid after a native transition failure', () => {
  const { target, refresh } = createShellWindow(options, () => 'dark', supported);
  vi.mocked(target.setBackgroundMaterial).mockImplementation(() => { throw new Error('Unavailable'); });
  Object.assign(nativeTheme, { prefersReducedTransparency: true });
  nativeTheme.emit('updated');
  expect(target.setBackgroundColor).toHaveBeenLastCalledWith('#111315');
  expect(target.webContents.send).toHaveBeenLastCalledWith('orbit:mica', false);
  Object.assign(nativeTheme, { prefersReducedTransparency: false });
  refresh();
  expect(target.setBackgroundMaterial).toHaveBeenCalledTimes(1);
});
