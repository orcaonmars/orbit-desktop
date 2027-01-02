// The local pipe contract. It describes data; accepting a record never permits input.
import { driveKinds } from '../../drive-types';
import { describe, parseAction } from './planner';
import type { DriveKind } from '../../drive-types';

export const driveWireLimits = { lineBytes: 128 * 1024, imageBytes: 3_000_000, controls: 150, edge: 1920 } as const;
export type DriveWireSide = 'app' | 'helper';

export interface WireControl {
  id: number; kind: DriveKind; label: string; x: number; y: number; w: number; h: number;
  focused: boolean; guarded: boolean; hidden: boolean;
}
/** A reading. Controls are in pixels of the frame; `place` is where the frame sits on the desktop. */
export interface WireFrame {
  type: 'frame'; v: 2; session: number; seq: number; frame: number; width: number; height: number;
  encoding: 'png' | 'none'; bytes: number; place: { x: number; y: number; w: number; h: number }; auto: boolean; complete?: boolean; controls: WireControl[];
}
interface Envelope { v: 2; session: number; seq: number }
export type HelperRecord = WireFrame | Envelope & (
  | { type: 'window'; app: string; exe: string }
  | { type: 'same'; frame: number; same: boolean; focus: number }
  | { type: 'pointed'; frame: number; voice: 'off' | 'spoken' | 'missing' }
  | { type: 'result'; frame: number; step: number; status: 'applied' | 'unchanged' | 'stale' | 'refused' | 'cancelled' | 'failed'; reviewMs: number; actionMs: number }
  | { type: 'listening'; heard: boolean }
  | { type: 'paused' } | { type: 'resumed' });

/** As long as Pagoda waits for the longest text in a slow program. See stepPatience in screen.ts. */
const longestStep = 300_000;

const invalid = (): never => { throw new Error('Invalid Drive record'); };
const int = (n: unknown, min = 1, max = 0x7fffffff): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= min && n <= max;
const row = (o: unknown): o is Record<string, unknown> => o !== null && typeof o === 'object' && !Array.isArray(o);
const fields = (o: Record<string, unknown>, keys: string) => {
  const names = keys.split(' ');
  return names.length === Object.keys(o).length && names.every(k => Object.hasOwn(o, k));
};
const one = (s: unknown, values: readonly string[]) => typeof s === 'string' && values.includes(s);
const name = (s: unknown) => typeof s === 'string' && /^[\p{L}\p{N} _.()&+-]{1,60}$/u.test(s);

function control(o: unknown, ids: Set<number>, width: number, height: number) {
  if (!row(o) || !fields(o, 'id kind label x y w h focused guarded hidden') || !int(o.id, 1, driveWireLimits.controls)
      || ids.has(o.id) || !one(o.kind, driveKinds) || typeof o.label !== 'string' || o.label.length > 100
      || /\p{Cc}/u.test(o.label) || typeof o.focused !== 'boolean' || typeof o.guarded !== 'boolean' || typeof o.hidden !== 'boolean'
      || !int(o.x, 0, width - 1) || !int(o.y, 0, height - 1)
      || !int(o.w, 1, width - o.x) || !int(o.h, 1, height - o.y)) return false;
  ids.add(o.id);
  return true;
}
const place = (o: unknown) => row(o) && fields(o, 'x y w h') && int(o.x, -65536, 65536) && int(o.y, -65536, 65536)
  && int(o.w, 1, 65536) && int(o.h, 1, 65536);

