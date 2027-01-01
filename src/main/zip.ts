import { Buffer } from 'node:buffer';
import { inflateRawSync } from 'node:zlib';

const endSignature = 0x06054b50;
const localSignature = 0x04034b50;
const directorySignature = 0x02014b50;
const locatorSignature = 0x07064b50;
const end64Signature = 0x06064b50;
const limit = 0xffff_ffff;

export const zipLocalSignature = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
export interface ZipLimits { maxEntries: number; maxOutputLength: number }
/** The archive is fine, but this entry is over the caller's limit. */
export class ZipEntryTooLarge extends Error {}

const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
  let value = byte;
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb8_8320 : 0);
  return value;
});

export function crc32(bytes: Uint8Array) {
  let value = limit;
  for (const byte of bytes) value = (value >>> 8) ^ crcTable[(value ^ byte) & 0xff];
  return (value ^ limit) >>> 0;
}

function invalid(): never {
  throw new Error('Invalid or unsupported ZIP archive.');
}

function endOfDirectory(bytes: Buffer) {
  const earliest = Math.max(0, bytes.length - 22 - 0xffff);
  for (let offset = bytes.length - 22; offset >= earliest; offset--) {
    if (bytes.readUInt32LE(offset) === endSignature && offset + 22 + bytes.readUInt16LE(offset + 20) === bytes.length) {
      return offset;
    }
  }
  return invalid();
}

function long(bytes: Buffer, offset: number) {
  const value = Number(bytes.readBigUInt64LE(offset));
  return Number.isSafeInteger(value) ? value : invalid();
}

/** The ZIP64 values of one entry, in file order. A tool may write them even when the entry is small. */
function readExtra(bytes: Buffer, offset: number, end: number): number[] | undefined {
  let found: number[] | undefined;
  while (offset < end) {
    if (end - offset < 4) return invalid();
    const next = offset + 4 + bytes.readUInt16LE(offset + 2);
    if (next > end) return invalid();
    if (bytes.readUInt16LE(offset) === 1) {
      if (found) return invalid();
      found = [];
      for (let at = offset + 4; at + 8 <= next && found.length < 3; at += 8) found.push(long(bytes, at));
    }
    offset = next;
  }
  return found;
}

/** Where the directory is. A ZIP64 record must sit right behind it and agree with the ordinary end record. */
function findDirectory(bytes: Buffer) {
  const end = endOfDirectory(bytes);
  const onDisk = bytes.readUInt16LE(end + 8);
  const entries = bytes.readUInt16LE(end + 10);
  const size = bytes.readUInt32LE(end + 12);
  const directory = bytes.readUInt32LE(end + 16);
  if (bytes.readUInt16LE(end + 4) || bytes.readUInt16LE(end + 6) || entries !== onDisk) return invalid();
  const locator = end - 20;
  if (locator < 0 || bytes.readUInt32LE(locator) !== locatorSignature) {
    if (entries === 0xffff || size === limit || directory === limit || directory + size !== end) return invalid();
    return { directory, entries, end };
  }
  const record = long(bytes, locator + 8);
  if (bytes.readUInt32LE(locator + 4) || bytes.readUInt32LE(locator + 16) > 1 || record + 56 > locator
    || bytes.readUInt32LE(record) !== end64Signature || record + 12 + long(bytes, record + 4) !== locator
    || bytes.readUInt32LE(record + 16) || bytes.readUInt32LE(record + 20)) return invalid();
  const real = { entries: long(bytes, record + 32), size: long(bytes, record + 40), directory: long(bytes, record + 48) };
  if (long(bytes, record + 24) !== real.entries || real.directory + real.size !== record
    || entries !== 0xffff && entries !== real.entries || size !== limit && size !== real.size
    || directory !== limit && directory !== real.directory) return invalid();
  return { directory: real.directory, entries: real.entries, end: record };
}

type Entry = {
  crc: number; compressedSize: number; size: number; flags: number; method: number; local: number;
  directory: number; name: Buffer;
};

function findEntry(bytes: Buffer, entryName: string, maxEntries: number): Entry | undefined {
  const { directory, entries, end } = findDirectory(bytes);
  if (entries > maxEntries) return invalid();

  const name = Buffer.from(entryName, 'utf8');
  let match: Entry | undefined;
  let offset = directory;
  for (let index = 0; index < entries; index++) {
    if (end - offset < 46 || bytes.readUInt32LE(offset) !== directorySignature) return invalid();
    const nameLength = bytes.readUInt16LE(offset + 28);
    const extraLength = bytes.readUInt16LE(offset + 30);
    const commentLength = bytes.readUInt16LE(offset + 32);
    const nameStart = offset + 46;
    const extraStart = nameStart + nameLength;
    const next = extraStart + extraLength + commentLength;
    if (next > end || bytes.readUInt16LE(offset + 34)) return invalid();
    const wide = readExtra(bytes, extraStart, extraStart + extraLength) ?? [];
    // Only the values that don't fit their ordinary field are in the ZIP64 part, always in this order.
    const value = (field: number) => {
      const short = bytes.readUInt32LE(offset + field);
      return short === limit ? wide.shift() ?? invalid() : short;
    };
    const size = value(24), compressedSize = value(20), local = value(42);
    if (local + 30 > directory) return invalid();
    if (bytes.subarray(nameStart, extraStart).equals(name)) {
      if (match) return invalid();
      match = { name, directory, local, compressedSize, size, flags: bytes.readUInt16LE(offset + 8),
        method: bytes.readUInt16LE(offset + 10), crc: bytes.readUInt32LE(offset + 16) };
    }
    offset = next;
  }
  if (offset !== end) return invalid();
  return match;
}

function asBuffer(input: Uint8Array) {
  return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
}

export function hasZipEntry(input: Uint8Array, entryName: string, maxEntries: number) {
  return Boolean(findEntry(asBuffer(input), entryName, maxEntries));
}

export function readZipEntry(input: Uint8Array, entryName: string, limits: ZipLimits): Uint8Array {
  const bytes = asBuffer(input);
  const entry = findEntry(bytes, entryName, limits.maxEntries);
  if (!entry || entry.flags & 1 || (entry.method !== 0 && entry.method !== 8)) return invalid();
  if (entry.size > limits.maxOutputLength) throw new ZipEntryTooLarge('This ZIP entry is too large.');
  const { local, directory, name, compressedSize, method } = entry;
  if (bytes.readUInt32LE(local) !== localSignature || bytes.readUInt16LE(local + 6) !== entry.flags
    || bytes.readUInt16LE(local + 8) !== method) return invalid();
  const nameStart = local + 30;
  const extraStart = nameStart + bytes.readUInt16LE(local + 26);
  const start = extraStart + bytes.readUInt16LE(local + 28);
  const end = start + compressedSize;
  if (end > directory || !bytes.subarray(nameStart, extraStart).equals(name)
    || (method === 0 && compressedSize !== entry.size)) return invalid();
  const wide = readExtra(bytes, extraStart, start);
  if (bytes.readUInt32LE(local + 18) === limit || bytes.readUInt32LE(local + 22) === limit) {
    // With flag 8 the sizes follow the data, so the values here can be empty.
    if (!wide || wide.length < 2 || !(entry.flags & 8) && (wide[0] !== entry.size || wide[1] !== compressedSize)) return invalid();
  }
  const compressed = bytes.subarray(start, end);
  const result = method === 8
    ? inflateRawSync(compressed, { maxOutputLength: Math.max(1, entry.size) })
    : compressed;
  if (result.length !== entry.size || crc32(result) !== entry.crc) return invalid();
  return result;
}
