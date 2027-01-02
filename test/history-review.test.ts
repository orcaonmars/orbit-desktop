import { expect, it, vi } from 'vitest';
import { link, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { defaultData, Storage } from '../src/main/storage';
import { groupChats } from '../src/ui/groups';
import { HistoryReview } from '../src/main/history-review';
import { historyImportBytes, readHistoryExport } from '../src/main/history-import';
import { readPickedHistory } from '../src/main/history-file';
import { crc32 } from '../src/main/zip';
import type { AppData } from '../src/shared';

vi.mock('electron', () => ({ safeStorage: {} }));

const source = Buffer.from(JSON.stringify([{ id: 'demo', title: 'Local notes', update_time: 10, mapping: {
  a: { parent: null, message: { author: { role: 'user' }, content: { content_type: 'text', parts: ['Private text'] } } },
} }]));
const pick = async (ids: string[]) => readHistoryExport(source, ids);
const existing = (): AppData => ({ ...defaultData(), threads: [
  { id: 'current', title: 'Current', mode: 'chat', updated: 1, messages: [] },
] });
async function directory(test: (path: string) => Promise<void>) {
  // Windows runners can abbreviate the temporary folder. Use the picker’s canonical form.
  const root = await mkdtemp(join(await realpath(tmpdir()), 'orbit-history-'));
  try { await test(root); } finally { await rm(root, { recursive: true, force: true }); }
}

it('does not invent an epoch date when a conversation has no recorded time', async () => {
  const { chats } = await pick([]);
  expect(groupChats([{ ...chats[0], updated: 0 }], new Date())[0].label).toBe('Undated');
});

it('reads just a regular selected file, refuses links, non-files, oversized or unrelated files and hides paths', () => directory(async root => {
  const folder = join(root, 'export');
  await mkdir(folder);
  const file = join(folder, 'conversations-01.json');
  await writeFile(file, source);
  expect((await readPickedHistory(file, [])).chats).toHaveLength(1);
  await symlink(folder, join(root, 'alias'), 'junction');
  await expect(readPickedHistory(join(root, 'alias', 'conversations-01.json'), [])).rejects.toThrow('Pagoda couldn’t read');
  for (const name of ['profile.json', 'conversations.zip', 'conversations.json']) {
    await expect(readPickedHistory(join(root, name), [])).rejects.toThrow(/^Choose the zip|^Pagoda couldn’t read that file/);
  }
  await expect(readPickedHistory('conversations.json', [])).rejects.toThrow('Choose the zip');
  await truncate(file, historyImportBytes + 1);
  await expect(readPickedHistory(file, [])).rejects.toThrow('128 MB');
  await writeFile(file, source);
  await link(file, join(root, 'conversations.json'));
  await expect(readPickedHistory(file, [])).rejects.toThrow('Pagoda couldn’t read');
}));

/** Stored entries only, which is all a reader needs to be tested against. */
function zip(files: Record<string, string>) {
  const parts: Buffer[] = [], directory: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text), label = Buffer.from(name);
    const local = Buffer.alloc(30), entry = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt32LE(crc32(data), 14); local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22); local.writeUInt16LE(label.length, 26);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt32LE(crc32(data), 16); entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(data.length, 24); entry.writeUInt16LE(label.length, 28); entry.writeUInt32LE(offset, 42);
    parts.push(local, label, data); directory.push(entry, label);
    offset += 30 + label.length + data.length;
  }
  const end = Buffer.alloc(22), size = directory.reduce((sum, part) => sum + part.length, 0);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(size, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...directory, end]);
}

it('reads the downloaded zip and its numbered parts, and nothing else inside it', () => directory(async root => {
  const other = source.toString().replace('"demo"', '"second"');
  const file = join(root, 'data-2026-12-31.zip');
  await writeFile(file, zip({ 'users.json': 'not json', 'conversations.json': source.toString() }));
  expect((await readPickedHistory(file, [])).chats.map(chat => chat.title)).toEqual(['Local notes']);
  await writeFile(file, zip({ 'conversations-000.json': source.toString(), 'conversations-001.json': `[${other.slice(1, -1)},${source.toString().slice(1, -1)}]` }));
  expect(await readPickedHistory(file, [])).toMatchObject({ chats: [{}, {}], duplicates: 1 });
  for (const broken of [zip({ 'users.json': '[]' }), zip({ 'folder/conversations.json': '[]' }), Buffer.from('PK')]) {
    await writeFile(file, broken);
    await expect(readPickedHistory(file, [])).rejects.toThrow('can’t read chats from this file');
  }
  const large = zip({ 'conversations.json': source.toString() });
  large.writeUInt32LE(128_000_001, large.indexOf(Buffer.from([0x50, 0x4b, 1, 2])) + 24);
  await writeFile(file, large);
  await expect(readPickedHistory(file, [])).rejects.toThrow('over 128 MB');
  await truncate(file, 256_000_001);
  await expect(readPickedHistory(file, [])).rejects.toThrow('256 MB');
}));

