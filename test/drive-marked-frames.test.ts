import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { paintFrameTags } from '../src/main/drive/frame-tags';
import { DriveFrames, WindowObservations } from '../src/main/drive/markedFrames';
import type { Reading } from '../src/main/drive/screen';

const fixture = JSON.parse(readFileSync('test/fixtures/drive-marked-frames.json', 'utf8'));
const first = Buffer.from(fixture.first, 'base64'), second = Buffer.from(fixture.changed, 'base64');
const mark = { id: 1, kind: 'button', x: 3, y: 2, w: 5, h: 7, label: 'Less', focused: false, guarded: false, hidden: false };
const other = { ...mark, id: 2, x: 18, label: 'More' };
const header = (seq: number, png = first, controls = [mark, other]) => ({ v: 2, session: 1, seq, type: 'frame',
  frame: seq, width: 32, height: 12, encoding: png.length ? 'png' : 'none', bytes: png.length,
  place: { x: 0, y: 0, w: 32, h: 12 }, auto: false, controls });

// The synthetic PNGs contain a single grayscale scanline stream with filter zero.
function fixturePixels(png: Buffer) {
  const size = png.readUInt32BE(33);
  return inflateSync(png.subarray(41, 41 + size));
}
const create = (session: number) => new DriveFrames(session,
  bytes => ({ png: bytes, pixels: createHash('sha256').update(fixturePixels(bytes)).digest('hex') }));

describe('numbered Drive observations', () => {
  it('paints multi-digit wire IDs on the frame and clamps the badge at the right edge', () => {
    const bitmap = Buffer.alloc(32 * 12 * 4);
    paintFrameTags(bitmap, 32, 12, [{ id: 12, x: 31, y: 10 }]);
    const dots = (x: number) => [0,1,2].map(c => bitmap[(4 * 32 + x + c) * 4]);
    expect(dots(24)).toEqual([18,255,18]); // 1
    expect(dots(28)).toEqual([255,255,255]); // 2
    expect(bitmap[0]).toBe(0);
  });
  it('assigns v2 marks exactly once, omitting the redraw for pre-numbered legacy PNGs', () => {
    const ids: number[][] = [];
    const ring = new DriveFrames(1, (png, _width, _height, marks) => {
      ids.push(marks.map(c => c.id));
      return { pixels: 'fixture', png };
    });
    ring.accept(header(1), first); ring.accept(header(2), first, true);
    expect(ids).toEqual([[1,2],[]]);
  });
  it('preserves helper-drawn numbers and frame-local hit boxes; no redraw or coordinate input', () => {
    const ring = create(1);
    expect(ring.accept(header(1), first)).toMatchObject({ frame: 1, added: [1,2], imageChanged: true });
    const [seen] = ring.recent();
    expect(seen.png).toEqual(first);
    const row = fixturePixels(seen.png).subarray(2 * 33 + 1, 3 * 33);
    expect([...row.subarray(3,6)]).toEqual([0,255,0]); // top of 1
    expect([...row.subarray(18,21)]).toEqual([255,255,255]); // top of 2
    expect(seen.marks.map(m => [m.id,m.x,m.y])).toEqual([[1,3,2],[2,18,2]]);
    expect(JSON.stringify(seen.marks)).not.toContain('Less');
  });
  it('signals pixel, geometry, identity and focus changes without echoing labels', () => {
    const ring = create(1);
    ring.accept(header(1), first);
    expect(ring.accept(header(2), first)).toBeUndefined();
    const changed = ring.accept(header(3, first, [{ ...mark, x: 0, focused: true }, { ...other, id: 3 }]), first);
    expect(changed).toMatchObject({ previous: 2, imageChanged: false, updated: [1], added: [3], removed: [2] });
    expect(JSON.stringify(changed)).not.toContain('More');
    expect(ring.accept(header(4, second, [mark, other]), second)?.imageChanged).toBe(true);
    expect(ring.accept(header(5, Buffer.alloc(0)), Buffer.alloc(0))?.imageChanged).toBe(true);
    expect(ring.recent().at(-1)?.png.length).toBe(0);
  });
  it('keeps at most three private snapshots; callers cannot mutate saved data', () => {
    const ring = create(1);
    for (let i = 1; i <= 5; i++) ring.accept(header(i), first);
    const history = ring.recent();
    expect(history.map(f => f.frame)).toEqual([3,4,5]);
    history[0].png.fill(0); history[0].marks[0].x = 31;
    expect(ring.recent()[0].png).toEqual(first);
    expect(ring.recent()[0].marks[0].x).toBe(3);
    ring.close();
    expect(ring.recent()).toEqual([]);
    expect(() => ring.accept(header(6), first)).toThrow();
  });
  it('enforces the byte budget as well as the frame count', () => {
    // Oversized storage fixture; the decoder is injected so the test measures only retention.
    const large = Buffer.concat([first.subarray(0,-12), Buffer.alloc(2_100_000), first.subarray(-12)]);
    const ring = new DriveFrames(1, png => ({ pixels: 'fixture', png }));
    for (let i = 1; i <= 4; i++) ring.accept(header(i, large), large);
    expect(ring.recent().map(o => o.frame)).toEqual([3,4]);
  });
  it.each([
    [{ session: 2 }, first], [{ frame: 1 }, first], [{ seq: 1 }, first], [{ width: 31 }, first],
    [{ bytes: 2 }, first], [{}, first.subarray(0,-1)], [{}, Buffer.alloc(first.length)],
  ] as const)('abandons the buffer on an invalid or stale frame', (bad, png) => {
    const ring = create(1);
    ring.accept(header(1), first);
    expect(() => ring.accept({ ...header(2, png), ...bad }, png)).toThrow();
    expect(ring.recent()).toEqual([]);
  });
  it('projects negative desktop origins, clips geometry and retains the original visible ID', () => {
    const session = new WindowObservations(create);
    const reading: Reading = { app: 'Sketch', exe: 'sketch.exe', frame: first, controls: [
      { id: 1, kind: 'button', label: '', focused: false, x: -70, y: 4, width: 10, height: 5, hidden: true },
      { id: 2, kind: 'button', label: 'More', focused: true, x: -36, y: 4, width: 36, height: 6 },
    ], view: { x: -64, y: 0, width: 64, height: 24, pictureWidth: 32, pictureHeight: 12 } };
    expect(session.record(reading)?.added).toEqual([2]);
    expect(session.recent()[0].marks).toEqual([{ id: 2, x: 14, y: 2, w: 18, h: 3 }]);
    expect(session.record({ ...reading, app: 'Notes', exe: 'notes.exe' })?.previous).toBeUndefined();
    expect(session.recent()).toHaveLength(1);
    session.record({ ...reading, frame: undefined }); expect(session.recent()).toEqual([]);
    session.record(reading); session.record({ ...reading, instructs: true }); expect(session.recent()).toEqual([]);
    session.record(reading); session.clear(); expect(session.recent()).toEqual([]);
  });
});
