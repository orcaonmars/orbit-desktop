import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppData, Thread } from '../src/shared';

const fake = vi.hoisted(() => ({ available: true, reEncrypt: false, encrypted: 0 }));
vi.mock('electron', () => ({
  safeStorage: {
    isAsyncEncryptionAvailable: async () => fake.available,
    encryptStringAsync: async (value: string) => { fake.encrypted++; return Buffer.from('sealed:' + value, 'utf8'); },
    decryptStringAsync: async (value: Buffer) => {
      const text = value.toString('utf8');
      if (!text.startsWith('sealed:')) throw new Error('not sealed');
      return { result: text.slice(7), shouldReEncrypt: fake.reEncrypt };
    },
  },
}));

const { defaultData, maskKey, Storage } = await import('../src/main/storage');

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'orbit-storage-edge-'));
  Object.assign(fake, { available: true, reEncrypt: false, encrypted: 0 });
});
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

const thread = (id: string, extra: Partial<Thread> = {}): Thread =>
  ({ id, title: 'Chat ' + id, mode: 'chat', updated: 1, messages: [{ id: id + '-m', role: 'user', text: 'Hello \u{1F30D}' }], ...extra });
const fakeSecret = () => ['value', 'for', 'tests', '1234'].join('-');

describe('maskKey', () => {
  it('shows the last four characters only for keys of eight or more', () => {
    expect(maskKey('abcdefgh')).toBe('••••efgh');
    expect(maskKey('abcdefg')).toBe('••••');
    expect(maskKey('')).toBe('••••');
  });
});

describe('Storage history', () => {
  it('starts fresh when there is no history file', async () => {
    const result = await new Storage(dir, undefined, 'win32').loadProfile();
    expect(result).toEqual({ data: defaultData(), hadSavedData: false, sessionOnly: false });
  });

  it('round-trips chats and leaves temporary chats out of the file', async () => {
    const storage = new Storage(dir, undefined, 'win32');
    const data: AppData = { ...defaultData(), threads: [thread('keep'), thread('temp', { temporary: true })] };
    await storage.write(data);
    const saved = JSON.parse(await readFile(join(dir, 'orbit-v1.json'), 'utf8')) as AppData;
    expect(saved.threads.map(item => item.id)).toEqual(['keep']);
    const loaded = await new Storage(dir, undefined, 'win32').loadProfile();
    expect(loaded.problem).toBeUndefined();
    expect(loaded.data.threads[0].messages[0].text).toBe('Hello \u{1F30D}');
    expect(loaded.hadSavedData).toBe(true);
  });

  it('applies queued writes in order, keeps the last one and leaves no temporary files', async () => {
    const storage = new Storage(dir, undefined, 'win32');
    await Promise.all(['a', 'b', 'c'].map(id => storage.write({ ...defaultData(), threads: [thread(id)] })));
    expect((await storage.load()).threads.map(item => item.id)).toEqual(['c']);
    expect(await readdir(dir)).toEqual(['orbit-v1.json']);
  });

  it('keeps a copy of a file that is not valid UTF-8 and starts fresh', async () => {
    const bytes = Buffer.from([0x7b, 0xff, 0xfe, 0x7d]);
    await writeFile(join(dir, 'orbit-v1.json'), bytes);
    const result = await new Storage(dir, undefined, 'win32').loadProfile();
    expect(result.problem).toMatchObject({ unreadable: true });
    expect(result.sessionOnly).toBe(false);
    expect(result.keptCopy).toMatch(/orbit-v1\.unreadable-\d+\.json$/);
    expect((await readFile(result.keptCopy!)).equals(bytes)).toBe(true);
  });

  it('keeps a copy when some chats were left out, and keeps the good ones', async () => {
    await writeFile(join(dir, 'orbit-v1.json'), JSON.stringify({ threads: [thread('good'), { id: 'bad' }] }));
    const result = await new Storage(dir, undefined, 'win32').loadProfile();
    expect(result.data.threads.map(item => item.id)).toEqual(['good']);
    expect(result.problem).toEqual({ skippedChats: 1, settingsReset: false });
    expect(result.keptCopy).toBeDefined();
  });

  it('stays in memory for the session when the copy cannot be kept, and then never writes', async () => {
    const files = {
      read: async () => Buffer.from('not json'),
      writeExclusive: async () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); },
      rename: async () => undefined,
      pause: async () => undefined,
    };
    const storage = new Storage(dir, files);
    const result = await storage.loadProfile();
    expect(result.sessionOnly).toBe(true);
    expect(storage.sessionOnly).toBe(true);
    await storage.write({ ...defaultData(), threads: [thread('x')] });
    expect(await readdir(dir)).toEqual([]);
    expect((await storage.loadProfile()).data).toEqual(defaultData());
  });
});

