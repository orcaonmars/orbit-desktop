import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as en from '../src/ui/locales/en';
import catalog, { localizeIssue } from '../src/ui/locales/zh-CN';
import { interpolate } from '../src/ui/locale';
import { connectionTestMessage, friendlyError } from '../src/friendly-error';

/**
 * Behaves like Electron 45 on Linux: the backend name comes from the desktop, encryption always says it
 * is available, and without the key store it quietly uses the built-in v10 key.
 */
const fake = vi.hoisted(() => ({
  backend: 'gnome_libsecret' as string | (() => string), store: 'gnome' as string | undefined,
  available: true, fails: false, noise: false, reEncrypt: false, encrypted: 0, plainText: 0,
}));
vi.mock('electron', () => ({
  safeStorage: {
    getSelectedStorageBackend: () => typeof fake.backend === 'string' ? fake.backend : fake.backend(),
    setUsePlainTextEncryption: () => { fake.plainText++; },
    isAsyncEncryptionAvailable: async () => fake.available,
    encryptStringAsync: async (value: string) => {
      fake.encrypted++;
      if (fake.fails) throw new Error('Error while encrypting the text provided to safeStorage.encryptStringAsync.');
      const body = Buffer.from(value).toString('base64');
      return Buffer.from(fake.store ? 'v11' + fake.store + ':' + body : 'v10built-in:' + body);
    },
    decryptStringAsync: async (value: Buffer) => {
      const [name, body] = value.toString().split(':');
      if (name === 'v10built-in' || (fake.store && name === 'v11' + fake.store))
        return { result: Buffer.from(body, 'base64').toString(), shouldReEncrypt: fake.reEncrypt };
      if (fake.noise) return { result: '\u0003\ufffdnoise', shouldReEncrypt: false };
      throw new Error('Error while decrypting the ciphertext provided to safeStorage.decryptStringAsync.');
    },
  },
}));

const { Storage } = await import('../src/main/storage');
const { KeyStoreError, keyStoreMessages } = await import('../src/main/key-store');
const { loadIdentity, phoneKeyChanged } = await import('../src/main/bridge/store');
const { McpOAuth } = await import('../src/main/mcp/oauth');

const secret = 'synthetic-key-1234';
let dir: string;
let storage: InstanceType<typeof Storage>;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'orbit-key-store-'));
  storage = new Storage(dir, undefined, 'linux');
  Object.assign(fake, { backend: 'gnome_libsecret', store: 'gnome', available: true, fails: false, noise: false, reEncrypt: false, encrypted: 0, plainText: 0 });
});
afterEach(async () => {
  expect(fake.plainText).toBe(0);
  await rm(dir, { recursive: true, force: true });
});
const file = (id = 'c') => join(dir, 'credential-' + id + '.bin');