/** Validate one decoded record and return exactly how many raw bytes follow its newline. */
export function driveWireBodyBytes(o: unknown, from: DriveWireSide): number {
  if (!row(o) || o.v !== 2 || !int(o.seq) || !int(o.session)) return invalid();
  const exact = (tail: string) => fields(o, 'v session seq type' + (tail ? ' ' + tail : ''));
  const app = from === 'app', helper = from === 'helper';
  switch (o.type) {
    case 'start':
      if (app && exact('') && o.seq === 1) return 0;
      break;
    case 'stop': case 'look': case 'pause': case 'resume':
      if (app && exact('')) return 0;
      break;
    case 'read':
      if (app && exact('picture edge kilopixels') && (o.picture === 'window' ? int(o.edge, 640, driveWireLimits.edge) && int(o.kilopixels, 300, 3700)
        : one(o.picture, ['none', 'overview']) && o.edge === 0 && o.kilopixels === 0)) return 0;
      break;
    case 'again':
      if (app && exact('frame') && int(o.frame)) return 0;
      break;
    case 'point':
      if (app && exact('frame marks') && int(o.frame) && typeof o.marks === 'string'
          && /^[1-9]\d{0,2}:(?:box|ring|arrow)(?: [1-9]\d{0,2}:(?:box|ring|arrow)){0,2}$/.test(o.marks)) return 0;
      break;
    case 'step': {
      if (!app || !exact('frame step line minimum') || !int(o.frame) || !int(o.step)
          || !one(o.minimum, ['run', 'count', 'key']) || typeof o.line !== 'string') break;
      if (describe(parseAction(o.line)) === o.line) return 0;
      break;
    }
    case 'frame': {
      const proof = Object.hasOwn(o, 'complete');
      if (!helper || !exact('frame width height encoding bytes place auto controls' + (proof ? ' complete' : ''))
          || (proof && (typeof o.complete !== 'boolean' || (o.complete && o.bytes !== 0))) || !int(o.frame)
          || !int(o.width, 1, driveWireLimits.edge) || !int(o.height, 1, driveWireLimits.edge) || !int(o.bytes, 0, driveWireLimits.imageBytes)
          || (o.bytes === 0 ? o.encoding !== 'none' : o.encoding !== 'png') || !place(o.place) || typeof o.auto !== 'boolean'
          || !Array.isArray(o.controls) || o.controls.length > driveWireLimits.controls) break;
      const ids = new Set<number>(), w = o.width, h = o.height;
      if (o.controls.every(c => control(c, ids, w, h))) return o.bytes;
      break;
    }
    case 'window':
      if (helper && exact('app exe') && name(o.app) && name(o.exe) && /\.exe$/i.test(o.exe as string)) return 0;
      break;
    case 'same':
      if (helper && exact('frame same focus') && int(o.frame) && typeof o.same === 'boolean'
          && int(o.focus, 0, o.same ? driveWireLimits.controls : 0)) return 0;
      break;
    case 'pointed':
      if (helper && exact('frame voice') && int(o.frame) && one(o.voice, ['off', 'spoken', 'missing'])) return 0;
      break;
    case 'result':
      if (helper && exact('frame step status reviewMs actionMs') && int(o.frame) && int(o.step)
          && int(o.reviewMs, 0, longestStep) && int(o.actionMs, 0, longestStep)
          && one(o.status, ['applied', 'unchanged', 'stale', 'refused', 'cancelled', 'failed'])) return 0;
      break;
    case 'listening':
      if (helper && exact('heard') && typeof o.heard === 'boolean') return 0;
      break;
    case 'paused': case 'resumed':
      if (helper && exact('')) return 0;
      break;
  }
  return invalid();
}

/**
 * Takes the helper's bytes as they arrive. An image is counted, never searched, and each byte is copied once.
 * A header has to be exactly what JSON.stringify writes, which leaves no room for a repeated field, a BOM or spare space.
 */
export class DriveWireReader {
  private readonly text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  private line: Buffer[] = [];
  private lineBytes = 0;
  private header?: HelperRecord;
  private body: Buffer = Buffer.alloc(0);
  private filled = 0;
  constructor(private readonly deliver: (record: HelperRecord, body: Buffer) => void) {}

  push(chunk: Buffer) {
    for (let at = 0; at < chunk.length;) {
      if (this.header) {
        const count = chunk.copy(this.body, this.filled, at);
        this.filled += count;
        at += count;
        if (this.filled === this.body.length) this.complete();
        continue;
      }
      const end = chunk.indexOf(10, at), piece = chunk.subarray(at, end < 0 ? chunk.length : end);
      this.lineBytes += piece.length;
      if (this.lineBytes > driveWireLimits.lineBytes) invalid();
      this.line.push(piece);
      if (end < 0) return;
      at = end + 1;
      const text = this.text.decode(Buffer.concat(this.line));
      this.line = [];
      this.lineBytes = 0;
      const record: unknown = JSON.parse(text);
      if (JSON.stringify(record) !== text) invalid();
      this.body = Buffer.alloc(driveWireBodyBytes(record, 'helper'));
      this.filled = 0;
      this.header = record as HelperRecord;
      if (!this.body.length) this.complete();
    }
  }
  private complete() {
    const record = this.header!, body = this.body;
    this.header = undefined;
    this.body = Buffer.alloc(0);
    this.deliver(record, body);
  }
}
