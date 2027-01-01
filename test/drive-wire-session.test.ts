import { expect, it } from 'vitest';
import { DriveWireSession } from '../src/main/drive/wire-session';

const mark = { id: 2, kind: 'button', label: 'Map', x: 0, y: 0, w: 2, h: 2, focused: false, guarded: false, hidden: false };
const look = { type: 'look' }, window = { type: 'window', app: 'Sketch', exe: 'sketch.exe' };
const read = { type: 'read', picture: 'none', edge: 0, kilopixels: 0 };
const frame = { type: 'frame', frame: 4, width: 4, height: 4, encoding: 'none', bytes: 0, place: { x: 0, y: 0, w: 4, h: 4 }, auto: false,
  controls: [mark, { ...mark, id: 3, hidden: true }] };
const step = { type: 'step', frame: 4, step: 1, minimum: 'key', line: 'click 2' };
const result = { type: 'result', frame: 4, step: 1, status: 'applied', reviewMs: 0, actionMs: 0 };
const again = { type: 'again', frame: 4 }, same = { type: 'same', frame: 4, same: true, focus: 0 };

/** Numbers each record by its direction, unless it brings its own number. */
function pipe() {
  const session = new DriveWireSession(), seq = { app: 0, helper: 0 };
  const from = (side: 'app' | 'helper') => (...records: object[]) => {
    for (const record of records) session.accept({ v: 2, session: 11, seq: ++seq[side], ...record }, side);
  };
  const app = from('app'), helper = from('helper');
  app({ type: 'start' });
  return { app, helper, session };
}
function ready() {
  const p = pipe();
  p.app(look); p.helper(window); p.app(read); p.helper(frame);
  return p;
}

it('runs steps on the current frame only, and checks the window between two of them', () => {
  const { app, helper } = ready();
  app(step); helper(result);
  app(again); helper(same);
  app({ ...step, step: 2 }); helper({ ...result, step: 2, status: 'stale' });
  app(look); helper(window); app(read); helper({ ...frame, frame: 9, controls: [{ ...mark, id: 7 }] });
  app({ ...step, step: 6, frame: 9, line: 'click 7' }); helper({ ...result, step: 6, frame: 9 });
  expect(() => app({ ...step, step: 7, frame: 9, line: 'click 7' })).toThrow();
});
it.each([
  ['another session', { ...step, session: 12 }], ['an old frame', { ...step, frame: 3 }], ['a jumped number', { ...step, seq: 9 }],
  ['a missing control', { ...step, line: 'press 5 Left' }], ['a hidden control', { ...step, line: 'click 3' }], ['marks on a hidden control', { type: 'point', frame: 4, marks: '2:box 3:ring' }],
  ['a second start', { type: 'start' }], ['a reading without a look', read], ['a check before any step', again], ['a resume without a pause', { type: 'resume' }],
] as const)('refuses %s and cannot go on after it', (_, record) => {
  const { app } = ready();
  expect(() => app(record)).toThrow();
  expect(() => app(step)).toThrow();
});
it.each([['a repeated frame', frame], ['an unasked result', result], ['an unasked check', same], ['an unasked window', window], ['an unasked resume', { type: 'resumed' }],
] as const)('refuses %s from the helper', (_, record) => {
  const { app, helper } = ready();
  expect(() => helper(record)).toThrow();
  expect(() => app(step)).toThrow();
});
it.each([
  ['second step', { ...step, step: 2 }, 'app'], ['look', look, 'app'], ['frame', { ...frame, frame: 5 }, 'helper'],
  ['wrong step', { ...result, step: 2 }, 'helper'], ['wrong frame', { ...result, frame: 5 }, 'helper'], ['wrong reply', same, 'helper'],
] as const)('does not accept a %s over an outstanding step', (_, record, side) => {
  const p = ready();
  p.app(step);
  expect(() => p[side](record)).toThrow();
});
it('needs a new step number, and a new reading after a refusal or a window that changed', () => {
  for (const reply of ['refused', 'stale', 'failed']) {
    const { app, helper } = ready();
    app(step); helper({ ...result, status: reply });
    expect(() => app(again)).toThrow();
  }
  const repeated = ready();
  repeated.app(step); repeated.helper(result); repeated.app(again); repeated.helper(same);
  expect(() => repeated.app(step)).toThrow();
  const moved = ready();
  moved.app(step); moved.helper(result); moved.app(again); moved.helper({ ...same, same: false });
  expect(() => moved.app({ ...step, step: 2 })).toThrow();
});
it('lets a pause end whatever was going on, and needs a new reading after it', () => {
  const { app, helper } = ready();
  app(step, { type: 'pause' }); helper({ type: 'paused' });
  app({ type: 'resume' }); helper({ type: 'resumed' });
  // Moving the mouse while a pause ends is another pause.
  app({ type: 'pause' }); helper({ type: 'paused' });
  app({ type: 'resume' }); helper({ type: 'paused' });
  app({ type: 'resume' }); helper({ type: 'resumed' });
  app(look); helper(window); app(read); helper({ ...frame, frame: 5 });
  app({ ...step, frame: 5, step: 2 });
  for (const late of [result, frame, { type: 'paused' }]) {
    const p = ready();
    p.app(step); p.helper({ type: 'paused' });
    expect(() => p.helper(late)).toThrow();
  }
  for (const early of [look, step, { type: 'pause' }]) {
    const p = ready();
    p.helper({ type: 'paused' });
    expect(() => p.app(early)).toThrow();
  }
});
it.each(['stop', 'eof'])('drops a pending step on %s without replay', end => {
  const { app, helper, session } = ready();
  app(step);
  if (end === 'stop') app({ type: 'stop' });
  else session.close();
  expect(() => helper(result)).toThrow();
  expect(() => session.accept({ v: 2, session: 11, seq: 1, type: 'start' }, 'app')).toThrow();
  expect(() => new DriveWireSession().accept({ v: 2, session: 11, seq: 1, ...window }, 'helper')).toThrow();
});
