import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { AttachmentStore } from '../src/main/attachments';

const fault = vi.hoisted(() => ({ next: false }));
vi.mock('node:fs/promises', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  const diskFull = () => Object.assign(new Error('Fixture disk full'), { code: 'ENOSPC' });
  return {
    ...fs,
    // Both path-based and handle-based writes can create a file before running out of room.
    async writeFile(...args: Parameters<typeof fs.writeFile>) {
      if (!fault.next) return fs.writeFile(...args);
      fault.next = false;
      await fs.writeFile(args[0], 'partial', args[2]);
      throw diskFull();
    },
    async open(...args: Parameters<typeof fs.open>) {
      const file = await fs.open(...args);
      if (!fault.next || args[1] !== 'wx') return file;
      fault.next = false;
      const write = file.writeFile.bind(file);
      file.writeFile = async () => { await write('partial'); throw diskFull(); };
      return file;
    },
  };
});

it('removes a partially written attachment and keeps the previously committed file', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orbit-partial-upload-'));
  const store = new AttachmentStore(root, () => { throw Error('No images in this test'); });
  const directory = join(root, 'attachments');
  try {
    const saved = await store.add('keep.txt', Buffer.from('keep me'), false);
    store.commit([saved]);
    const before = await readdir(directory);
    fault.next = true;
    await expect(store.add('next.txt', Buffer.from('new demo attachment'), false)).rejects.toThrow();
    expect(await readdir(directory)).toEqual(before);
    expect(await readFile(join(directory, before[0]), 'utf8')).toBe('keep me');
    const retry = await store.add('next.txt', Buffer.from('resumed'), false);
    expect(await store.text(retry.id)).toBe('resumed');
  } finally {
    fault.next = false;
    await rm(root, { recursive: true, force: true });
  }
});
