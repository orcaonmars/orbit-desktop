import { Buffer } from 'node:buffer';
import { mkdtemp, mkdir, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, expect, it } from 'vitest';
import { AttachmentStore, attachmentImageUrl, cleanTemporaryUploads, decodeText, displayName,
  inputKind, limitText, uploadImageDimensions, validateSize } from '../src/main/attachments';
import type { Attachment, Message } from '../src/shared';
import { attachmentContent } from '../src/main/attachment-turns';

const folders: string[] = [];
async function fixture() {
  const folder = await mkdtemp(join(tmpdir(), 'orbit-fixture-'));
  folders.push(folder);
  return folder;
}
afterEach(async () => {
  for (const folder of folders.splice(0)) await rm(folder, { force: true, recursive: true });
});

function pdfPage(content: string) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + content.length + ' >>\nstream\n' + content + 'endstream',
  ];
  let result = '%PDF-1.4\n';
  const offsets = [0];
  for (const [index, value] of objects.entries()) {
    offsets.push(result.length);
    result += (index + 1) + ' 0 obj\n' + value + '\nendobj\n';
  }
  const xref = result.length;
  result += 'xref\n0 6\n0000000000 65535 f \n';
  result += offsets.slice(1).map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('');
  return Buffer.from(result + 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
}

it('recognizes only supported magic bytes and text names', () => {
  expect(inputKind('page.bin', Buffer.from('%PDF-1.4'), false)).toBe('pdf');
  expect(inputKind('picture.bad', Buffer.from([0xff, 0xd8, 0xff]), true)).toBe('image');
  expect(inputKind('picture.bad', Buffer.from([0x89, 0x50, 0x4e, 0x47]), true)).toBe('image');
  expect(inputKind('Pasted text', Buffer.from('test'), false)).toBe('text');
  expect(() => inputKind('picture.png', Buffer.from('test'), true)).toThrow("can't read picture.png");
  expect(() => inputKind('page.pdf', Buffer.from('test'), false)).toThrow("can't read page.pdf");
  expect(() => inputKind('Word.docx', Buffer.from([0x50, 0x4b, 3, 4]), false)).toThrow("can't read Word.docx");
  const png = Buffer.alloc(24);
  png.set([0x89, 0x50, 0x4e, 0x47]);
  png.write('IHDR', 12);
  png.writeUInt32BE(2048, 16);
  png.writeUInt32BE(1920, 20);
  expect(uploadImageDimensions(png)).toEqual({ width: 2048, height: 1920 });
});

it.each([['image', 20], ['pdf', 32], ['docx', 20], ['text', 2]] as const)('enforces the %s size limit', (kind, limit) => {
  expect(() => validateSize('fixture', kind, limit * 1024 * 1024)).not.toThrow();
  expect(() => validateSize('fixture', kind, limit * 1024 * 1024 + 1)).toThrow('is too big');
});

it('cleans names, decodes BOMs, rejects invalid UTF-8, and marks truncated text', () => {
  expect(displayName('C:\\fixture\\path/name\u0001.txt')).toBe('name.txt');
  expect(displayName('a'.repeat(130) + '.pdf')).toHaveLength(120);
  expect(decodeText(Buffer.from([0xef, 0xbb, 0xbf, 65]))).toBe('A');
  expect(decodeText(Buffer.from([0xff, 0xfe, 65, 0]))).toBe('A');
  expect(decodeText(Buffer.from([0xfe, 0xff, 0, 65]))).toBe('A');
  expect(() => decodeText(Buffer.from([0xc0, 0xaf]))).toThrow();
  expect(limitText('text', 3)).toEqual({ text: 'tex', truncated: true });
});

