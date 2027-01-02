import { describe, expect, it, vi } from 'vitest';
import { DriveWireReader, driveWireBodyBytes, driveWireLimits } from '../src/main/drive/wire-v2';
import { stepPatience } from '../src/main/drive/screen';

const env = { v: 2, session: 5, seq: 1 };
const mark = { id: 4, kind: 'button', label: 'Map', x: 1, y: 0, w: 3, h: 2, focused: false, guarded: false, hidden: false };
const frame = { ...env, type: 'frame', frame: 7, width: 5, height: 2, encoding: 'png', bytes: 3,
  place: { x: -40, y: 0, w: 10, h: 4 }, auto: false, controls: [mark] };
const step = { ...env, seq: 2, type: 'step', step: 1, frame: 7, minimum: 'key', line: 'click 4' };
const result = { ...env, seq: 2, type: 'result', step: 1, frame: 7, status: 'refused', reviewMs: 0, actionMs: 0 };
const app = [{ ...env, type: 'start' }, { ...env, type: 'stop', seq: 3 }, { ...env, type: 'look' }, { ...env, type: 'pause' }, { ...env, type: 'resume' }, step,
  { ...env, type: 'read', picture: 'none', edge: 0, kilopixels: 0 }, { ...env, type: 'read', picture: 'window', edge: 1568, kilopixels: 1150 },
  { ...env, type: 'again', frame: 7 }, { ...env, type: 'point', frame: 7, marks: '4:box 5:ring 6:arrow' }];
const helper = [result, { ...env, type: 'window', app: 'Excel', exe: 'EXCEL.EXE' }, { ...env, type: 'same', frame: 7, same: true, focus: 2 },
  { ...env, type: 'pointed', frame: 7, voice: 'off' }, { ...env, type: 'listening', heard: false }, { ...env, type: 'paused' }, { ...env, type: 'resumed' }];

describe('Drive local wire v2', () => {
  it('defines each direction, exact fields, and a minimum review level rather than an approval', () => {
    for (const [side, other, records] of [['app', 'helper', app], ['helper', 'app', helper]] as const) for (const record of records) {
      expect(driveWireBodyBytes(record, side)).toBe(0);
      expect(() => driveWireBodyBytes(record, other)).toThrow();
      expect(() => driveWireBodyBytes({ ...record, confirmed: true }, side)).toThrow();
      expect(() => driveWireBodyBytes({ ...record, v: 1 }, side)).toThrow();
    }
    expect(() => driveWireBodyBytes({ ...step, line: 'click 4\n' }, 'app')).toThrow();
  });
  it.each([
    [{ ...env, type: 'read', picture: 'window', edge: 2576, kilopixels: 3700 }, 'app'], [{ ...env, type: 'read', picture: 'none', edge: 800, kilopixels: 0 }, 'app'],
    [{ ...env, type: 'read', picture: 'desktop', edge: 0, kilopixels: 0 }, 'app'], [{ ...env, type: 'point', frame: 7, marks: '4:text' }, 'app'],
    [{ ...env, type: 'point', frame: 7, marks: '1:box 2:box 3:box 4:box' }, 'app'], [{ ...env, type: 'window', app: 'Bad‮name', exe: 'bad.exe' }, 'helper'],
    [{ ...env, type: 'window', app: 'Tool', exe: 'tool' }, 'helper'], [{ ...env, type: 'same', frame: 7, same: false, focus: 2 }, 'helper'],
    [{ ...result, reviewMs: -1 }, 'helper'], [{ ...result, actionMs: 300_001 }, 'helper'], [{ ...result, reviewMs: '1' }, 'helper'],
  ] as const)('refuses values outside the contract %#', (record, side) => {
    expect(() => driveWireBodyBytes(record, side)).toThrow();
  });
  it.each([{ v: 1 }, { seq: 0 }, { bytes: -1 }, { bytes: 3_000_001 }, { bytes: 1.1 }, { width: 0 },
    { encoding: 'none' }, { controls: [mark, mark] }, { controls: [{ ...mark, w: 5 }] },
    { controls: [{ ...mark, value: 'not a label' }] }, { controls: [{ ...mark, focused: 1 }] }, { controls: [{ ...mark, hidden: undefined }] },
    { controls: [{ ...mark, label: 'a\nb' }] }, { controls: Array(151).fill(mark) }, { place: { x: 0, y: 0, w: 0, h: 4 } }, { place: null },
    { auto: 'true' }])('rejects malformed frames %#', change => {
    expect(driveWireBodyBytes(frame, 'helper')).toBe(3);
    expect(() => driveWireBodyBytes({ ...frame, ...change }, 'helper')).toThrow();
  });
});

describe('reading the pipe', () => {
  const line = (record: unknown) => Buffer.from(JSON.stringify(record) + '\n');
  it('counts image bytes and never searches them, wherever the stream is cut', () => {
    const wide = { ...frame, controls: [{ ...mark, label: '地图 "A" 😀' }] }, image = Buffer.from([10, 0, 255]);
    const wire = Buffer.concat([line(wide), image, line(result), line({ ...frame, bytes: 0, encoding: 'none' })]);
    for (let size = 1; size <= wire.length; size++) {
      const seen = vi.fn(), reader = new DriveWireReader(seen);
      for (let at = 0; at < wire.length; at += size) reader.push(wire.subarray(at, at + size));
      expect(seen.mock.calls).toEqual([[wide, image], [result, Buffer.alloc(0)], [{ ...frame, bytes: 0, encoding: 'none' }, Buffer.alloc(0)]]);
    }
  });
  it('refuses repeated fields, spare space, a BOM, broken text and an endless header', () => {
    const text = JSON.stringify(result);
    for (const bad of [text.replace('"seq":2', '"seq":1,"seq":2'), ' ' + text, text + '\r', '﻿' + text, text.replace(':2,', ':2.0,'), 'null', '{'])
      expect(() => new DriveWireReader(vi.fn()).push(Buffer.from(bad + '\n')), bad).toThrow();
    expect(() => new DriveWireReader(vi.fn()).push(Buffer.concat([Buffer.from([0xff]), line(result)]))).toThrow();
    const reader = new DriveWireReader(vi.fn()), part = Buffer.alloc(64 * 1024, 'a');
    reader.push(part);
    reader.push(part);
    expect(driveWireLimits.lineBytes).toBe(2 * part.length);
    expect(() => reader.push(Buffer.from('a'))).toThrow();
  });
});

it('takes the time that the longest text needs in a slow program', () => {
  const slow = stepPatience({ op: 'type', id: 1, text: 'a'.repeat(1000) });
  expect(driveWireBodyBytes({ ...result, status: 'applied', actionMs: slow }, 'helper')).toBe(0);
});

it('accepts native complete-scan evidence only as a boolean on a controls-only frame', () => {
  const controls = { ...frame, bytes: 0, encoding: 'none' };
  for (const complete of [true, false]) expect(driveWireBodyBytes({ ...controls, complete }, 'helper')).toBe(0);
  expect(driveWireBodyBytes(controls, 'helper')).toBe(0); // Legacy layout has no widened proof.
  for (const complete of [1, 'true', null, {}, []])
    expect(() => driveWireBodyBytes({ ...controls, complete }, 'helper')).toThrow();
  expect(() => driveWireBodyBytes({ ...frame, complete: true }, 'helper')).toThrow();
  expect(() => driveWireBodyBytes({ ...controls, complete: true, title: 'unrequested' }, 'helper')).toThrow();
  expect(() => driveWireBodyBytes({ ...controls, complete: true }, 'app')).toThrow();
});
