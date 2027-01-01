import { beforeEach, expect, it, vi } from 'vitest';
import type { DriveView } from '../src/drive-types';
import { DriveCompanion, textHeight } from '../src/main/drive/companion';
import { DriveSession } from '../src/main/drive/session';

const fake = vi.hoisted(() => ({
  destroy: vi.fn(), dip: vi.fn(), hover: vi.fn(), send: vi.fn(), place: vi.fn(), active: false,
  area: { x: 0, y: 0, width: 1600, height: 900 },
}));
vi.mock('electron', () => ({
  screen: { getPrimaryDisplay: () => ({ workArea: fake.area }), screenToDipPoint: fake.dip },
  BrowserWindow: class {
    setAlwaysOnTop = vi.fn();
    setContentProtection = vi.fn();
    setIgnoreMouseEvents = fake.hover;
    setBounds = fake.place;
    getBounds = () => ({ ...fake.place.mock.calls.at(-1)![0] });
    isVisible = () => fake.active;
    isDestroyed = () => false;
    showInactive = () => { fake.active = true; };
    hide = () => { fake.active = false; };
    loadURL = async () => {};
    on = vi.fn();
    destroy = fake.destroy;
    webContents = { send: fake.send, on: vi.fn(), setWindowOpenHandler: vi.fn() };
  },
}));

beforeEach(() => { vi.clearAllMocks(); fake.active = false; });

it.each([1.25, 1.5, 2])('only moves the companion away from the intended target at %sx', async scale => {
  const companion = new DriveCompanion('app://test', () => ({ theme: 'dark' }));
  const view: DriveView = { state: 'confirm', preview: false, app: 'Calculator', steps: [], next: 'Plus', message: '' };
  fake.dip.mockImplementation(({ x, y }) => ({ x: x / scale, y: y / scale }));
  companion.update(view);
  await Promise.resolve();
  expect(fake.place).toHaveBeenLastCalledWith(expect.objectContaining({ x: 1244, y: 674 }));
  companion.hover(true);
  companion.update(view, { x: -400 * scale, y: 720 * scale });
  expect(fake.place).toHaveBeenLastCalledWith(expect.objectContaining({ x: 1244, y: 674 }));
  companion.update(view, { x: 1400 * scale, y: 720 * scale });
  await Promise.resolve();
  expect(fake.hover).toHaveBeenLastCalledWith(true, { forward: true });
  expect(fake.place).toHaveBeenLastCalledWith(expect.objectContaining({ x: 16, y: 16 }));
  expect(fake.send).toHaveBeenLastCalledWith('orbit:driveView', view, { theme: 'dark' });
  companion.update({ ...view, state: 'finished' });
  companion.hover(true);
  expect(fake.hover).toHaveBeenLastCalledWith(true, { forward: true });
  companion.close();
});

it('shows the pill at the top centre only while input is possible, and moves it off the target', async () => {
  const companion = new DriveCompanion('app://test', () => ({ theme: 'dark' }));
  fake.dip.mockImplementation(point => point);
  const view: DriveView = { state: 'reading', preview: false, app: 'Calculator', steps: [], next: '', message: '', controlId: 1 };
  const pill = () => fake.place.mock.calls.map(([bounds]) => bounds).filter(bounds => bounds.height === 36).at(-1);
  companion.update({ ...view, preview: true });
  expect(pill()).toBeUndefined();
  companion.update(view);
  expect(pill()).toEqual({ x: 600, y: 12, width: 400, height: 36 });
  companion.update({ ...view, state: 'running' }, { x: 700, y: 30 });
  expect(pill()).toEqual({ x: 600, y: 852, width: 400, height: 36 });
  companion.update({ ...view, state: 'paused' });
  expect(pill()?.y).toBe(12);
  fake.destroy.mockClear();
  companion.update({ ...view, state: 'finished' });
  expect(fake.destroy).toHaveBeenCalledOnce();
  companion.close();
});

