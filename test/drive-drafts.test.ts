import { expect, it, vi } from 'vitest';
import { DriveSession } from '../src/main/drive/session';
import { driveDrafts, savedDrafts } from '../src/main/drive/drafts';
import { fastAction } from '../src/main/drive/fast';
import type { Reading } from '../src/main/drive/screen';

const reading: Reading = { app: 'Sample', exe: 'demo.exe', controls: [
  { id: 1, kind: 'button', label: 'Zoom in', focused: false, x: 10, y: 10, width: 40, height: 30 },
  { id: 2, kind: 'document', label: 'Document', focused: true, x: 0, y: 0, width: 780, height: 800 },
] };

it('saves only typed drafts, never a previous action or screen record', () => {
  const sample = { name: 'Check the view', goal: 'Zoom in' };
  expect(driveDrafts([sample])).toEqual([sample]);
  for (const raw of [[{ ...sample, mode: 'drive' }], [sample, { ...sample, name: sample.name.toUpperCase() }],
    [Array(200).join('long')], [{ ...sample, goal: 'Use an access key' }], Array(2)])
    expect(savedDrafts(raw)).toEqual([]);
});

it('recognizes more exact phrases without adding automatic consent', () => {
  expect(fastAction('zoom in', reading, [])).toEqual({ op: 'click', id: 1 });
  expect(fastAction('zoom in', reading, [], false)).toBeUndefined();
  expect(fastAction('scroll up a little', reading, [])).toEqual({ op: 'scroll', id: 2, ticks: 1 });
  expect(fastAction('scroll up a little', reading, [], false)).toBeUndefined();
  expect(fastAction('Click Zoom in', reading, [], false)).toEqual({ op: 'click', id: 1 });
  expect(fastAction('zoom in', { ...reading, controls: [...reading.controls, { ...reading.controls[0], id: 3 }] }, []))
    .toBeUndefined();
});

it('takes the new shortcut through the same gate as a planned step', async () => {
  const port = { read: vi.fn().mockResolvedValue(reading), execute: vi.fn(),
    close: vi.fn(), point: vi.fn(), pause: vi.fn(), resume: vi.fn(), listening: vi.fn(), identify: vi.fn(), again: vi.fn() };
  const drive = new DriveSession(() => port, async (_connection, _key, request, view, completed) =>
    fastAction(request, view, completed) ?? { op: 'done' });
  drive.enable(true);
  await drive.run({ mode: 'drive', vision: false, goal: 'Zoom in' },
    { kind: 'ollama', id: 'mock', name: 'Mock', model: 'fixture', url: '' }, vi.fn(), vi.fn());
  expect(port.execute).toHaveBeenCalledExactlyOnceWith({ op: 'click', id: 1 }, false);
});
