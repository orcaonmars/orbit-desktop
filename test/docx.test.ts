import { Buffer } from 'node:buffer';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { AttachmentStore, inputKind } from '../src/main/attachments';
import { docxText } from '../src/main/docx';
import { fixtureDocx, fixtureZip } from '../src/main/docx-fixture';
import { crc32 } from '../src/main/zip';

const entryName = 'word/document.xml';
const paragraph = (value: string) => '<w:p><w:r><w:t>' + value + '</w:t></w:r></w:p>';
const tableCell = (value: string) => '<w:tc>' + paragraph(value) + '</w:tc>';
const tableRow = (left: string, right: string) => '<w:tr>' + tableCell(left) + tableCell(right) + '</w:tr>';
const xml = paragraph('Hello, Word.');
const centralOffset = (bytes: Buffer) => bytes.readUInt32LE(bytes.length - 6);

it('reads Word paragraphs, tabs, line breaks, nonbreaking hyphens, and entities', () => {
  const xml = '<w:p><w:r><w:t xml:space="preserve"> &amp; &lt; &gt; &quot; &apos; &#65; &#x1F600;'
    + ' &#xD800; &#x110000; &bogus; &toString;</w:t><w:tab/><w:t>A</w:t><w:noBreakHyphen/><w:softHyphen/>'
    + '<w:t>B</w:t><w:br/><w:t>C</w:t><w:cr/><w:t>D</w:t></w:r></w:p>'
    + '<w:p/><w:p/><w:p><w:r><w:t>E\r\nF</w:t></w:r></w:p>';
  expect(docxText(fixtureDocx(xml))).toEqual({
    text: ' & < > " \' A 😀 � � &bogus; &toString;\tA-B\nC\nD\n\nE\nF', truncated: false,
  });
});

it('retains table cell and row separators and skips deleted text, field codes and comments', () => {
  const table = '<w:tbl>' + tableRow('A', 'B') + tableRow('C', 'D') + '</w:tbl>';
  const ignored = '<!-- <w:t>Comment</w:t> --><w:delText>Deleted</w:delText>'
    + '<w:instrText>SUM(ABOVE) <w:t>Field text</w:t></w:instrText>';
  expect(docxText(fixtureDocx(table + ignored + paragraph('Tail'))).text).toBe('A\n\tB\n\nC\n\tD\n\nTail');
});

it.each([{ stored: true }, {}, { descriptor: true }])('reads the document with ZIP options %o', options => {
  const bytes = fixtureZip({ [entryName]: xml }, options);
  expect(inputKind('untitled.bin', bytes, false)).toBe('docx');
  expect(docxText(bytes).text).toBe('Hello, Word.');
});
 
it('accepts a maximum-length ZIP comment and checks a standard CRC-32 vector', () => {
  const bytes = fixtureZip({ [entryName]: xml });
  bytes.writeUInt16LE(0xffff, bytes.length - 2);
  expect(docxText(Buffer.concat([bytes, Buffer.alloc(0xffff)])).text).toBe('Hello, Word.');
  expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926);
});

it('requires the exact document entry', () => {
  const bytes = fixtureZip({ 'word/Document.xml': xml });
  expect(() => inputKind('empty.docx', bytes, false)).toThrow("can't read empty.docx");
  expect(() => docxText(bytes)).toThrow('ZIP archive');
});