it('places the companion clear of every Guide mark', async () => {
  const companion = new DriveCompanion('app://test', () => ({ theme: 'dark' }));
  fake.dip.mockImplementation(({ x, y }) => ({ x: x / 1.5, y: y / 1.5 }));
  const view: DriveView = { state: 'guiding', app: 'Calculator', preview: true, steps: [], next: '', message: '',
    marks: ['Plus', 'Equals', 'One'] };
  companion.update(view, [{ x: 2100, y: 1080 }, { x: 300, y: 150 }, { x: 2100, y: 150 }]);
  await Promise.resolve();
  expect(fake.place).toHaveBeenLastCalledWith(expect.objectContaining({ x: 16, y: 674 }));
  expect(fake.send).toHaveBeenCalledWith('orbit:driveView', view, { theme: 'dark' });
  companion.close();
});

it('uses the physical center only for overlay placement and executes by control number', async () => {
  const port = { close: vi.fn(), pause: vi.fn(), resume: vi.fn(), listening: vi.fn(), identify: vi.fn(), again: vi.fn(), point: vi.fn(), execute: vi.fn(),
    read: vi.fn().mockResolvedValue({ app: 'Calculator', exe: 'CalculatorApp.exe', controls: [
      { id: 1, kind: 'button', label: 'Plus', x: -1523, y: -251, width: 81, height: 41, focused: false },
    ] }) };
  const next = vi.fn().mockResolvedValueOnce({ op: 'click', id: 1 }).mockResolvedValueOnce({ op: 'done' });
  const watch = vi.fn();
  const drive = new DriveSession(() => port, next, undefined, watch);
  const local = { kind: 'ollama' as const, id: 'test', name: 'Test', model: 'fixture', url: '' };
  await drive.runForTask({ mode: 'drive', goal: 'Click Plus', vision: false }, local, vi.fn(), vi.fn());
  expect(watch).toHaveBeenCalledWith(expect.objectContaining({ state: 'running' }), { x: -1483, y: -231 });
  expect(port.execute).toHaveBeenCalledWith({ op: 'click', id: 1 }, false);
});

it('requires a receipt for the visible proposal only and cancels a pending receipt on Stop', async () => {
  const companion = new DriveCompanion('app://test', () => ({ theme: 'dark' }));
  const view: DriveView = { state: 'confirm', preview: false, app: 'Calculator', steps: [], next: 'Plus', message: '', proposalId: 2 };
  const controller = new AbortController();
  const seen = vi.fn();
  const waiting = companion.presented(2, controller.signal).then(seen);
  companion.update(view);
  companion.acknowledge(2);
  await Promise.resolve();
  companion.acknowledge(1);
  await Promise.resolve();
  expect(seen).not.toHaveBeenCalled();
  companion.acknowledge(2);
  await waiting;
  expect(seen).toHaveBeenCalledOnce();
  const closed = companion.presented(3, controller.signal);
  controller.abort();
  await expect(closed).rejects.toThrow();
  companion.close();
});

it('grows for the words the model wrote, stays on the screen and shrinks again', async () => {
  const companion = new DriveCompanion('app://test', () => ({ theme: 'dark' }));
  const view: DriveView = { state: 'confirm', preview: false, app: 'Mail', steps: [], next: 'Type', message: '' };
  fake.dip.mockImplementation(point => point);
  companion.update(view);
  await Promise.resolve();
  const bounds = () => fake.place.mock.calls.at(-1)![0];
  const before = bounds();
  companion.update({ ...view, text: 'Dear Sam, '.repeat(50) });
  expect(bounds().height).toBeGreaterThan(before.height + 200);
  expect(bounds().y).toBeGreaterThanOrEqual(16);
  expect(bounds().y + bounds().height).toBeLessThanOrEqual(884);
  // Wide letters and single lines need more room than their number says.
  expect(textHeight('字'.repeat(100))).toBeGreaterThan(textHeight('a'.repeat(100)));
  expect(textHeight('a\nb\nc')).toBeGreaterThan(textHeight('abc'));
  companion.update(view);
  expect(bounds().height).toBe(before.height);
  companion.close();
});