describe('keys on Linux', () => {
  it.each(['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6'])('saves a key and opens it again with %s', async backend => {
    Object.assign(fake, { backend, store: backend });
    await storage.storeKey('c', secret, 'provider:a');
    const saved = await readFile(file(), 'utf8');
    expect(saved.startsWith('v11')).toBe(true);
    expect(saved).not.toContain(secret);
    expect(await new Storage(dir, undefined, 'linux').key('c', 'provider:a')).toBe(secret);
    expect(await readdir(dir)).toEqual(['credential-c.bin']);
  });

  it.each([
    ['basic_text', 'basic_text', keyStoreMessages.none],
    ['unknown', 'unknown', keyStoreMessages.unknown],
    ['a name Pagoda does not know', 'new_store', keyStoreMessages.unknown],
    ['a failed check', () => { throw new Error('not ready'); }, keyStoreMessages.unknown],
  ])('refuses on %s before encrypting or opening anything', async (_name, backend, message) => {
    await storage.storeKey('c', secret);
    const before = await readFile(file());
    Object.assign(fake, { backend, encrypted: 0 });
    await expect(storage.storeKey('c', 'other')).rejects.toThrow(message);
    await expect(storage.storeKey('new', secret)).rejects.toThrow(message);
    await expect(storage.key('c')).rejects.toThrow(message);
    expect(fake.encrypted).toBe(0);
    expect(await readdir(dir)).toEqual(['credential-c.bin']);
    expect((await readFile(file())).equals(before)).toBe(true);
  });

  it.each([
    ['is locked, missing or was not unlocked, and Electron quietly uses its built-in key', { store: undefined }],
    ['says encryption is unavailable', { available: false }],
    ['fails to encrypt', { fails: true }],
  ])('writes nothing and keeps the saved file when the key store %s', async (_name, state) => {
    await storage.storeKey('c', secret);
    const before = await readFile(file());
    Object.assign(fake, state);
    await expect(storage.storeKey('c', 'other')).rejects.toThrow(keyStoreMessages.locked);
    await expect(storage.storeKey('new', secret)).rejects.toThrow(keyStoreMessages.locked);
    await expect(storage.key('c')).rejects.toThrow(keyStoreMessages.locked);
    expect(await readdir(dir)).toEqual(['credential-c.bin']);
    expect((await readFile(file())).equals(before)).toBe(true);
    // Unlocked again: the same file opens.
    Object.assign(fake, { store: 'gnome', available: true, fails: false });
    expect(await storage.key('c')).toBe(secret);
  });

  it.each([false, true])('keeps a key saved with another key store, also when the wrong key gives noise (%s)', async noise => {
    await storage.storeKey('c', secret);
    const before = await readFile(file());
    Object.assign(fake, { backend: 'kwallet6', store: 'kde', noise });
    await expect(storage.key('c')).rejects.toThrow(keyStoreMessages.changed);
    expect((await readFile(file())).equals(before)).toBe(true);
    // Switching back works, and so does entering the key again.
    Object.assign(fake, { backend: 'gnome_libsecret', store: 'gnome' });
    expect(await storage.key('c')).toBe(secret);
    Object.assign(fake, { backend: 'kwallet6', store: 'kde' });
    await storage.storeKey('c', 'entered-again');
    expect(await storage.key('c')).toBe('entered-again');
  });

  it('never opens or upgrades a file the built-in key encrypted, or an unbound record', async () => {
    const record = Buffer.from('orbit-credential-v1:' + JSON.stringify({ id: 'c', binding: 'identity', key: secret })).toString('base64');
    for (const contents of ['v10built-in:' + record, 'v11gnome:' + Buffer.from(secret).toString('base64'), secret, '']) {
      await writeFile(file(), contents);
      await expect(storage.key('c')).rejects.toThrow(keyStoreMessages.changed);
      expect(await readFile(file(), 'utf8')).toBe(contents);
    }
  });

  it('never writes while opening, even when Electron suggests encrypting again', async () => {
    await storage.storeKey('c', secret);
    const before = await readFile(file());
    fake.reEncrypt = true;
    expect(await storage.key('c')).toBe(secret);
    expect((await readFile(file())).equals(before)).toBe(true);
  });

  it('keeps the usual answers for a missing key and a wrong binding', async () => {
    await expect(storage.key('c')).rejects.toMatchObject({ message: 'Pagoda could not open this saved credential.', cause: { code: 'ENOENT' } });
    await storage.storeKey('c', secret, 'provider:a');
    await expect(storage.key('c', 'provider:b')).rejects.toThrow('Your system could not unlock this saved credential.');
  });
});

