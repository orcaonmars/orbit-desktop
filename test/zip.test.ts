import { Buffer } from 'node:buffer';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { crc32, hasZipEntry, readZipEntry, ZipEntryTooLarge, zipLocalSignature } from '../src/main/zip';

interface Item { name: string; data: Buffer; method?: 0 | 8; flags?: number }

function u16(value: number) {
  const buffer = Buffer.alloc(2);
  buffer.writeUInt16LE(value);
  return buffer;
}

function u32(value: number) {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32LE(value >>> 0);
  return buffer;
}

/** Writes a minimal single-disk archive, the same shape that common tools produce. */
function makeZip(items: Item[], comment = '') {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const item of items) {
    const method = item.method ?? 8;
    const flags = item.flags ?? 0;
    const name = Buffer.from(item.name, 'utf8');
    const body = method === 8 ? deflateRawSync(item.data) : item.data;
    const crc = crc32(item.data);
    const local = Buffer.concat([u32(0x04034b50), u16(20), u16(flags), u16(method), u16(0), u16(0), u32(crc),
      u32(body.length), u32(item.data.length), u16(name.length), u16(0), name, body]);
    central.push(Buffer.concat([u32(0x02014b50), u16(20), u16(20), u16(flags), u16(method), u16(0), u16(0), u32(crc),
      u32(body.length), u32(item.data.length), u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset), name]));
    locals.push(local);
    offset += local.length;
  }
  const directory = Buffer.concat(central);
  const note = Buffer.from(comment, 'utf8');
  const end = Buffer.concat([u32(0x06054b50), u16(0), u16(0), u16(items.length), u16(items.length),
    u32(directory.length), u32(offset), u16(note.length), note]);
  return Buffer.concat([...locals, directory, end]);
}

/** One stored entry with every size and position in the ZIP64 fields, as tools that stream large archives write it. */
function makeZip64(data: Buffer, { size = data.length, records = 1n, flags = 0 } = {}) {
  const name = Buffer.from('a.txt'), max = 0xffff_ffff;
  const u64 = (value: number | bigint) => { const buffer = Buffer.alloc(8); buffer.writeBigUInt64LE(BigInt(value)); return buffer; };
  const local = Buffer.concat([u32(0x04034b50), u16(45), u16(flags), u16(0), u32(0), u32(crc32(data)), u32(max), u32(max), u16(name.length), u16(20),
    name, u16(1), u16(16), u64(flags ? 0 : size), u64(flags ? 0 : data.length), data]);
  const entry = Buffer.concat([u32(0x02014b50), u16(45), u16(45), u16(flags), u16(0), u32(0), u32(crc32(data)), u32(max), u32(max), u16(name.length), u16(28),
    u16(0), u16(0), u16(0), u32(0), u32(max), name, u16(1), u16(24), u64(size), u64(data.length), u64(0)]);
  const record = Buffer.concat([u32(0x06064b50), u64(44), u16(45), u16(45), u32(0), u32(0), u64(records), u64(records), u64(entry.length), u64(local.length)]);
  return Buffer.concat([local, entry, record, u32(0x07064b50), u32(0), u64(local.length + entry.length), u32(1),
    u32(0x06054b50), u16(0), u16(0), u16(0xffff), u16(0xffff), u32(max), u32(max), u16(0)]);
}

const limits = { maxEntries: 16, maxOutputLength: 1_000_000 };

describe('crc32', () => {
  it('matches the standard check values', () => {
    expect(crc32(new Uint8Array())).toBe(0);
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926);
    expect(crc32(Buffer.from('The quick brown fox jumps over the lazy dog'))).toBe(0x414fa339);
  });
});

