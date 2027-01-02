import { createHash, generateKeyPairSync, verify } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { copyReleaseNotices, noticeRoot } from '../scripts/release-notices.mjs';
import { installerName, updateConfig, writeUpdateFeed } from '../scripts/update-feed.mjs';
import { decodeHistory, defaultData } from '../src/main/history-codec';
import { askAboutUpdates, installedBuild, updateChoice, updateInterval, watchUpdates } from '../src/main/updates';

// Use the real release parser, version comparison, installer selection and cache, but no
// network, app profile, installer execution, or real release. Only the transport is mocked.
const require = createRequire(import.meta.url);
const { NsisUpdater } = require('electron-updater');
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const pin = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const version = '0.4.0';
const payload = Buffer.from('simulated installer contents');
const hash = createHash('sha512').update(payload).digest('base64');
const root = '/orcaonmars/orbit-desktop/releases';
const name = installerName(version);
let directory;
let watcher;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'orbit-feed-'));
});
afterEach(async () => {
  watcher?.dispose();
  watcher = undefined;
  vi.useRealTimers();
  await rm(directory, { recursive: true, force: true, maxRetries: 3 });
});

async function mockedRelease(edit = text => text, bytes = payload, current = '0.3.0', trustedKey = pin) {
  const appUpdateConfigPath = join(directory, 'app-update.yml');
  await writeFile(appUpdateConfigPath, updateConfig);
  await writeFile(join(directory, name), payload);
  await writeUpdateFeed(directory, version, privateKey);
  const manifest = edit(await readFile(join(directory, 'latest.yml'), 'utf8'));
  const app = {
    version: current, name: 'Pagoda', isPackaged: true, appUpdateConfigPath,
    userDataPath: directory, baseCachePath: directory, whenReady: async () => {}, onQuit: vi.fn(), quit: vi.fn(),
  };
  const updater = new NsisUpdater(null, app);
  updater._testOnlyOptions = { platform: 'win32' };
  const request = vi.fn(async ({ path }) => {
    if (path === root + '.atom') return '<feed><entry><title>Pagoda</title><link href="https://github.com' +
      root + '/tag/v' + version + '"/><content>Notes</content></entry></feed>';
    if (path === root + '/latest') return JSON.stringify({ tag_name: 'v' + version });
    if (path === root + '/download/v' + version + '/latest.yml') return manifest;
    throw new Error('Unexpected request');
  });
  const download = vi.fn(async (_url, destination) => { await writeFile(destination, bytes); });
  updater.httpExecutor = { request, download };
  const restart = vi.spyOn(updater, 'quitAndInstall').mockImplementation(() => {});
  const changed = vi.fn();
  const unverified = vi.fn();
  watcher = watchUpdates(updater, changed, trustedKey ?? undefined, unverified);
  await watcher.initialCheck;
  return { updater, changed, unverified, app, request, download, restart, manifest };
}