it.each(['win32', 'darwin'])('never asks for a Linux key store on %s', async platform => {
  const other = new Storage(dir, undefined, platform);
  Object.assign(fake, { backend: () => { throw new Error('Linux only'); }, store: undefined });
  await other.storeKey('c', secret);
  expect(await other.key('c')).toBe(secret);
  expect(fake.encrypted).toBe(1);
  // An unbound record is still bound on its first read, and encrypted again when asked.
  await writeFile(file('old'), 'v10built-in:' + Buffer.from(secret).toString('base64'));
  expect(await other.key('old')).toBe(secret);
  expect(fake.encrypted).toBe(2);
  fake.reEncrypt = true;
  await other.key('old');
  expect(fake.encrypted).toBe(3);
  fake.available = false;
  await expect(other.storeKey('c', secret)).rejects.toThrow('Your system could not protect this credential.');
  await writeFile(file(), 'garbage');
  await expect(other.key('c')).rejects.toThrow('Your system could not unlock this saved credential.');
});

describe('the phone key on Linux', () => {
  const load = (paired = false) => loadIdentity(() => storage.key('phone-identity'), value => storage.storeKey('phone-identity', value), paired);

  it('is saved and opened under the same rule', async () => {
    const pair = await load();
    expect((await load()).privateKey.equals(pair.privateKey)).toBe(true);
    await rm(file('phone-identity'));
    fake.backend = 'basic_text';
    await expect(load()).rejects.toThrow(keyStoreMessages.none);
    expect(await readdir(dir)).toEqual([]);
  });

  it.each([false, true])('is never replaced when it cannot be opened (paired: %s)', async paired => {
    const pair = await load();
    const before = await readFile(file('phone-identity'));
    fake.store = undefined;
    await expect(load(paired)).rejects.toThrow(keyStoreMessages.locked);
    fake.store = 'kde';
    await expect(load(paired)).rejects.toThrow(phoneKeyChanged);
    expect((await readFile(file('phone-identity'))).equals(before)).toBe(true);
    fake.store = 'gnome';
    expect((await load(paired)).privateKey.equals(pair.privateKey)).toBe(true);
  });
});

it('says why a server sign-in could not be saved', async () => {
  const replies: Record<string, unknown> = {
    '/.well-known/oauth-authorization-server': { authorization_endpoint: 'https://mcp.example/auth', token_endpoint: 'https://mcp.example/token',
      registration_endpoint: 'https://mcp.example/register', code_challenge_methods_supported: ['S256'] },
    '/register': { client_id: 'orbit' },
    '/token': { access_token: 'synthetic-token', token_type: 'Bearer' },
  };
  const auth = new McpOAuth({
    store: storage,
    fetch: (async (url: string | URL | Request) => {
      const body = replies[new URL(String(url)).pathname];
      return body ? Response.json(body) : new Response('', { status: 404 });
    }) as typeof fetch,
    openBrowser: async address => {
      const query = new URL(address).searchParams;
      void fetch(query.get('redirect_uri') + '?code=ok&state=' + query.get('state'));
    },
  });
  fake.store = undefined;
  await expect(auth.signIn({ name: 'Docs', type: 'http', url: 'https://mcp.example/mcp', headers: {} } as never)).rejects.toThrow(keyStoreMessages.locked);
  expect(await readdir(dir)).toEqual([]);
});

it('shows every message unchanged in English and translated in Chinese', () => {
  expect({ none: en.key_store_none, unknown: en.key_store_unknown, locked: en.key_store_locked, changed: en.key_store_changed }).toEqual(keyStoreMessages);
  expect(en.phone_key_store_changed).toBe(phoneKeyChanged);
  for (const text of [...Object.values(keyStoreMessages), phoneKeyChanged, en.phone_key_not_saved]) {
    expect(friendlyError(new KeyStoreError('locked')).message).toBe(keyStoreMessages.locked);
    expect(friendlyError(text)).toEqual({ message: text });
    expect(connectionTestMessage(text, 'OpenAI', 'model-a')).toBe(text);
    expect(localizeIssue(text, 'the model server', interpolate)).toBe(catalog[text as keyof typeof catalog]);
    expect(catalog[text as keyof typeof catalog]).toMatch(/[\u4e00-\u9fff]/);
  }
});
