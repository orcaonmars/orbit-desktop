import { expect, it, vi } from 'vitest';
import { DriveSession } from '../src/main/drive/session';
import { reviewSemantic } from '../src/main/drive/gate';
import type { Reading } from '../src/main/drive/screen';

const control = { id: 1, kind: 'button' as const, label: 'Plus', focused: false, x: 20, y: 20, width: 30, height: 24 };
const reading: Reading = { app: 'Calculator', exe: 'calculator.exe', controls: [control] };
const request = { mode: 'semantic', goal: 'Click Plus', vision: false };

function fixture() {
  const port = { read: vi.fn().mockResolvedValue(reading), execute: vi.fn(), point: vi.fn(), close: vi.fn(),
    pause: vi.fn(), resume: vi.fn(), listening: vi.fn(), identify: vi.fn(), again: vi.fn() };
  const open = vi.fn(() => port);
  const plan = vi.fn();
  const present = vi.fn(async () => {});
  const session = new DriveSession(open, plan, undefined, undefined, present);
  session.enable(true);
  const readKey = vi.fn();
  const run = (raw: unknown = request) => session.run(raw, undefined, readKey, vi.fn());
  return { session, run, port, open, plan, readKey, present };
}

it('uses the narrow native mode, one reviewed action and no model or picture', async () => {
  const { run, port, open, plan, present, readKey } = fixture();
  expect(await run()).toContain('without moving the pointer');
  expect(open).toHaveBeenCalledWith(true, expect.any(AbortSignal), expect.any(Function), 'any', 'semantic', expect.any(Function));
  expect(port.read).toHaveBeenCalledExactlyOnceWith(false);
  expect(port.execute).toHaveBeenCalledExactlyOnceWith({ op: 'click', id: 1 }, true);
  expect(present).toHaveBeenCalledOnce();
  expect(plan).not.toHaveBeenCalled();
  expect(readKey).not.toHaveBeenCalled();
  expect(port.close).toHaveBeenCalledOnce();
});

it('refuses stale review, images, non-navigation and task starts', async () => {
  const { session, run, port, open, present } = fixture();
  const local = { kind: 'ollama' as const, id: 'fixture', name: 'Fixture', model: 'fixture', url: '' };
  await expect(session.runForTask(request, local, vi.fn(), vi.fn())).rejects.toThrow();
  await expect(run({ ...request, vision: true })).rejects.toThrow();
  expect(open).not.toHaveBeenCalled();
  present.mockImplementationOnce(async () => session.stop());
  expect(await run()).toContain('stopped');
  expect(port.execute).not.toHaveBeenCalled();

  port.read.mockResolvedValueOnce({ ...reading, controls: [{ ...control, label: 'Save' }] });
  expect(await run({ ...request, goal: 'Click Save' })).toContain('stopped');
  expect(port.execute).not.toHaveBeenCalled();
});

it('bundles only affirmed navigation buttons and tabs into the native request', () => {
  expect(reviewSemantic(reading, { op: 'click', id: 1 }).ask).toBe(true);
  for (const target of [{ ...control, label: 'Save' }, { ...control, label: 'Send', kind: 'tab' as const },
    { ...control, label: 'Plus', hidden: true as const }, { ...control, label: 'Plus', kind: 'menu item' as const }])
    expect(() => reviewSemantic({ ...reading, controls: [target] }, { op: 'click', id: 1 })).toThrow();
  expect(() => reviewSemantic(reading, { op: 'scroll', id: 1, ticks: -2 })).toThrow();
});