describe('Storage credentials', () => {
  it('round-trips a credential and forgets it', async () => {
    const storage = new Storage(dir, undefined, 'win32');
    const secret = fakeSecret();
    await storage.storeKey('conn-1', secret);
    const raw = await readFile(join(dir, 'credential-conn-1.bin'), 'utf8');
    expect(raw.startsWith('sealed:orbit-credential-v1:')).toBe(true);
    expect(await storage.key('conn-1')).toBe(secret);
    await storage.forgetKey('conn-1');
    await expect(storage.key('conn-1')).rejects.toThrow('Orbit could not open this saved credential.');
    await expect(storage.key('conn-1')).rejects.toMatchObject({ cause: { code: 'ENOENT' } });
  });

  it('refuses unsafe ids before touching any file', async () => {
    const storage = new Storage(dir, undefined, 'win32');
    await expect(storage.storeKey('../escape', 'x')).rejects.toThrow(/could not open/);
    await expect(storage.key('a b')).rejects.toThrow(/could not open/);
    await expect(storage.forgetKey('x'.repeat(129))).rejects.toThrow(/could not open/);
    expect(await readdir(dir)).toEqual([]);
  });

  it('will not read a credential under a different binding or id', async () => {
    const storage = new Storage(dir, undefined, 'win32');
    await storage.storeKey('conn-1', fakeSecret(), 'provider:a');
    await expect(storage.key('conn-1', 'provider:b')).rejects.toThrow('Your system could not unlock this saved credential.');
    const moved = await readFile(join(dir, 'credential-conn-1.bin'));
    await writeFile(join(dir, 'credential-conn-2.bin'), moved);
    await expect(storage.key('conn-2', 'provider:a')).rejects.toThrow(/could not unlock/);
  });

  it('keeps the phone identity for its own binding', async () => {
    const storage = new Storage(dir, undefined, 'win32');
    await expect(storage.storeKey('Phone-Identity', 'x', 'provider:a')).rejects.toThrow('Choose a model credential.');
    await expect(storage.key('phone-identity', 'provider:a')).rejects.toThrow('Choose a model credential.');
  });

  it('binds a legacy record on its first read', async () => {
    const storage = new Storage(dir, undefined, 'win32');
    const secret = fakeSecret();
    await writeFile(join(dir, 'credential-old.bin'), 'sealed:' + secret);
    expect(await storage.key('old')).toBe(secret);
    expect(fake.encrypted).toBe(1);
    expect(await readFile(join(dir, 'credential-old.bin'), 'utf8')).toContain('orbit-credential-v1:');
  });

  it('seals again when the system asks for it', async () => {
    const storage = new Storage(dir, undefined, 'win32');
    await storage.storeKey('c', fakeSecret());
    fake.reEncrypt = true;
    await storage.key('c');
    expect(fake.encrypted).toBe(2);
  });

  it('refuses to store a credential when protection is unavailable', async () => {
    fake.available = false;
    await expect(new Storage(dir, undefined, 'win32').storeKey('c', 'x')).rejects.toThrow('Your system could not protect this credential.');
    expect(await readdir(dir)).toEqual([]);
  });

  it('reports a damaged credential file as locked', async () => {
    await writeFile(join(dir, 'credential-c.bin'), 'garbage');
    await expect(new Storage(dir, undefined, 'win32').key('c')).rejects.toThrow(/could not unlock/);
  });
});

describe('keys linked from Settings outside the window', () => {
  const connection = { id: 'c1', kind: 'openrouter' as const, name: 'OpenRouter', url: '', model: 'm', keyMask: '••••1234' };

  it('honors only explicit web access without creating or repairing profile files', async () => {
    const storage = new Storage(dir, undefined, 'win32');
    expect(await storage.savedBrowsing()).toBe(false);
    expect(await readdir(dir)).toEqual([]);
    await storage.write({ ...defaultData(), browsePages: true });
    expect(await storage.savedBrowsing()).toBe(true);
    // The command line follows the same never-run list as the window.
    await storage.write({ ...defaultData(), browsePages: true, neverRun: { patterns: ['npm publish'], off: [] } });
    expect(await storage.savedNeverRun()).toEqual({ patterns: ['npm publish'], off: [] });
    await writeFile(join(dir, 'orbit-v1.json'), '{not json');
    expect(await storage.savedBrowsing()).toBe(false);
    expect(await readdir(dir)).toEqual(['orbit-v1.json']);
  });

  it('reads saved connections without touching an unreadable profile', async () => {
    const storage = new Storage(dir, undefined, 'win32');
    expect(await storage.savedConnections()).toEqual([]);
    await writeFile(join(dir, 'orbit-v1.json'), '{not json');
    expect(await storage.savedConnections()).toEqual([]);
    expect(await readdir(dir)).toEqual(['orbit-v1.json']);
  });

  it('lists and opens a key saved in Settings the same way the window does', async () => {
    const { settingsKeys } = await import('../src/main/saved-keys');
    const { providerBinding } = await import('../src/main/provider');
    const storage = new Storage(dir, undefined, 'win32');
    await storage.write({ ...defaultData(), connections: [connection, { ...connection, id: 'c2', keyMask: undefined }] });
    await storage.storeKey('c1', fakeSecret(), providerBinding(connection));
    const connections = await storage.savedConnections();
    const keys = settingsKeys(() => connections, (id, binding) => storage.key(id, binding));
    expect(keys.list()).toEqual([{ connectionId: 'c1', provider: 'openrouter', name: 'OpenRouter', mask: '1234', url: '' }]);
    expect(await keys.read('c1')).toBe(fakeSecret());
    expect(await keys.read('c2')).toBeUndefined();
    expect(await keys.read('gone')).toBeUndefined();
  });
});

it('never writes or opens credentials on Linux, even if encryption looks available', async () => {
  const storage = new Storage(dir, undefined, 'linux');
  await expect(storage.storeKey('c', 'synthetic')).rejects.toThrow('Saving credentials on Linux is not supported');
  expect(fake.encrypted).toBe(0);
  expect(await readdir(dir)).toEqual([]);
  await writeFile(join(dir, 'credential-c.bin'), 'sealed:synthetic');
  await expect(storage.key('c')).rejects.toThrow('Opening saved credentials on Linux is not supported');
});
