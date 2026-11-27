import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { historyNotice } from '../src/history-notice';
import { decodeHistory, defaultData } from '../src/main/history-codec';
import { Storage } from '../src/main/storage';

vi.mock('electron', () => ({ safeStorage: undefined }));

const cache = resolve('.cache');
const profiles: string[] = [];
const oldName = 'orbit-v1.json';
const oldFile = new URL('./fixtures/history/damaged.json', import.meta.url);

async function profile() {
  await mkdir(cache, { recursive: true });
  const directory = await mkdtemp(join(cache, 'h1-test-'));
  profiles.push(directory);
  return directory;
}
afterEach(async () => {
  for (const directory of profiles.splice(0)) {
    if (dirname(directory) === cache) await rm(directory, { recursive: true, force: true });
  }
});
const chat = { id: 'good', title: 'Good chat', mode: 'chat', updated: 1, messages: [{ id: 'a', role: 'user', text: 'Hi' }] };

it.each(['{"threads": [', 'not json {', '[]', '42', 'null', '{"threads":{}}', '{"threads":null}'])(
  'opens fresh and explains unreadable history from %s', raw => {
    const result = decodeHistory(raw);
    expect(result).toEqual({ data: defaultData(), hadSavedData: false,
      problem: { unreadable: true, skippedChats: 0, settingsReset: false } });
    expect(historyNotice(result.problem)).toBe("Orbit couldn't read your saved history, so it started fresh. A copy of the old file is kept on this PC.");
  });

it.each([{ messages: null }, { messages: [{ role: 'user', text: 'No id' }] }, { steps: 'not a list' },
  { steps: [{ id: 's', name: 'run_command', status: 'blocked', params: { command: { unexpected: true } } }] },
  { temporary: 'yes' },
  { nodes: { a: { ...chat.messages[0], parentId: null } }, children: { '': ['a'] }, active: {} },
  { nodes: {}, children: { '': ['missing'] }, active: {} }, { messages: [{ id: 'a', role: 'user', text: 'Bad attachment', attachments: [null] }] }])(
  'leaves out only the malformed chat %#', bad => {
    const result = decodeHistory(JSON.stringify({ threads: [chat, { ...chat, id: 'bad', ...bad }] }));
    expect(result.data.threads.map(thread => thread.id)).toEqual(['good']);
    expect(result.hadSavedData).toBe(true);
    expect(result.problem).toEqual({ skippedChats: 1, settingsReset: false });
    expect(historyNotice(result.problem)).toBe("1 saved chat couldn't be read and was left out. A copy is kept on this PC.");
  });

it.each([{ projects: [{ id: 'p', name: 'Project', instructions: '', color: 'sun', files: {} }] },
  { prompts: [{ text: 'Identity missing' }] }, { personal: 'x' }, { personas: 'x' },
  { connections: [{ id: 'c', kind: { toString: null, valueOf: null } }] }, { quickAsk: [] }, { lastSeenVersion: { toString: null, valueOf: null } }])(
  'drops damaged settings with a notice %#', bad => {
    const result = decodeHistory(JSON.stringify(bad));
    expect(result.problem).toEqual({ skippedChats: 0, settingsReset: true });
    expect(result.hadSavedData).toBe(false);
    expect(historyNotice(result.problem)).toBe("Some saved settings couldn't be read and were reset. A copy is kept on this PC.");
  });

it('keeps newer fields and accepts a pre-chat profile and old identities', async () => {
  const directory = await profile();
  const newer = { theme: 'unknown', futureFeature: { values: [0, null, 'new'] },
    prompts: [{ title: 'Outline', text: 'Make an outline' }],
    personas: [{ name: 'Tutor', tagline: '', greeting: '', instructions: 'Teach', starters: [] }] };
  await writeFile(join(directory, oldName), JSON.stringify(newer));
  const storage = new Storage(directory);
  const started = await storage.loadProfile();
  expect(started).toMatchObject({ sessionOnly: false, hadSavedData: true,
    data: { ...newer, theme: 'system', threads: [] } });
  expect(started.problem).toBeUndefined();
  expect(started.keptCopy).toBeUndefined();
  await storage.write(started.data);
  expect(await storage.load()).toEqual(started.data);
  expect(await readdir(directory)).toEqual([oldName]);
});

