import { Buffer } from 'node:buffer';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { AttachmentStore, displayName, uploadImageDimensions, validateSize } from '../src/main/attachments';
import type { Attachment } from '../src/shared';

const folders: string[] = [];
async function fixture() {
  const folder = await mkdtemp(join(tmpdir(), 'orbit-store-edge-'));
  folders.push(folder);
  return folder;
}
afterEach(async () => { for (const folder of folders.splice(0)) await rm(folder, { force: true, recursive: true }); });

const pngHeader = (width: number, height: number) => {
  const bytes = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
  bytes.write('IHDR', 12, 'ascii');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
};
const thumbnail = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);

it('checks sizes at the exact per-kind limits and refuses invalid byte counts', () => {
  const megabyte = 1024 * 1024;
  expect(() => validateSize('a.txt', 'text', 2 * megabyte)).not.toThrow();
  expect(() => validateSize('a.txt', 'text', 2 * megabyte + 1)).toThrow();
  expect(() => validateSize('a.pdf', 'pdf', 32 * megabyte)).not.toThrow();
  expect(() => validateSize('a.pdf', 'pdf', 32 * megabyte + 1)).toThrow();
  for (const bytes of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) expect(() => validateSize('a.txt', 'text', bytes)).toThrow();
});

it('keeps long names within 120 characters and preserves a short extension', () => {
  const long = displayName('x'.repeat(200) + '.pdf');
  expect(long).toHaveLength(120);
  expect(long.endsWith('.pdf')).toBe(true);
  expect(displayName('folder\\sub/' + '‮\u0007name.txt')).toBe('name.txt');
  expect(displayName(['not', 'a', 'string'])).toBe('File');
  expect(displayName('   ')).toBe('File');
});

it('keeps a long Unicode upload name well formed without losing its extension', async () => {
  const folder = await fixture();
  const store = new AttachmentStore(folder, () => { throw Error('No images'); });
  const prefix = '旅行' + 'a'.repeat(113);
  const item = await store.add(prefix + '🌙旅行笔记.txt', Buffer.from('demo'), false);
  expect(item.name).toBe(prefix + '.txt');
  expect(await store.text(item.id)).toBe('demo');
  expect(displayName('字'.repeat(119) + '🌙旅行笔记')).toBe('字'.repeat(119));
});

it('reads JPEG dimensions past padding and skips truncated or zero-length segments', () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xff, 0xc0, 0x00, 0x08, 0x08, 0x01, 0x40, 0x02, 0x80, 0x03]);
  expect(uploadImageDimensions(jpeg)).toEqual({ width: 640, height: 320 });
  expect(uploadImageDimensions(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01, 0x00]))).toBeUndefined();
  expect(uploadImageDimensions(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x40, 0x00, 0x00]))).toBeUndefined();
  expect(uploadImageDimensions(pngHeader(3, 4))).toEqual({ width: 3, height: 4 });
  expect(uploadImageDimensions(pngHeader(3, 4).subarray(0, 23))).toBeUndefined();
});

it('refuses images over 2048 pixels or without dimensions and leaves no files behind', async () => {
  const folder = await fixture();
  let size = { width: 2049, height: 10 };
  const store = new AttachmentStore(folder, () => ({ ...size, thumbnail }));
  await expect(store.add('wide.png', pngHeader(2049, 10), true)).rejects.toThrow();
  size = { width: 0, height: 10 };
  await expect(store.add('flat.png', pngHeader(0, 10), true)).rejects.toThrow();
  size = { width: 2048, height: 2048 };
  const image = await store.add('ok.png', pngHeader(2048, 2048), true);
  expect(image).toMatchObject({ kind: 'image', mime: 'image/png', width: 2048, height: 2048 });
  expect((await readdir(join(folder, 'attachments'))).sort()).toEqual([image.id + '.png', image.id + '.thumb.jpg'].sort());
  await expect(store.image(image.id, false, 'jpg')).rejects.toThrow('Image not found');
  expect((await store.image(image.id, true, 'jpg')).data).toEqual(Buffer.from(thumbnail));
  await expect(store.text(image.id)).rejects.toThrow();
  await store.close();
  expect(await readdir(join(folder, 'attachments'))).toEqual([]);
});

it('refuses non-byte input and unsupported image bytes', async () => {
  const store = new AttachmentStore(await fixture(), () => { throw new Error('unexpected'); });
  await expect(store.add('a.txt', 'text', false)).rejects.toThrow();
  await expect(store.add('a.txt', [1, 2, 3], false)).rejects.toThrow();
  await expect(store.add('fake.png', Buffer.from('GIF89a'), true)).rejects.toThrow();
  await expect(store.add('notes.exe', Buffer.from('MZ'), false)).rejects.toThrow();
});