describe('readZipEntry', () => {
  const text = Buffer.from('<w:document>hello</w:document>'.repeat(20));
  const archive = makeZip([
    { name: '[Content_Types].xml', data: Buffer.from('<Types/>'), method: 0 },
    { name: 'word/document.xml', data: text },
  ], 'archive comment');

  it('starts with the local file signature', () => {
    expect(archive.subarray(0, 4).equals(zipLocalSignature)).toBe(true);
  });

  it('reads stored and deflated entries and finds them by exact name', () => {
    expect(Buffer.from(readZipEntry(archive, 'word/document.xml', limits)).equals(text)).toBe(true);
    expect(Buffer.from(readZipEntry(archive, '[Content_Types].xml', limits)).toString()).toBe('<Types/>');
    expect(hasZipEntry(archive, 'word/document.xml', 16)).toBe(true);
    expect(hasZipEntry(archive, 'word/Document.xml', 16)).toBe(false);
    expect(hasZipEntry(archive, 'word', 16)).toBe(false);
  });

  it('reads an entry from a view into a larger buffer', () => {
    const padded = Buffer.concat([Buffer.alloc(7, 1), archive, Buffer.alloc(5, 2)]);
    const view = new Uint8Array(padded.buffer, padded.byteOffset + 7, archive.length);
    expect(Buffer.from(readZipEntry(view, '[Content_Types].xml', limits)).toString()).toBe('<Types/>');
  });

  it('reads an empty entry', () => {
    const empty = makeZip([{ name: 'empty.txt', data: Buffer.alloc(0) }]);
    expect(readZipEntry(empty, 'empty.txt', limits).length).toBe(0);
  });

  it('refuses a missing entry, too many entries and output over the limit', () => {
    expect(() => readZipEntry(archive, 'missing.xml', limits)).toThrow('Invalid or unsupported ZIP archive.');
    expect(() => hasZipEntry(archive, 'word/document.xml', 1)).toThrow();
    expect(() => readZipEntry(archive, 'word/document.xml', { maxEntries: 16, maxOutputLength: text.length - 1 })).toThrow();
    expect(readZipEntry(archive, 'word/document.xml', { maxEntries: 16, maxOutputLength: text.length }).length).toBe(text.length);
  });

  it('refuses input that is not a ZIP archive', () => {
    expect(() => readZipEntry(Buffer.alloc(0), 'a', limits)).toThrow();
    expect(() => readZipEntry(Buffer.alloc(21), 'a', limits)).toThrow();
    expect(() => readZipEntry(Buffer.from('plain text, not an archive at all'), 'a', limits)).toThrow();
  });

  it('refuses a truncated archive and trailing bytes after the end record', () => {
    expect(() => readZipEntry(archive.subarray(0, archive.length - 1), 'word/document.xml', limits)).toThrow();
    expect(() => readZipEntry(archive.subarray(1), 'word/document.xml', limits)).toThrow();
    expect(() => readZipEntry(Buffer.concat([archive, Buffer.from([0])]), 'word/document.xml', limits)).toThrow();
  });

  it('refuses duplicate names, which tools read differently', () => {
    const twice = makeZip([{ name: 'a.txt', data: Buffer.from('one') }, { name: 'a.txt', data: Buffer.from('two') }]);
    expect(() => readZipEntry(twice, 'a.txt', limits)).toThrow();
  });

  it('refuses encrypted entries and unsupported compression', () => {
    const encrypted = makeZip([{ name: 'a.txt', data: Buffer.from('secret'), method: 0, flags: 1 }]);
    expect(() => readZipEntry(encrypted, 'a.txt', limits)).toThrow();
    const other = makeZip([{ name: 'a.txt', data: Buffer.from('data'), method: 0 }]);
    // Change the method in both headers to 12 (bzip2).
    other.writeUInt16LE(12, 8);
    other.writeUInt16LE(12, other.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 10);
    expect(() => readZipEntry(other, 'a.txt', limits)).toThrow();
  });

  it('refuses an entry whose data fails its checksum', () => {
    const stored = makeZip([{ name: 'a.txt', data: Buffer.from('hello world'), method: 0 }]);
    const body = stored.indexOf(Buffer.from('hello world'));
    stored[body] = 'H'.charCodeAt(0);
    expect(() => readZipEntry(stored, 'a.txt', limits)).toThrow();
  });

  it('refuses a local header that disagrees with the directory', () => {
    const stored = makeZip([{ name: 'a.txt', data: Buffer.from('hello'), method: 0 }]);
    stored.writeUInt16LE(8, 8);
    expect(() => readZipEntry(stored, 'a.txt', limits)).toThrow();
  });

  it('reads a small archive with ZIP64 fields and refuses ones that disagree', () => {
    const data = Buffer.from('hello');
    for (const flags of [0, 8]) expect(Buffer.from(readZipEntry(makeZip64(data, { flags }), 'a.txt', limits)).toString()).toBe('hello');
    expect(() => readZipEntry(makeZip64(data, { size: 6 }), 'a.txt', limits)).toThrow('Invalid');
    expect(() => hasZipEntry(makeZip64(data, { records: 2n }), 'a.txt', 16)).toThrow('Invalid');
    expect(() => hasZipEntry(makeZip64(data, { records: 2n ** 63n }), 'a.txt', 16)).toThrow('Invalid');
    const moved = makeZip64(data);
    moved.writeBigUInt64LE(1n, moved.length - 22 - 12);
    expect(() => hasZipEntry(moved, 'a.txt', 16)).toThrow('Invalid');
    expect(() => readZipEntry(makeZip64(data, { size: 5_000_000_000 }), 'a.txt', limits)).toThrow(ZipEntryTooLarge);
  });

  it('refuses a multi-disk archive', () => {
    const split = makeZip([{ name: 'a.txt', data: Buffer.from('hello') }]);
    split.writeUInt16LE(1, split.length - 22 + 4);
    expect(() => hasZipEntry(split, 'a.txt', 16)).toThrow();
  });
});
