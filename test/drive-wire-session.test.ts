import { expect, it } from 'vitest';
import { DriveWireSession } from '../src/main/drive/wire-session';

const env = { v: 2, session: 11 };
const start = { ...env, type: 'start', seq: 1 };
const mark = { id: 2, kind: 'button', label: 'Map', x: 0, y: 0, w: 2, h: 2, focused: false, guarded: false };
const frame = { ...env, type: 'frame', seq: 1, frame: 4, width: 4, height: 4, encoding: 'none', bytes: 0, controls: [mark] };
const step = { ...env, type: 'step', seq: 2, frame: 4, step: 1, minimum: 'key', line: 'click 2' };
const result = { ...env, type: 'result', seq: 2, frame: 4, step: 1, status: 'refused' };
function ready() {
  const s = new DriveWireSession();
  s.accept(start, 'app');
  s.accept(frame, 'helper');
  return s;
}
it('tracks independent directions and only the IDs in the current frame', () => {
  const s = ready();
  s.accept(step, 'app');
  s.accept(result, 'helper');
  s.accept({ ...frame, seq: 3, frame: 9, controls: [{ ...mark, id: 7 }] }, 'helper');
  s.accept({ ...step, seq: 3, step: 6, frame: 9, line: 'click 7' }, 'app');
  s.accept({ ...result, seq: 4, step: 6, frame: 9, status: 'stale' }, 'helper');
  expect(() => s.accept({ ...step, seq: 4, step: 7, frame: 9 }, 'app')).toThrow();
});
it.each([
  ['wrong session', { ...step, session: 12 }, 'app'],
  ['old frame', { ...step, frame: 3 }, 'app'],
  ['wrong direction', step, 'helper'],
  ['jumped sequence', { ...step, seq: 4 }, 'app'],
  ['missing control', { ...step, line: 'press 3 Left' }, 'app'],
  ['repeated frame', { ...frame, seq: 2 }, 'helper'],
  ['unsolicited result', result, 'helper'],
  ['unknown record', { ...step, type: 'change' }, 'app'],
] as const)('rejects %s and cannot resume the broken stream', (_, record, direction) => {
  const s = ready();
  expect(() => s.accept(record, direction)).toThrow();
  expect(() => s.accept(step, 'app')).toThrow();
});
it.each([
  ['second step', { ...step, seq: 3, step: 2 }, 'app'],
  ['interleaved frame', { ...frame, seq: 2, frame: 5 }, 'helper'],
  ['wrong step', { ...result, step: 2 }, 'helper'],
  ['wrong frame', { ...result, frame: 5 }, 'helper'],
] as const)('does not accept %s over an outstanding step', (_, record, direction) => {
  const s = ready();
  s.accept(step, 'app');
  expect(() => s.accept(record, direction)).toThrow();
});
it('requires start, and consumes each result and step number once', () => {
  expect(() => new DriveWireSession().accept(frame, 'helper')).toThrow();
  for (const replay of ['result', 'step']) {
    const s = ready();
    s.accept(step, 'app');
    s.accept(result, 'helper');
    expect(() => replay === 'step' ? s.accept({ ...step, seq: 3 }, 'app')
      : s.accept({ ...result, seq: 3 }, 'helper')).toThrow();
  }
});
it.each(['stop', 'eof'])('drops a pending step on %s without replay', end => {
  const s = ready();
  s.accept(step, 'app');
  if (end === 'stop') s.accept({ ...env, type: 'stop', seq: 3 }, 'app');
  else s.close();
  expect(() => s.accept(result, 'helper')).toThrow();
  expect(() => s.accept(start, 'app')).toThrow();
  const fresh = ready();
  expect(() => fresh.accept(result, 'helper')).toThrow();
});