it('returns counts only; a delayed read, canceled or replaced preview or replay can never save', async () => {
  const owner = new HistoryReview(), data = existing(), write = vi.fn();
  const preview = await owner.choose('one', data, pick);
  expect(preview).toMatchObject({ count: 1, messages: 1, duplicates: 0, skipped: 0, latest: 10000 });
  expect(JSON.stringify(preview)).not.toMatch(/Private text|Local notes|import-/);
  const delayed = owner.choose('two', data, async (ids, signal) => {
    await Promise.resolve();
    expect(signal.aborted).toBe(true);
    return pick(ids);
  });
  owner.cancel('two');
  expect(await delayed).toBeUndefined();
  const next = await owner.choose('three', data, pick);
  await expect(owner.confirm(preview!.token!, data, write)).rejects.toThrow('out of date');
  owner.cancel('three');
  await expect(owner.confirm(next!.token!, data, write)).rejects.toThrow('out of date');
  expect(write).not.toHaveBeenCalled();
  expect(data).toEqual(existing());
});

it('expires unused reviews and invalidates a preview when history changed', async () => {
  const owner = new HistoryReview(), data = existing(), write = vi.fn(async () => {});
  vi.useFakeTimers();
  try {
    const expired = await owner.choose('one', data, pick);
    vi.advanceTimersByTime(300_001);
    await expect(owner.confirm(expired!.token!, data, write)).rejects.toThrow('out of date');
    // After sleep the wall clock can be past the deadline before a queued timer runs.
    const suspended = await owner.choose('asleep', data, pick);
    vi.setSystemTime(Date.now() + 300_000);
    await expect(owner.confirm(suspended!.token!, data, write)).rejects.toThrow('out of date');
    const stale = await owner.choose('two', data, pick);
    data.threads.splice(0);
    await expect(owner.confirm(stale!.token!, data, write)).rejects.toThrow('out of date');
    expect(write).not.toHaveBeenCalled();
    expect(data.threads).toEqual([]);
  } finally { vi.useRealTimers(); }
});

it('does not publish before a successful save; the next save keeps concurrent edits and adds no duplicates', () => directory(async path => {
  const owner = new HistoryReview(), data = existing(), storage = new Storage(path);
  await storage.write(data);
  const preview = await owner.choose('one', data, pick);
  const saving = owner.confirm(preview!.token!, data, next => storage.write(next));
  expect(data.threads).toHaveLength(1);
  data.threads[0].title = 'Changed';
  const after = owner.saving!.then(() => storage.write(data));
  await expect(owner.confirm(preview!.token!, data, vi.fn())).rejects.toThrow('out of date');
  await Promise.all([saving, after]);
  const reopened = await storage.load();
  expect(reopened.threads.map(chat => chat.title)).toEqual(['Changed', 'Local notes']);
  reopened.threads[1].title = 'Renamed';
  const again = await owner.choose('two', reopened, pick);
  expect(again).toMatchObject({ count: 0, duplicates: 1, token: undefined });
  expect(reopened.threads[1].title).toBe('Renamed');
}));

it('keeps the previous checkpoint and never leaks an unsuccessful batch into a later save', () => directory(async path => {
  const owner = new HistoryReview(), data = existing();
  const replace = vi.fn(rename);
  const storage = new Storage(path, { read: readFile, writeExclusive: vi.fn(), rename: replace, pause: vi.fn() });
  await storage.write(data);
  replace.mockRejectedValueOnce({ code: 'ENOSPC' });
  const preview = await owner.choose('one', data, pick);
  await expect(owner.confirm(preview!.token!, data, next => storage.write(next))).rejects.toMatchObject({ name: 'SaveError' });
  expect((await storage.load()).threads).toHaveLength(1);
  expect(data).toEqual(existing());
  data.threads[0].title = 'Later edit';
  await storage.write(data);
  expect((await storage.load()).threads.map(chat => chat.title)).toEqual(['Later edit']);
}));
