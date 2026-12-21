import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { publicKeyFor } from '../src/main/bridge/noise';
import { defaultBridgeConfig, deviceId } from '../src/main/bridge/server';
import { loadBridgeConfig, loadIdentity, parseBridgeConfig, qrPath, saveBridgeConfig } from '../src/main/bridge/store';

const folderPath = (name: string) => join(tmpdir(), name);
const phone = (fill: number, extra: Record<string, unknown> = {}) => {
  const key = Buffer.alloc(32, fill);
  return { id: deviceId(key), key: key.toString('base64url'), ...extra };
};

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

describe('phone settings parsing edge cases', () => {
  it('falls back to defaults for JSON that is not an object', () => {
    expect(parseBridgeConfig('null')).toEqual(defaultBridgeConfig());
    expect(parseBridgeConfig('42')).toEqual(defaultBridgeConfig());
    expect(parseBridgeConfig('')).toEqual(defaultBridgeConfig());
  });

  it('accepts ports only in the unprivileged range', () => {
    const port = (value: unknown) => parseBridgeConfig(JSON.stringify({ port: value })).port;
    const fallback = defaultBridgeConfig().port;
    expect(port(1024)).toBe(1024);
    expect(port(65535)).toBe(65535);
    expect(port(1023)).toBe(fallback);
    expect(port(65536)).toBe(fallback);
    expect(port(2000.5)).toBe(fallback);
    expect(port('3000')).toBe(fallback);
  });

  it('only turns on switches that are exactly true', () => {
    expect(parseBridgeConfig(JSON.stringify({ enabled: 1, tailnet: 'true', fleetAccess: true })))
      .toMatchObject({ enabled: false, tailnet: false, fleetAccess: true });
  });

  it('caps folders and phones at twenty and trims long names', () => {
    const folders = Array.from({ length: 25 }, (_, i) => ({ id: 'f' + i, path: folderPath('f' + i), name: 'n'.repeat(100) }));
    const devices = Array.from({ length: 25 }, (_, i) => phone(i + 1, { name: 'p'.repeat(100), added: 5 }));
    const config = parseBridgeConfig(JSON.stringify({ folders, devices }));
    expect(config.folders).toHaveLength(20);
    expect(config.folders[0].name).toHaveLength(80);
    expect(config.devices).toHaveLength(20);
    expect(config.devices[0].name).toHaveLength(60);
    expect(config.devices[0].added).toBe(5);
  });

  it('fills default names, drops an all-zero key and keeps a finite last-seen time', () => {
    const config = parseBridgeConfig(JSON.stringify({
      folders: [{ id: 'a', path: folderPath('a') }, { id: 'b', path: folderPath('b'.repeat(1100)) }],
      devices: [phone(0), phone(7, { lastSeen: 99, added: 'soon' }), phone(8, { lastSeen: 'yesterday' })],
    }));
    expect(config.folders).toEqual([{ id: 'a', path: folderPath('a'), name: 'Folder' }]);
    expect(config.devices).toHaveLength(2);
    expect(config.devices[0]).toMatchObject({ name: 'Phone', added: 0, lastSeen: 99 });
    expect(config.devices[1]).not.toHaveProperty('lastSeen');
  });
});

describe('phone settings files', () => {
  it('saves and loads the same settings without leaving temp files', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'orbit-bridge-'));
    directories.push(directory);
    const nested = join(directory, 'nested');
    const config = { ...defaultBridgeConfig(), enabled: true, port: 20000,
      folders: [{ id: 'w', path: folderPath('work'), name: 'Work' }], devices: [{ ...phone(3), name: 'Tablet', added: 1 }] };
    await saveBridgeConfig(nested, config);
    expect(await loadBridgeConfig(nested)).toEqual(config);
    expect(await readdir(nested)).toEqual(['phone-bridge.json']);
    await saveBridgeConfig(nested, { ...config, enabled: false });
    expect((await loadBridgeConfig(nested)).enabled).toBe(false);
    expect(JSON.parse(await readFile(join(nested, 'phone-bridge.json'), 'utf8')).port).toBe(20000);
  });

  it('returns defaults for a missing folder, and sets a damaged file aside', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'orbit-bridge-'));
    directories.push(directory);
    expect(await loadBridgeConfig(join(directory, 'missing'))).toEqual(defaultBridgeConfig());
    await writeFile(join(directory, 'phone-bridge.json'), '{broken');
    expect(await loadBridgeConfig(directory)).toEqual(defaultBridgeConfig());
    const [aside] = await readdir(directory);
    expect(aside).toMatch(/^phone-bridge\.json\..+\.damaged$/);
    expect(await readFile(join(directory, aside), 'utf8')).toBe('{broken');
  });

  it('refuses to start from empty settings when the saved ones cannot be read', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'orbit-bridge-'));
    directories.push(directory);
    // A folder in the file's place fails to read the way a locked file does, on every system.
    await mkdir(join(directory, 'phone-bridge.json'));
    await expect(loadBridgeConfig(directory)).rejects.toThrow('could not read the phone settings');
  });
});

describe('PC identity', () => {
  it('reuses a saved 32-byte private key', async () => {
    const privateKey = Buffer.alloc(32, 9);
    const write = vi.fn(async () => undefined);
    const pair = await loadIdentity(async () => privateKey.toString('base64url'), write);
    expect(pair.privateKey.equals(privateKey)).toBe(true);
    expect(pair.publicKey.equals(publicKeyFor(privateKey))).toBe(true);
    expect(write).not.toHaveBeenCalled();
  });

  it('keeps a key that cannot be opened while a phone is paired', async () => {
    const write = vi.fn(async () => undefined);
    const locked = async () => { throw new Error('locked', { cause: Object.assign(new Error(), { code: 'EBUSY' }) }); };
    const missing = async () => { throw new Error('missing', { cause: Object.assign(new Error(), { code: 'ENOENT' }) }); };
    await expect(loadIdentity(locked, write, true)).rejects.toThrow('left your paired phones alone');
    await expect(loadIdentity(async () => { throw new Error('could not unlock'); }, write, true)).rejects.toThrow('left your paired phones alone');
    expect(write).not.toHaveBeenCalled();
    await loadIdentity(locked, write, false);
    await loadIdentity(missing, write, true);
    expect(write).toHaveBeenCalledTimes(2);
  });

  it('makes and stores a new key when the saved one is missing or the wrong size', async () => {
    for (const read of [async () => { throw new Error('missing'); }, async () => Buffer.alloc(16, 1).toString('base64url')]) {
      let stored = '';
      const pair = await loadIdentity(read, async value => { stored = value; });
      expect(pair.privateKey).toHaveLength(32);
      expect(Buffer.from(stored, 'base64url').equals(pair.privateKey)).toBe(true);
      expect(pair.publicKey.equals(publicKeyFor(pair.privateKey))).toBe(true);
    }
  });
});

describe('QR path', () => {
  it('draws the same square path for the same text and a bigger one for more text', () => {
    const small = qrPath('orbit');
    expect(qrPath('orbit')).toEqual(small);
    expect(small.size).toBeGreaterThanOrEqual(21);
    expect(small.path).toMatch(/^(M\d+ \d+h1v1h-1z)+$/);
    expect(qrPath('x'.repeat(300)).size).toBeGreaterThan(small.size);
  });
});