it.each([
  ['encryption', (bytes: Buffer, start: number) => bytes.writeUInt16LE(1, start + 8)],
  ['an unsupported method', (bytes: Buffer, start: number) => bytes.writeUInt16LE(9, start + 10)],
  ['ZIP64 footer count', (bytes: Buffer) => bytes.writeUInt16LE(0xffff, bytes.length - 12)],
  ['ZIP64 locator', (bytes: Buffer) => bytes.writeUInt32LE(0x07064b50, bytes.length - 42)],
  ['ZIP64 entry size', (bytes: Buffer, start: number) => bytes.writeUInt32LE(0xffffffff, start + 24)],
  ['a split archive', (bytes: Buffer) => bytes.writeUInt16LE(1, bytes.length - 18)],
  ['inconsistent output size', (bytes: Buffer, start: number) => bytes.writeUInt32LE(1, start + 24)],
  ['a declared 41 MiB document', (bytes: Buffer, start: number) => bytes.writeUInt32LE(41 * 1024 * 1024, start + 24)],
  ['a bad CRC', (bytes: Buffer, start: number) => bytes.writeUInt32LE(0, start + 16)],
  ['a local offset beyond the end', (bytes: Buffer, start: number) => bytes.writeUInt32LE(bytes.length, start + 42)],
  ['a data range overlapping the directory', (bytes: Buffer, start: number) => bytes.writeUInt32LE(bytes.length, start + 20)],
  ['a different local entry name', (bytes: Buffer) => { bytes[30] ^= 0x20; }],
  ['a central directory outside the file', (bytes: Buffer) => bytes.writeUInt32LE(bytes.length, bytes.length - 6)],
] as const)('rejects %s', (_reason, change) => {
  const bytes = fixtureZip({ [entryName]: xml });
  change(bytes, centralOffset(bytes));
  expect(() => docxText(bytes)).toThrow();
});

it('accepts 5,000 entries and rejects 5,001 entries', () => {
  const parts: Record<string, string> = { [entryName]: xml };
  for (let index = 0; index < 4999; index++) parts['fixture/' + index] = '';
  expect(docxText(fixtureZip(parts, { stored: true })).text).toBe('Hello, Word.');
  parts['fixture/4999'] = '';
  expect(() => docxText(fixtureZip(parts, { stored: true }))).toThrow('ZIP archive');
});

it('rejects a document type, malformed XML, and invalid UTF-8', () => {
  for (const input of ['<!doctype w:document>' + xml, '<w:t>unclosed', Buffer.from([0x80])]) {
    expect(() => docxText(fixtureZip({ [entryName]: input }))).toThrow();
  }
});

it('decodes BOM-marked UTF-8, UTF-16LE and UTF-16BE', () => {
  const word = paragraph('Snow, 雪, 😀');
  const le = Buffer.from(word, 'utf16le');
  const be = Buffer.from(le).swap16();
  for (const bytes of [
    Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(word)]),
    Buffer.concat([Buffer.from([0xff, 0xfe]), le]),
    Buffer.concat([Buffer.from([0xfe, 0xff]), be]),
  ]) {
    expect(docxText(fixtureZip({ [entryName]: bytes })).text).toBe('Snow, 雪, 😀');
  }
});

it('caps output at 150,000 characters without splitting a surrogate pair', () => {
  const plain = 'x'.repeat(150_000);
  expect(docxText(fixtureDocx(paragraph(plain + 'y')))).toEqual({ text: plain, truncated: true });
  expect(docxText(fixtureDocx(paragraph(plain.slice(1) + '😀')))).toEqual({ text: plain.slice(1), truncated: true });
});

it('stores and removes Word files through the message and project attachment flows', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orbit-docx-test-'));
  try {
    const store = new AttachmentStore(root, () => { throw new Error('Unexpected image'); });
    const bytes = fixtureDocx(xml);
    const file = await store.add('checklist.docx', bytes, false);
    expect(file).toMatchObject({ kind: 'docx', size: bytes.length, chars: 12, truncated: false,
      mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    expect(store.drafts([file.id])).toEqual([file]);
    const project = await store.add('project.docx', bytes, false, false, false);
    expect(() => store.drafts([project.id])).toThrow('Add the file again');
    await expect(store.text(file.id)).resolves.toBe('Hello, Word.');
    await expect(store.text(project.id)).resolves.toBe('Hello, Word.');
    const ole = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    await expect(store.add('locked.docx', ole, false)).rejects.toThrow(
      'locked.docx is password-protected. Save a copy without a password and try again.');
    await expect(store.add('blank.docx', fixtureDocx(paragraph('   ')), false)).rejects.toThrow(
      'blank.docx has no text Orbit can read.');
    await expect(store.add('broken.docx', fixtureDocx('<w:t>'), false)).rejects.toThrow("can't read broken.docx");
    await store.removeChat([file, project]);
    expect(await readdir(join(root, 'attachments'))).toEqual([]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