it('accepts only the precise private image URL and refuses encoded or Windows traversal', () => {
  const id = '0'.repeat(31) + 'a';
  const base = 'orbit-file://attachments/';
  expect(attachmentImageUrl(base + id + '.thumb.jpg')).toEqual({ id, thumbnail: true, extension: 'jpg' });
  for (const name of ['../' + id + '.jpg', '..\\' + id + '.png', '%2e%2e/' + id + '.png',
    id + '.txt', id.toUpperCase() + '.jpg', id + '.jpg?test', id + '../../../secret.jpg']) {
    expect(attachmentImageUrl(base + name)).toBeUndefined();
  }
});

it('limits the draft, deletes removed and sent files, and extracts an original one-page PDF', async () => {
  const folder = await fixture();
  const store = new AttachmentStore(folder, () => { throw new Error('Unexpected image'); });
  const pdf = await store.add('fixture.pdf', pdfPage('BT /F1 12 Tf 20 30 Td (PDF fixture text) Tj ET\n'), false);
  expect(pdf).toMatchObject({ kind: 'pdf', pages: 1, truncated: false });
  expect(await store.text(pdf.id)).toBe('PDF fixture text');
  await expect(store.add('scan.pdf', pdfPage(''), false)).rejects.toThrow('may be a scan');
  const notes = await store.add('notes.txt', Buffer.from('a'.repeat(100_001)), false);
  expect(notes).toMatchObject({ chars: 100_000, truncated: true });
  await Promise.all(Array.from({ length: 8 }, (_, index) => store.add('file' + index + '.txt', Buffer.from('A'), false)));
  await expect(store.add('extra.txt', Buffer.from('A'), false)).rejects.toThrow('up to 10 files');
  store.commit([pdf]);
  await store.remove(pdf.id, true);
  expect(await store.text(pdf.id)).toBe('PDF fixture text');
  await store.removeChat([pdf]);
  await expect(store.text(pdf.id)).rejects.toThrow();
  await store.remove(notes.id, true);
  await store.close();
  expect(await readdir(join(folder, 'attachments'))).toEqual([]);
});

it('only cleans old temporary attachment directories under the selected root', async () => {
  const root = await fixture();
  for (const name of ['orbit-temp-old', 'orbit-temp-new', 'do-not-delete']) await mkdir(join(root, name));
  await writeFile(join(root, 'orbit-temp-a-file'), 'test');
  const now = Date.now();
  const old = new Date(now - 25 * 60 * 60 * 1000);
  for (const name of ['orbit-temp-old', 'do-not-delete', 'orbit-temp-a-file']) await utimes(join(root, name), old, old);
  await cleanTemporaryUploads(root, now);
  expect((await readdir(root)).sort()).toEqual(['do-not-delete', 'orbit-temp-a-file', 'orbit-temp-new']);
});

const upload = (id: string, kind: Attachment['kind'], name: string, mime = 'text/plain'): Attachment =>
  ({ id, kind, name, mime, size: 1 });
const user = (number: number, attachments?: Attachment[]): Message =>
  ({ id: String(number), role: 'user', text: 'question ' + number, attachments });

it('builds file blocks and image parts with the six-user-turn cutoff', async () => {
  const pdf = { ...upload('pdf', 'pdf', 'file "name".pdf'), pages: 2, chars: 8 };
  const image = upload('image', 'image', 'photo.jpg', 'image/jpeg');
  const older = upload('older', 'text', 'old.txt');
  const reader = { text: async () => 'Document', image: async () => ({ file: image, data: Buffer.from([1, 2]) }) };
  const result = await attachmentContent([user(0, [older]), user(1), user(2), user(3), user(4), user(5), user(6, [pdf, image])], reader);
  expect(result[0]).toBe('question 0\n\n[earlier file: old.txt]');
  expect(result[6]).toEqual([
    { type: 'text', text: '<file name="file &quot;name&quot;.pdf" pages="2">\nDocument\n</file>\n\nquestion 6' },
    { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AQI=' } },
  ]);
});

it('limits total extracted text across the applicable turns', async () => {
  const file = { ...upload('large', 'text', 'large.txt'), chars: 100_001 };
  await expect(attachmentContent([user(1, [file]), user(2, [file])])).rejects.toThrow('These files are too long for one message.');
});
