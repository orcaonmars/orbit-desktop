import { expect, it, vi } from 'vitest';
import { editAppNotes, notesForProgram, savedAppNotes } from '../src/main/drive/notes';
import { DriveSession } from '../src/main/drive/session';
import type { plan } from '../src/main/drive/planner';
import type { Reading } from '../src/main/drive/screen';

const note = { program: 'Notepad.EXE', note: 'Prefer the Home tab' };
const local = { kind: 'ollama' as const, id: 'demo', name: 'Demo', model: 'fixture', url: '' };
const reading: Reading = { app: 'Notepad', exe: 'notepad.exe', controls: [] };
const raw = { mode: 'dry', vision: false, goal: 'Find a useful panel' };
const setup = () => {
  const port = { read: vi.fn().mockResolvedValue(reading), close: vi.fn(), execute: vi.fn(), point: vi.fn(),
    pause: vi.fn(), resume: vi.fn(), listening: vi.fn(), identify: vi.fn(), again: vi.fn() };
  const read = vi.fn((exe: string) => notesForProgram(editAppNotes([note]), exe));
  const next = vi.fn(async (..._args: Parameters<typeof plan>) => ({ op: 'done' as const }));
  const guide = vi.fn().mockResolvedValue([]);
  const open = vi.fn(() => port);
  const drive = new DriveSession(open, next, undefined, undefined, undefined, guide, read);
  drive.enable(true);
  const run = (options: unknown) => drive.run(options, local, vi.fn(), vi.fn());
  return { read, open, drive, next, port, guide, run };
};

it('validates small local preferences and selects them by executable, not app label', () => {
  const list = editAppNotes([note, { ...note, program: 'explorer.exe', note: 'Prefer named sidebar entries' }]);
  expect(notesForProgram(list, 'NOTEPAD.exe')).toEqual([note.note]);
  expect(notesForProgram(list, 'Notepad')).toEqual([]);
  expect(notesForProgram(list, 'something-else.exe')).toEqual([]);
  for (const raw of [
    {}, ['bad'], [note, note], [{ ...note, program: '../notepad.exe' }], [{ ...note, program: 'consent.exe' }],
    [{ ...note, note: 'Use a password here' }], Array(2), [{ ...note, note: 'Change permissions' }],
  ]) {
    expect(() => editAppNotes(raw)).toThrow();
    expect(savedAppNotes(raw)).toEqual([]);
  }
});

it('does not send notes implicitly, to another program, or alongside a task', async () => {
  const { run, drive, read, next, port } = setup();
  await run(raw);
  expect(read).not.toHaveBeenCalled();
  expect(next.mock.lastCall?.[7]).toEqual([]);

  await run({ ...raw, useNotes: true });
  expect(read).toHaveBeenCalledExactlyOnceWith('notepad.exe');
  expect(next.mock.lastCall?.[7]).toEqual([note.note]);

  port.read.mockResolvedValueOnce({ ...reading, exe: 'explorer.exe' });
  await run({ ...raw, useNotes: true });
  expect(read).toHaveBeenLastCalledWith('explorer.exe');
  expect(next.mock.lastCall?.[7]).toEqual([]);

  await expect(drive.runForTask({ ...raw, useNotes: true }, local, vi.fn(), vi.fn())).rejects.toThrow('Settings');
  expect(port.execute).not.toHaveBeenCalled();
});

it('uses notes only after app checks and does not hand Guide an input route', async () => {
  const { run, port, read, guide, next } = setup();
  port.read.mockResolvedValueOnce({ ...reading, app: 'Protected prompt', exe: 'consent.exe' });
  await run({ ...raw, mode: 'guide', useNotes: true });
  expect(read).not.toHaveBeenCalled();
  expect(guide).not.toHaveBeenCalled();

  await run({ ...raw, mode: 'guide', useNotes: true });
  expect(guide.mock.lastCall?.[5]).toEqual([note.note]);
  expect(next).not.toHaveBeenCalled();
  expect(port.execute).not.toHaveBeenCalled();
});
