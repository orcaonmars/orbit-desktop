import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { vi } from 'vitest';
import type { PictureSize } from '../../src/main/drive/pointing';
import { ScreenReader } from '../../src/main/drive/screen';
import { driveWireBodyBytes, type WireFrame } from '../../src/main/drive/wire-v2';

/** A made-up window, with places on the desktop. */
export interface FakeWindow {
  app: string; exe: string; png?: string; auto?: unknown; complete?: unknown; view?: { x: number; y: number; width: number; height: number };
  items: { kind: string; label: string; x: number; y: number; width: number; height: number; focused?: unknown; hidden?: unknown; guarded?: unknown }[];
}

/** The frame that the Windows helper sends for this window. Without a picture, one frame pixel is one pixel of the desktop. */
export function frameOf({ png = '', view, auto = false, complete, items }: FakeWindow, frame = 1) {
  const image = Buffer.from(png, 'base64');
  const width = image.length ? image.readUInt32BE(16) : 1920, height = image.length ? image.readUInt32BE(20) : 1080;
  const place = view ? { x: view.x, y: view.y, w: view.width, h: view.height } : { x: 0, y: 0, w: 1920, h: 1080 };
  const across = width / place.w, down = height / place.h;
  const cut = (value: number, most: number) => Math.max(0, Math.min(most, value));
  const controls = items.map((item, index) => {
    const { kind, label, focused = false, guarded = false, hidden = false } = item;
    const x = cut(Math.floor((item.x - place.x) * across), width - 1), y = cut(Math.floor((item.y - place.y) * down), height - 1);
    return { id: index + 1, kind, label, x, y, w: Math.max(1, cut(Math.ceil((item.x - place.x + item.width) * across), width) - x),
      h: Math.max(1, cut(Math.ceil((item.y - place.y + item.height) * down), height) - y), focused, guarded, hidden };
  });
  return { fields: { frame, width, height, encoding: image.length ? 'png' : 'none', bytes: image.length, place, auto, ...(complete !== undefined && { complete }), controls }, image };
}

/** What Pagoda makes of this window once it passed the wire checks. */
export function decodeWindow(window: FakeWindow, vision: boolean | PictureSize, reader = new ScreenReader()) {
  const { fields, image } = frameOf(window);
  const record = { v: 2, session: 1, seq: 1, type: 'frame', ...fields };
  driveWireBodyBytes(record, 'helper');
  return reader.decode(record as WireFrame, image, window, vision);
}

/** Stands in for OrbitDrive.exe. It answers only what the test tells it to. */
export function fakeHelper() {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill: vi.fn() });
  let session = 0, seq = 0;
  /** What Pagoda sent since the last call, without the envelope. */
  const requests = () => {
    const lines = (child.stdin.read() as Buffer | null)?.toString().split('\n').slice(0, -1) ?? [];
    return lines.map(line => {
      const { v: _v, seq: _seq, session: id, ...record } = JSON.parse(line);
      session = id;
      return record as { type: string } & Record<string, unknown>;
    });
  };
  const send = (type: string, fields: object = {}, body = Buffer.alloc(0)) => {
    if (!session) throw new Error('Read the start record first.');
    child.stdout.write(Buffer.concat([Buffer.from(JSON.stringify({ v: 2, session, seq: ++seq, type, ...fields }) + '\n'), body]));
  };
  const sendFrame = (window: FakeWindow, frame = 1) => {
    const { fields, image } = frameOf(window, frame);
    send('frame', fields, image);
  };
  return { child, requests, send, sendFrame };
}
