/**
 * Noise messages over TCP use the framing the Noise specification suggests: a 2-byte big-endian
 * length, then the message. Application messages larger than one Noise message are split: the
 * first plaintext byte of each piece is 1 when more pieces follow and 0 on the last one.
 */
import { maxNoiseMessage } from './noise';

export const maxPiece = maxNoiseMessage - 16 - 1;
export const maxAssembled = 4 * 1024 * 1024;

export function frame(message: Buffer) {
  if (message.length > maxNoiseMessage) throw new Error('A frame is too large.');
  const header = Buffer.alloc(2);
  header.writeUInt16BE(message.length);
  return Buffer.concat([header, message]);
}

export class FrameReader {
  #buffer: Buffer = Buffer.alloc(0);
  /** Adds bytes from the socket and returns every complete frame. Throws if the peer sends an empty frame. */
  push(chunk: Buffer | string): Buffer[] {
    if (typeof chunk === 'string') throw new Error('Expected a binary frame.');
    this.#buffer = this.#buffer.length ? Buffer.concat([this.#buffer, chunk]) : chunk;
    const frames: Buffer[] = [];
    while (this.#buffer.length >= 2) {
      const length = this.#buffer.readUInt16BE(0);
      if (length === 0) throw new Error('Empty frame.');
      if (this.#buffer.length < 2 + length) break;
      frames.push(Buffer.from(this.#buffer.subarray(2, 2 + length)));
      this.#buffer = this.#buffer.subarray(2 + length);
    }
    return frames;
  }
  get pending() { return this.#buffer.length; }
}

/** Splits an application message into pieces that each fit in one Noise transport message. */
export function pieces(message: Buffer): Buffer[] {
  if (message.length > maxAssembled) throw new Error('The message is too large.');
  const out: Buffer[] = [];
  for (let offset = 0; offset === 0 || offset < message.length; offset += maxPiece) {
    const part = message.subarray(offset, offset + maxPiece);
    const last = offset + maxPiece >= message.length;
    out.push(Buffer.concat([Buffer.from([last ? 0 : 1]), part]));
  }
  return out;
}

export class Assembler {
  #parts: Buffer[] = [];
  #size = 0;
  /** Returns the whole message once its last piece arrives. */
  push(piece: Buffer): Buffer | undefined {
    if (!piece.length || piece[0]! > 1 || (piece[0] === 1 && piece.length === 1) || this.#parts.length >= 256) throw new Error('The message is damaged.');
    this.#size += piece.length - 1;
    if (this.#size > maxAssembled) throw new Error('The message is too large.');
    this.#parts.push(piece.subarray(1));
    if (piece[0] === 1) return undefined;
    const message = Buffer.concat(this.#parts);
    this.#parts = [];
    this.#size = 0;
    return message;
  }
}