it('keeps the bytes before allowing a clean atomic save, leaving prior copies alone', async () => {
  const directory = await profile();
  const path = join(directory, oldName);
  const original = await readFile(oldFile);
  await writeFile(path, original);
  const first = await new Storage(directory).loadProfile();
  expect(first.data.threads.map(thread => thread.title)).toEqual(['First recovered chat', 'Second recovered chat']);
  expect(await readFile(first.keptCopy!)).toEqual(original);
  const bytes = Buffer.from([255, 254, 65, 1]);
  await writeFile(path, bytes);
  const storage = new Storage(directory);
  const second = await storage.loadProfile();
  expect(second.keptCopy).not.toBe(first.keptCopy);
  expect(await readFile(second.keptCopy!)).toEqual(bytes);
  expect(await readFile(first.keptCopy!)).toEqual(original);
  await storage.write(second.data);
  expect((await new Storage(directory).loadProfile()).problem).toBeUndefined();
});

it('renames the original after a copy failure', async () => {
  const directory = await profile();
  const path = join(directory, oldName);
  const bytes = Buffer.from('not json {');
  await writeFile(path, bytes);
  const storage = new Storage(directory, {
    read: readFile, pause: async () => undefined,
    async writeExclusive(file, data) {
      if (data.length) throw Object.assign(new Error('Fixture copy failure'), { code: 'EIO' });
      await writeFile(file, data, { flag: 'wx' });
    },
    rename,
  });
  const result = await storage.loadProfile();
  expect(result.keptCopy).toBeTruthy();
  expect(await readFile(result.keptCopy!)).toEqual(bytes);
  expect(await readdir(directory)).not.toContain(oldName);
});

it('recovers after two transient locks without a notice or a backup', async () => {
  const directory = await profile();
  const source = Buffer.from(JSON.stringify({ threads: [chat] }));
  const read = vi.fn().mockRejectedValueOnce({ code: 'EBUSY' }).mockRejectedValueOnce({ code: 'EBUSY' }).mockResolvedValue(source);
  const writeExclusive = vi.fn();
  const pause = vi.fn().mockResolvedValue(undefined);
  const storage = new Storage(directory, { read, pause, writeExclusive, rename: vi.fn() });
  const result = await storage.loadProfile();
  expect(result).toMatchObject({ sessionOnly: false, hadSavedData: true });
  expect(result.problem).toBeUndefined();
  expect(pause.mock.calls).toEqual([[150], [150]]);
  expect(read).toHaveBeenCalledTimes(3);
  expect(writeExclusive).not.toHaveBeenCalled();
});

it('keeps a permanently locked history untouched for the entire run', async () => {
  const directory = await profile();
  const path = join(directory, oldName);
  const original = await readFile(oldFile);
  await writeFile(path, original);
  const read = vi.fn().mockRejectedValue({ code: 'EPERM' });
  const writeExclusive = vi.fn();
  const rename = vi.fn();
  const storage = new Storage(directory, { read, writeExclusive, rename, pause: async () => undefined });
  expect(await storage.loadProfile()).toMatchObject({ sessionOnly: true, hadSavedData: false, data: defaultData() });
  await Promise.all([storage.write(defaultData()), storage.write({ ...defaultData(), theme: 'light' })]);
  expect((await storage.loadProfile()).sessionOnly).toBe(true);
  expect(await readFile(path)).toEqual(original);
  expect(await readdir(directory)).toEqual([oldName]);
  expect(read).toHaveBeenCalledTimes(3);
  expect(writeExclusive).not.toHaveBeenCalled();
  expect(rename).not.toHaveBeenCalled();
});

it('uses the exact singular, plural, combined and session-only notices', () => {
  const notices = [
    [historyNotice({ skippedChats: 1, settingsReset: true }), "1 saved chat couldn't be read and was left out, and some settings were reset. A copy is kept on this PC."],
    [historyNotice({ skippedChats: 2, settingsReset: false }), "2 saved chats couldn't be read and were left out. A copy is kept on this PC."],
    [historyNotice({ skippedChats: 2, settingsReset: true }), "2 saved chats couldn't be read and were left out, and some settings were reset. A copy is kept on this PC."],
    [historyNotice(undefined, true), "Orbit couldn't open your saved history, so this session won't be saved. Close Orbit and open it again."],
  ];
  for (const [actual, expected] of notices) {
    expect(actual).toBe(expected);
    expect(actual).not.toMatch(/[!—–]|ChatGPT|Claude/);
  }
});
