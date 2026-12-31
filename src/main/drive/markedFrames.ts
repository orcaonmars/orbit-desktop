import { createHash } from 'node:crypto';
import type { DriveKind } from '../../drive-types';
import { inPicture } from './pointing';
import type { Reading } from './screen';
import { paintFrameTags } from './frame-tags';
import { driveWireBodyBytes, driveWireLimits } from './wire-v2';

interface WireControl {
  id: number; kind: DriveKind; x: number; y: number; w: number; h: number;
  focused: boolean; guarded: boolean; label: string;
}
interface FrameHeader {
  type: 'frame'; session: number; seq: number; frame: number; width: number; height: number;
  controls: WireControl[];
}
export interface FrameChange {
  frame: number; previous?: number; imageChanged: boolean; sizeChanged: boolean;
  /** Names these exact pixels, so a picture that comes back is recognized. */
  picture?: string;
  added: number[]; removed: number[]; updated: number[];
}
type ControlMark = Pick<WireControl, 'id' | 'x' | 'y' | 'w' | 'h'>;
interface Observation { frame: number; width: number; height: number; marks: ControlMark[]; png: Buffer }
interface Saved extends Observation { signature: Map<number, string>; pixels?: string }

const invalid = () => new Error('Invalid Drive frame');
const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');

/** Decode only the bounded redacted PNG. Compare pixels, not compression. */
function pngEnvelope(bytes: Buffer, width: number, height: number) {
  if (bytes.length < 45 || bytes.toString('hex', 0, 8) !== '89504e470d0a1a0a' ||
      bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR' ||
      bytes.readUInt32BE(16) !== width || bytes.readUInt32BE(20) !== height ||
      bytes.toString('hex', bytes.length - 12) !== '0000000049454e44ae426082') throw invalid();
}

function picture(bytes: Buffer, width: number, height: number, marks: readonly ControlMark[]) {
  const { nativeImage } = require('electron') as typeof import('electron');
  const image = nativeImage.createFromBuffer(bytes);
  const size = image.getSize();
  if (image.isEmpty() || size.width !== width || size.height !== height) throw invalid();
  const bitmap = image.toBitmap();
  const pixels = hash(bitmap);
  if (!marks.length) return { pixels, png: bytes };
  paintFrameTags(bitmap, width, height, marks);
  const png = nativeImage.createFromBitmap(bitmap, { width, height }).toPNG();
  if (!png.length || png.length > driveWireLimits.imageBytes) throw invalid();
  return { pixels, png };
}

/** Attach numbers to v2 images; preserve the legacy helper's existing marks.
 * The session owns the last three frames (six MB total). Nothing here executes a step or writes to disk. */
export class DriveFrames {
  private saved: Saved[] = [];
  private lastSeq = 0;
  private lastFrame = 0;
  private closed = false;
  constructor(private readonly session: number, private readonly render = picture) {}

  accept(record: unknown, png: Buffer, alreadyNumbered = false): FrameChange | undefined {
    if (this.closed) throw invalid();
    try {
      const count = driveWireBodyBytes(record, 'helper');
      const f = record as FrameHeader;
      if (f.type !== 'frame' || count !== png.length || this.session !== f.session ||
          f.seq <= this.lastSeq || f.frame <= this.lastFrame) throw invalid();
      if (count) pngEnvelope(png, f.width, f.height);
      const previous = this.saved.at(-1);

      const signature = new Map(f.controls.map(c => [c.id, hash(JSON.stringify(
        [c.kind, c.label, c.x, c.y, c.w, c.h, c.focused, c.guarded]))]));
      const marks = f.controls.map(({ id, x, y, w, h }) => ({ id, x, y, w, h }));
      const image = count ? this.render(png, f.width, f.height, alreadyNumbered ? [] : marks) : undefined;
      const digest = image?.pixels;
      const change: FrameChange = { frame: f.frame, previous: previous?.frame,
        imageChanged: previous?.pixels !== digest, picture: digest, sizeChanged: !previous || previous.width !== f.width || previous.height !== f.height,
        added: [...signature.keys()].filter(id => !previous?.signature.has(id)),
        removed: [...previous?.signature.keys() ?? []].filter(id => !signature.has(id)),
        updated: [...signature.keys()].filter(id => previous?.signature.has(id) && previous.signature.get(id) !== signature.get(id)) };
      this.lastFrame = f.frame;
      this.lastSeq = f.seq;
      this.saved.push({ frame: f.frame, width: f.width, height: f.height, png: Buffer.from(image?.png ?? png), pixels: digest, marks, signature });
      while (this.saved.length > 3 || this.saved.reduce((sum, item) => sum + item.png.length, 0) > 6_000_000)
        this.saved.shift()!.png.fill(0);
      return change.imageChanged || change.sizeChanged || change.added.length || change.removed.length || change.updated.length
        ? change : undefined;
    } catch (error) {
      this.close();
      throw error;
    }
  }

  recent(): Observation[] {
    return this.saved.map(({ frame, width, height, marks, png }) =>
      ({ frame, width, height, marks: marks.map(c => ({ ...c })), png: Buffer.from(png) }));
  }
  close() {
    this.saved.forEach(s => s.png.fill(0));
    this.saved = [];
    this.closed = true;
  }
}

/** Adapt today's masked and numbered window capture to the frame-local v2 contract, only after
 * the caller has rechecked the allowed foreground window. No legacy desktop coordinates persist. */
export class WindowObservations {
  private window?: string;
  private history?: DriveFrames;
  private sequence = 0;
  constructor(private readonly create = (session: number) => new DriveFrames(session)) {}

  record(reading: Reading) {
    const view = reading.view;
    if (!view || !reading.frame || reading.instructs) { this.clear(); return undefined; }
    const key = JSON.stringify([reading.app, reading.exe]);
    if (key !== this.window) { this.clear(); this.window = key; this.history = this.create(1); }
    const width = view.pictureWidth, height = view.pictureHeight;
    const controls: WireControl[] = [];
    for (const control of reading.controls) {
      if (control.hidden) continue;
      const c = inPicture(control, view);
      const x = Math.max(0, c.x), y = Math.max(0, c.y);
      const w = Math.min(width, c.x + c.width) - x, h = Math.min(height, c.y + c.height) - y;
      if (w > 0 && h > 0) controls.push({ id: c.id, kind: c.kind, label: c.label, x, y, w, h,
        focused: c.focused, guarded: !!c.guarded });
    }
    const seq = ++this.sequence;
    return this.history!.accept({ type: 'frame', v: 2, session: 1, seq, frame: seq,
      width, height, encoding: 'png', bytes: reading.frame.length, controls }, reading.frame, true);
  }

  recent() { return this.history?.recent() ?? []; }
  clear() { this.history?.close(); this.history = undefined; this.window = undefined; this.sequence = 0; }
}
