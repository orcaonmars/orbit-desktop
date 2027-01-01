import { describe, expect, it } from 'vitest';
import { driveWireBodyBytes } from '../src/main/drive/wire-v2';

const env = { v: 2, session: 5, seq: 1 };
const mark = { id: 4, kind: 'button', label: 'Map', x: 1, y: 0, w: 3, h: 2, focused: false, guarded: false };
const frame = { ...env, type: 'frame', frame: 7, width: 5, height: 2, encoding: 'png', bytes: 3, controls: [mark] };
const step = { ...env, seq: 2, type: 'step', step: 1, frame: 7, minimum: 'key', line: 'click 4' };
const result = { ...env, seq: 2, type: 'result', step: 1, frame: 7, status: 'refused' };
describe('Drive local wire v2', () => {
  it('defines each direction, and a minimum review level rather than an approval', () => {
    for (const value of [{ ...env, type: 'start' }, step, { ...env, type: 'stop', seq: 3 }]) {
      expect(driveWireBodyBytes(value, 'app')).toBe(0);
      expect(() => driveWireBodyBytes(value, 'helper')).toThrow();
    }
    expect(driveWireBodyBytes(result, 'helper')).toBe(0);
    expect(() => driveWireBodyBytes(result, 'app')).toThrow();
    expect(() => driveWireBodyBytes({ ...step, confirmed: true }, 'app')).toThrow();
    expect(() => driveWireBodyBytes({ ...step, line: 'click 4\n' }, 'app')).toThrow();
  });
  it('delimits opaque image bytes by count, not by embedded newlines or UTF-8', () => {
    const first = Buffer.from(JSON.stringify(frame) + '\n');
    const wire = Buffer.concat([first, Buffer.from([0, 10, 255]), Buffer.from(JSON.stringify(result) + '\n')]);
    const split = wire.indexOf(10) + 1;
    const count = driveWireBodyBytes(JSON.parse(wire.subarray(0, split).toString()), 'helper');
    expect(wire.subarray(split, split + count)).toEqual(Buffer.from([0, 10, 255]));
    expect(JSON.parse(wire.subarray(split + count).toString())).toEqual(result);
    expect(driveWireBodyBytes({ ...frame, bytes: 0, encoding: 'none' }, 'helper')).toBe(0);
  });
  it.each([{ v: 1 }, { seq: 0 }, { bytes: -1 }, { bytes: 3_000_001 }, { bytes: 1.1 }, { width: 0 },
    { encoding: 'none' }, { controls: [mark, mark] }, { controls: [{ ...mark, w: 5 }] },
    { controls: [{ ...mark, value: 'not a label' }] }, { controls: [{ ...mark, focused: 1 }] },
    { controls: [{ ...mark, label: 'a\nb' }] }, { controls: Array(151).fill(mark) }])('rejects malformed frames %#', change => {
    expect(() => driveWireBodyBytes({ ...frame, ...change }, 'helper')).toThrow();
  });
});
