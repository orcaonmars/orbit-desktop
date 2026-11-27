import { Buffer } from 'node:buffer';
import { inflateRawSync } from 'node:zlib';

const endSignature = 0x06054b50;
const localSignature = 0x04034b50;
const directorySignature = 0x02014b50;
const locatorSignature = 0x07064b50;
const limit = 0xffff_ffff;

export const zipLocalSignature = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
export interface ZipLimits { maxEntries: number; maxOutputLength: number }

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

function checkExtra(bytes: Buffer, offset: number, end: number) {
  while (offset < end) {
    if (end - offset < 4 || bytes.readUInt16LE(offset) === 1) return invalid();
    offset += 4 + bytes.readUInt16LE(offset + 2);
  }
  if (offset !== end) return invalid();
}

type Entry = {
  crc: number; compressedSize: number; size: number; flags: number; method: number; local: number;
  directory: number; name: Buffer;
};

function findEntry(bytes: Buffer, entryName: string, maxEntries: number): Entry | undefined {
  const end = endOfDirectory(bytes);
  const onDisk = bytes.readUInt16LE(end + 8);
  const entries = bytes.readUInt16LE(end + 10);
  const size = bytes.readUInt32LE(end + 12);
  const directory = bytes.readUInt32LE(end + 16);
  if (bytes.readUInt16LE(end + 4) || bytes.readUInt16LE(end + 6) || entries !== onDisk || entries === 0xffff
    || entries > maxEntries || size === limit || directory === limit || directory + size !== end
    || (end >= 20 && bytes.readUInt32LE(end - 20) === locatorSignature)) return invalid();

  const name = Buffer.from(entryName, 'utf8');
  let match: Entry | undefined;
  let offset = directory;
  for (let index = 0; index < entries; index++) {
    if (end - offset < 46 || bytes.readUInt32LE(offset) !== directorySignature) return invalid();
    const nameLength = bytes.readUInt16LE(offset + 28);
    const extraLength = bytes.readUInt16LE(offset + 30);
    const commentLength = bytes.readUInt16LE(offset + 32);
    const compressedSize = bytes.readUInt32LE(offset + 20);
    const size = bytes.readUInt32LE(offset + 24);
    const local = bytes.readUInt32LE(offset + 42);
    const nameStart = offset + 46;
    const extraStart = nameStart + nameLength;
    const next = extraStart + extraLength + commentLength;
    if (next > end || bytes.readUInt16LE(offset + 34) || compressedSize === limit || size === limit
      || local + 30 > directory) return invalid();
    checkExtra(bytes, extraStart, extraStart + extraLength);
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
  if (!entry || entry.flags & 1 || (entry.method !== 0 && entry.method !== 8) || entry.size > limits.maxOutputLength) {
    return invalid();
  }
  const { local, directory, name, compressedSize, method } = entry;
  if (bytes.readUInt32LE(local) !== localSignature || bytes.readUInt16LE(local + 6) !== entry.flags
    || bytes.readUInt16LE(local + 8) !== method || bytes.readUInt32LE(local + 18) === limit
    || bytes.readUInt32LE(local + 22) === limit) return invalid();
  const nameStart = local + 30;
  const extraStart = nameStart + bytes.readUInt16LE(local + 26);
  const start = extraStart + bytes.readUInt16LE(local + 28);
  const end = start + compressedSize;
  if (end > directory || !bytes.subarray(nameStart, extraStart).equals(name)
    || (method === 0 && compressedSize !== entry.size)) return invalid();
  checkExtra(bytes, extraStart, start);
  const compressed = bytes.subarray(start, end);
  const result = method === 8
    ? inflateRawSync(compressed, { maxOutputLength: Math.max(1, entry.size) })
    : compressed;
  if (result.length !== entry.size || crc32(result) !== entry.crc) return invalid();
  return result;
}