it('validates draft lists for size, duplicates, unknown ids and temporary scope', async () => {
  const folder = await fixture();
  const store = new AttachmentStore(folder, () => { throw new Error('unexpected'); }, join(folder, 'temp'));
  const kept = await store.add('kept.txt', Buffer.from('kept'), false);
  const scratch = await store.add('scratch.txt', Buffer.from('scratch'), false, true);
  expect(store.drafts(undefined)).toEqual([]);
  expect(store.drafts([kept.id])).toEqual([kept]);
  expect(store.drafts([scratch.id], true)).toEqual([scratch]);
  expect(() => store.drafts([scratch.id])).toThrow('Add the file again');
  expect(() => store.drafts([kept.id, kept.id])).toThrow('up to 10 files');
  expect(() => store.drafts('not-an-array')).toThrow('up to 10 files');
  expect(() => store.drafts(Array.from({ length: 11 }, (_, index) => String(index)))).toThrow('up to 10 files');
  expect(() => store.drafts([42])).toThrow('Add the file again');
  store.commit([kept]);
  expect(() => store.drafts([kept.id])).toThrow('Add the file again');
  expect(await store.text(scratch.id)).toBe('scratch');
  await store.closeTemporary();
  await expect(store.text(scratch.id)).rejects.toThrow();
  expect(await readdir(join(folder, 'temp'))).toEqual([]);
  expect(await store.text(kept.id)).toBe('kept');
});

it('registers only well-formed ids and does not count committed files toward the draft limit', async () => {
  const folder = await fixture();
  const store = new AttachmentStore(folder, () => { throw new Error('unexpected'); });
  const sample = (id: string): Attachment => ({ id, name: 'old.txt', kind: 'text', size: 1, mime: 'text/plain' });
  store.register([sample('a'.repeat(32)), sample('../escape'), sample('A'.repeat(32))]);
  await expect(store.text('a'.repeat(32))).rejects.toThrow();
  await expect(store.text('../escape')).rejects.toThrow('could not read the attachment');
  const added = await Promise.all(Array.from({ length: 10 }, (_, index) => store.add('f' + index + '.txt', Buffer.from('x'), false)));
  await expect(store.add('eleven.txt', Buffer.from('x'), false)).rejects.toThrow('up to 10 files');
  await expect(store.add('history.txt', Buffer.from('x'), false, false, false)).resolves.toMatchObject({ kind: 'text' });
  store.commit(added);
  await expect(store.add('next.txt', Buffer.from('x'), false)).resolves.toMatchObject({ name: 'next.txt' });
});

it('stages a photo roll locally but resolves no more than ten approved ids for a message', async () => {
  const store = new AttachmentStore(await fixture(), () => ({ width: 1, height: 1, thumbnail }));
  const rows: Attachment[] = [];
  for (let i = 0; i < 214; i += 10) {
    rows.push(...await Promise.all(Array.from({ length: Math.min(214 - i, 10) }, () =>
      store.add('receipt.png', pngHeader(1, 1), true))));
  }
  const ids = rows.map(row => row.id);
  expect(new Set(ids).size).toBe(214);
  expect(() => store.drafts(ids)).toThrow(/up to 10 files/);
  expect(store.drafts(ids.slice(36, 46))).toEqual(rows.slice(36, 46));
  await store.remove(ids[36], true);
  expect(() => store.drafts([ids[36]])).toThrow(/Add the file again/);
  expect(store.drafts([ids[37]])).toEqual([rows[37]]);
  await store.close();
});

it('reserves count and photo bytes before concurrent draft writes and releases failed reservations', async () => {
  let attempts = 0;
  const store = new AttachmentStore(await fixture(), () => { attempts++; throw new Error('invalid'); });
  const large = Buffer.alloc(20 * 1024 * 1024);
  pngHeader(1, 1).copy(large);
  for (const [bytes, limit, warning] of [[large, 10, /too large to prepare/], [pngHeader(1, 1), 500, /500 photos/]] as const) {
    const batch = Array.from({ length: limit + 1 }, () => store.add('receipt.png', bytes, true));
    const results = await Promise.allSettled(batch);
    const overflow = results.at(-1)!;
    expect(overflow.status === 'rejected' && overflow.reason.message).toMatch(warning);
  }
  expect(attempts).toBe(510);
  await store.close();
});