describe('installed desktop updater', () => {
  it('keeps the tested updater until the Windows publisher and cross-origin policies are reviewed', () => {
    expect(require('../package.json').dependencies['electron-updater']).toBe('6.8.11');
    expect(require('electron-updater/package.json').version).toBe('6.8.11');
  });

  it('keeps every line of the packaged update settings, and leaves a new major version of the updater to a person', async () => {
    expect(updateConfig.trim().split('\n')).toEqual(['provider: github', 'owner: orcaonmars', 'repo: orbit-desktop',
      'updaterCacheDirName: orbit-desktop-updater', 'verifyUpdateCodeSignature: false']);
    const robot = (await readFile('.github/dependabot.yml', 'utf8')).replaceAll('\r\n', '\n');
    expect(robot).toContain('      - dependency-name: "electron-updater"\n        update-types: ["version-update:semver-major"]\n');
  });

  it('checks only a marked Windows installation, never dev, portable or a foreign install', async () => {
    const home = 'C:\\Local';
    const exe = home + '\\Programs\\Pagoda\\Pagoda.exe';
    const marker = vi.fn(async () => 'Orbit Desktop');
    expect(await installedBuild(false, 'win32', exe, home, marker)).toBe(false);
    expect(await installedBuild(true, 'linux', exe, home, marker)).toBe(false);
    expect(await installedBuild(true, 'win32', home + '\\Orbit\\portable\\Pagoda.exe', home, marker)).toBe(false);
    expect(await installedBuild(true, 'win32', exe, undefined, marker)).toBe(false);
    expect(marker).not.toHaveBeenCalled();
    expect(await installedBuild(true, 'win32', exe, home, marker)).toBe(true);
    expect(marker).toHaveBeenCalledWith(home + '\\Programs\\Pagoda\\.orbit-install');
    expect(await installedBuild(true, 'win32', exe, home, async () => 'Pagoda Desktop portable')).toBe(false);
    expect(await installedBuild(true, 'win32', exe, home, async () => { throw new Error('missing'); })).toBe(false);
  });

  it('uses the packaged feed and a single installer, and waits for an explicit idle restart', async () => {
    const { request, download, restart, app, changed, updater, manifest } = await mockedRelease();
    expect(updateConfig).toContain('provider: github\nowner: orcaonmars\nrepo: orbit-desktop\n');
    const [signed, signature] = manifest.split('orbitSignature: ');
    expect(verify(null, Buffer.from(signed), publicKey, Buffer.from(signature.trim(), 'base64'))).toBe(true);
    expect(manifest).toContain('sha512: ' + hash);
    expect(manifest).toContain('size: ' + payload.length);
    expect(manifest).not.toContain('Portable');
    expect(request.mock.calls.map(([req]) => req.path)).toEqual([root + '.atom', root + '/latest', root + '/download/v0.4.0/latest.yml']);
    for (const [req] of request.mock.calls) {
      expect(req).toMatchObject({ protocol: 'https:', hostname: 'github.com' });
      expect(new Headers(req.headers).has('authorization')).toBe(false);
      expect(new Headers(req.headers).get('x-user-staging-id')).toBe('00000000-0000-0000-0000-000000000000');
    }
    expect(download).toHaveBeenCalledOnce();
    expect(download.mock.calls[0][0].href).toBe('https://github.com' + root + '/download/v0.4.0/' + name);
    expect(download.mock.calls[0][2].sha512).toBe(hash);
    expect(updater).toMatchObject({ allowPrerelease: false, allowDowngrade: false, disableDifferentialDownload: true,
      disableWebInstaller: true, autoInstallOnAppQuit: false });
    expect(changed).toHaveBeenCalledWith(true);
    expect(watcher.ready).toBe(true);
    expect(app.onQuit).not.toHaveBeenCalled();
    expect(app.quit).not.toHaveBeenCalled();
    await expect(watcher.restart(() => true)).rejects.toThrow('pause');
    expect(restart).not.toHaveBeenCalled();
    await watcher.restart(() => false);
    expect(restart).toHaveBeenCalledWith(true, true);
    await expect(watcher.restart(() => false)).rejects.toThrow('No update');
    expect(restart).toHaveBeenCalledOnce();
  });

  it.each([
    text => text.replace(name, 'Pagoda-Portable-0.4.0-x64.exe'),
    text => text.replace(name, 'https://invalid.test/installer.exe'),
    text => text.replace('version: 0.4.0', 'version: 0.4.1'),
    text => text.replace('version: 0.4.0', 'version: 0.4.0-beta.1'),
    text => text.replace(hash, 'invalid'),
    text => text.replace('    size:', '    isAdminRightsRequired: true\n    size:'),
    text => text.replace('    size:', '    sha2: bad\n    size:'),
    text => text + 'packages: {}\n',
    () => 'not a manifest',
  ])('rejects an unexpected asset or feed before downloading', async edit => {
    const { download, changed } = await mockedRelease(edit);
    expect(download).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
    expect(watcher.ready).toBe(false);
    await expect(watcher.restart(() => false)).rejects.toThrow('No update');
  });

  it.each([
    ['missing signature', text => text.replace(/^orbitSignature: .*\n/m, '')],
    ['invalid signature', text => text.replace(/^orbitSignature: .*/m, 'orbitSignature: ' + hash)],
    ['extra signature data', text => text.replace(/^(orbitSignature: .*)/m, '$1?')],
    ['altered size', text => text.replace('size: ' + payload.length, 'size: ' + (payload.length + 1))],
    ['altered release date', text => text.replace(/releaseDate: .*/, "releaseDate: '2025-01-02T00:00:00.000Z'")],
    ['different legacy path', text => text.replace('path: ' + name, 'path: other.exe')],
    ['different legacy hash', text => text.replace('\nsha512: ' + hash, '\nsha512: ' + hash.slice(1))],
    ['extra installer field', text => text.replace('    size:', '    blockMapSize: 12\n    size:')],
    ['feed-supplied key', text => text + 'publicUpdateKey: ' + pin + '\n'],
    ['unsigned policy', text => text + 'stagingPercentage: 100\n'],
  ])('refuses a manifest with %s before transfer', async (_reason, edit) => {
    const { download, restart, changed } = await mockedRelease(edit);
    expect(download).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
    await expect(watcher.restart(() => false)).rejects.toThrow('No update');
    expect(restart).not.toHaveBeenCalled();
  });

  it('rejects a replacement file even when both feed hashes match its bytes', async () => {
    const replaced = Buffer.alloc(payload.length);
    const replacement = createHash('sha512').update(replaced).digest('base64');
    const { download, changed } = await mockedRelease(text => text.replaceAll(hash, replacement), replaced);
    expect(download).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
  });

  it('rejects a valid signature made by a different key', async () => {
    const other = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
    const { download, changed } = await mockedRelease(undefined, payload, '0.3.0', other);
    expect(download).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
  });

  it('points to GitHub once when a newer release can’t be verified, and stays quiet about every other feed', async () => {
    const unsigned = text => text.replace(/^orbitSignature: .*\n/m, '');
    const { unverified, updater, download } = await mockedRelease(unsigned);
    expect(unverified).toHaveBeenCalledExactlyOnceWith();
    watcher.dispose();
    vi.useFakeTimers();
    const again = vi.fn();
    watcher = watchUpdates(updater, vi.fn(), pin, again);
    await watcher.initialCheck;
    await vi.advanceTimersByTimeAsync(updateInterval * 2);
    expect(again).toHaveBeenCalledOnce();
    expect(download).not.toHaveBeenCalled();
    vi.useRealTimers();
    for (const [edit, current] of [[text => text, '0.3.0'], [unsigned, '0.4.0'], [unsigned, '0.5.0'], [() => 'not a manifest', '0.3.0']]) {
      watcher.dispose();
      expect((await mockedRelease(edit, payload, current)).unverified, current).not.toHaveBeenCalled();
    }
  });

  it('uses the embedded pin by default, never one supplied by the feed', async () => {
    const { download, changed } = await mockedRelease(text => text, payload, '0.3.0', null);
    expect(download).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
  });

  it('ignores a release older than the installed version', async () => {
    const { download } = await mockedRelease(undefined, payload, '0.5.0');
    expect(download).not.toHaveBeenCalled();
  });

  it('does not offer a damaged download, even if the transport reports success', async () => {
    const { changed, download } = await mockedRelease(undefined, Buffer.alloc(payload.length));
    expect(download).toHaveBeenCalledOnce();
    expect(changed).not.toHaveBeenCalled();
    expect(watcher.ready).toBe(false);
  });

  it('checks the cached bytes again at restart', async () => {
    const { updater, changed, restart } = await mockedRelease();
    await writeFile(updater.installerPath, Buffer.alloc(payload.length));
    await expect(watcher.restart(() => false)).rejects.toThrow('changed');
    expect(restart).not.toHaveBeenCalled();
    expect(changed.mock.calls).toEqual([[true], [false]]);
    expect(watcher.ready).toBe(false);
  });

  it('retries silently every four hours, without overlapping checks or timers after shutdown', async () => {
    vi.useFakeTimers();
    expect(updateInterval).toBe(4 * 60 * 60 * 1000);
    let finish;
    const checkForUpdates = vi.fn().mockRejectedValueOnce(new Error('offline'))
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValue(null);
    const changed = vi.fn();
    watcher = watchUpdates({ setFeedURL: vi.fn(), checkForUpdates }, changed);
    await watcher.initialCheck;
    expect(checkForUpdates).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(updateInterval * 2);
    expect(checkForUpdates).toHaveBeenCalledTimes(2);
    finish(null);
    await vi.advanceTimersByTimeAsync(updateInterval);
    expect(checkForUpdates).toHaveBeenCalledTimes(3);
    watcher.dispose();
    await vi.advanceTimersByTimeAsync(updateInterval * 3);
    expect(checkForUpdates).toHaveBeenCalledTimes(3);
    expect(changed).not.toHaveBeenCalled();
  });

  function quietFeed() {
    const checkForUpdates = vi.fn(async () => null);
    const changed = vi.fn();
    const start = vi.fn(async () => watchUpdates({ setFeedURL: vi.fn(), checkForUpdates }, changed));
    return { checkForUpdates, changed, start, choice: watcher = updateChoice(start, changed) };
  }

  it('asks GitHub nothing before a yes or after a no', async () => {
    vi.useFakeTimers();
    const { checkForUpdates, start, choice } = quietFeed();
    await vi.advanceTimersByTimeAsync(updateInterval * 3);
    await choice.set(false);
    await vi.advanceTimersByTimeAsync(updateInterval * 3);
    expect(start).not.toHaveBeenCalled();
    expect(checkForUpdates).not.toHaveBeenCalled();
    await choice.set(true);
    await choice.set(true);
    expect(start).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(updateInterval);
    expect(checkForUpdates).toHaveBeenCalledTimes(2);
    await choice.set(false);
    await vi.advanceTimersByTimeAsync(updateInterval * 3);
    expect(checkForUpdates).toHaveBeenCalledTimes(2);
    expect(choice.current).toBeUndefined();
  });

  it('drops an updater that finishes loading after a no or after Pagoda closes', async () => {
    for (const stop of [choice => choice.set(false), choice => choice.dispose()]) {
      const late = { ready: false, restart: vi.fn(), dispose: vi.fn() };
      let loaded;
      const choice = updateChoice(() => new Promise(done => { loaded = done; }), vi.fn());
      const starting = choice.set(true);
      await vi.waitFor(() => expect(loaded).toBeDefined());
      const stopping = stop(choice);
      loaded(late);
      await Promise.all([starting, stopping]);
      expect(late.dispose).toHaveBeenCalledOnce();
      expect(choice.current).toBeUndefined();
    }
  });

  it('takes back the restart button when checks are turned off, and can start again after a failed load', async () => {
    const changed = vi.fn();
    const ready = { ready: true, restart: vi.fn(), dispose: vi.fn() };
    const start = vi.fn().mockRejectedValueOnce(new Error('missing')).mockResolvedValue(ready);
    const choice = updateChoice(start, changed);
    await choice.set(true);
    expect(choice.current).toBeUndefined();
    await choice.set(true);
    expect(choice.current).toBe(ready);
    await choice.set(false);
    expect(ready.dispose).toHaveBeenCalledOnce();
    expect(changed).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('asks about updates once, after setup, and keeps only a real answer', async () => {
    const asked = async (state, answer, canSave = true) => {
      const ask = vi.fn(async () => answer);
      const save = vi.fn(async () => {});
      await askAboutUpdates(state, canSave, ask, save);
      return { asks: ask.mock.calls.length, saved: save.mock.calls };
    };
    expect(await asked({ firstRun: false }, 0)).toEqual({ asks: 1, saved: [[false]] });
    expect(await asked({ firstRun: false }, 1)).toEqual({ asks: 1, saved: [[true]] });
    for (const closed of [2, -1]) expect(await asked({ firstRun: false }, closed)).toEqual({ asks: 1, saved: [] });
    expect(await asked({ firstRun: true }, 1)).toEqual({ asks: 0, saved: [] });
    expect(await asked({ firstRun: false }, 1, false)).toEqual({ asks: 0, saved: [] });
    for (const checkUpdates of [true, false]) expect(await asked({ firstRun: false, checkUpdates }, 1)).toEqual({ asks: 0, saved: [] });
    const state = { firstRun: false };
    const save = vi.fn();
    await askAboutUpdates(state, true, async () => { state.checkUpdates = false; return 1; }, save);
    expect(save).not.toHaveBeenCalled();
  });

  it('leaves the answer open in old and new histories, and reads a damaged one as no', () => {
    const read = value => decodeHistory(JSON.stringify({ ...defaultData(), ...value })).data.checkUpdates;
    expect(defaultData().checkUpdates).toBeUndefined();
    expect(read({})).toBeUndefined();
    expect(read({ checkUpdates: true })).toBe(true);
    expect(read({ checkUpdates: 'yes' })).toBe(false);
  });

  it('resolves the pinned runtime notices and refuses an unsafe package name', async () => {
    expect(() => installerName('../preview')).toThrow('stable');
    await copyReleaseNotices(directory, version);
    const notices = await readFile(join(directory, 'THIRD_PARTY_NOTICES.md'), 'utf8');
    const table = notices.split('Packages used by the desktop updater')[1].split('<!-- Written by')[0];
    // Both versions of a package keep their own license.
    expect((await readdir(join(directory, 'licenses'))).filter(folder => /^commander(?:@|$)/.test(folder)).length).toBeGreaterThan(1);
    expect(await readdir(join(directory, 'licenses', 'react'))).toContain('LICENSE');
    for (const [, dep, pinned] of table.matchAll(/^\| \x60(.+)@([0-9.]+)\x60 \|/gm)) {
      const dir = noticeRoot(dep);
      const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
      expect(pkg).toMatchObject({ name: dep, version: pinned });
      const licenseDir = join(directory, 'licenses', dep);
      expect((await readdir(licenseDir)).some(file => /^license\b/i.test(file))).toBe(true);
    }
  });
});
