import { expect, it, vi } from 'vitest';
import { DriveSession } from '../src/main/drive/session';
import type { DriveView } from '../src/drive-types';
import type { Reading } from '../src/main/drive/screen';

const local = { kind: 'ollama' as const, id: 'test', name: 'Test', model: 'fixture', url: '' };
const reading: Reading = { app: 'Notepad', exe: 'notepad.exe', controls: [
  { id: 1, kind: 'text field', label: 'Draft', focused: true, x: 10, y: 10, width: 100, height: 30 },
] };

it.each([
  { mode: 'drive', task: false }, { mode: 'ask', task: false }, { mode: 'dry', task: false },
  { mode: 'drive', task: false, fullAuto: true }, { mode: 'drive', task: true },
] as const)('keeps unrequested model text out of the companion and input in $mode (task=$task)', async ({ task, ...options }) => {
  const invented = 'Unrequested model words';
  const views: DriveView[] = [];
  const port = { close: vi.fn(), pause: vi.fn(), resume: vi.fn(), point: vi.fn(), execute: vi.fn(), listening: vi.fn(),
    identify: vi.fn(), again: vi.fn(), read: vi.fn().mockResolvedValue(reading) };
  const next = vi.fn().mockResolvedValueOnce({ op: 'type', id: 1, text: invented }).mockResolvedValue({ op: 'done' });
  const presented = vi.fn();
  const session = new DriveSession(() => port, next, undefined, view => views.push(view), presented, undefined, undefined, undefined, undefined, vi.fn().mockResolvedValue(true));
  session.enable(true);
  const request = { ...options, goal: 'Check the draft', vision: false };
  const result = task ? await session.runForTask(request, local, vi.fn(), vi.fn()) : await session.run(request, local, vi.fn(), vi.fn());
  expect(next).toHaveBeenCalledOnce();
  expect(result).toContain('Drive stopped');
  expect(port.execute).not.toHaveBeenCalled();
  expect(presented).not.toHaveBeenCalled();
  expect(views.some(view => view.state === 'confirm' || view.state === 'countdown')).toBe(false);
  expect(views.at(-1)?.state).toBe('stopped');
  const actions = session.lastRecord(task ? 'task' : 'settings')?.actions;
  expect(actions).toEqual([]);
  expect(JSON.stringify({ views, result, actions })).not.toContain(invented);
});
