// Saves and opens a synthetic key in Electron with a temporary GNOME Keyring on a private D-Bus session.
// Linux only. Needs dbus-run-session, gnome-keyring-daemon and unzip. Nothing touches the user's own
// keyring. ORBIT_ELECTRON can name another Electron binary.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { builtinModules } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { downloadArtifact } from '@electron/get';
import { build } from 'vite';

if (process.platform !== 'linux') throw new Error('Run the key store check on Linux.');
const out = resolve('.cache', 'key-store-e2e');
const external = id => id === 'electron' || id.startsWith('node:') || builtinModules.includes(id);
await build({ configFile: false, logLevel: 'warn', build: { outDir: out, emptyOutDir: true, minify: false, target: 'node24',
  lib: { entry: resolve('test/e2e/key-store-app.ts'), formats: ['cjs'], fileName: () => 'index.cjs' }, rollupOptions: { external } } });

const temp = await mkdtemp(join(tmpdir(), 'orbit-key-store-'));
try {
  let electron = process.env.ORBIT_ELECTRON;
  if (!electron) {
    const { devDependencies } = JSON.parse(await readFile('package.json', 'utf8'));
    const archive = await downloadArtifact({ version: devDependencies.electron, artifactName: 'electron', platform: 'linux', arch: process.arch });
    execFileSync('unzip', ['-q', archive, '-d', join(temp, 'electron')]);
    electron = join(temp, 'electron', 'electron');
  }
  // Chromium refuses to start its sandbox as root, which only happens in containers.
  const root = process.getuid() === 0 ? ['--no-sandbox'] : [];
  // The password only unlocks the throwaway keyring. Without it the keyring stays locked, and with no
  // display its unlock window cannot open, which Electron sees as a cancelled unlock.
  const script = 'if [ -n "$ORBIT_UNLOCK" ]; then printf test-only | gnome-keyring-daemon --unlock --components=secrets >/dev/null; fi; exec "$@"';
  const launch = async ({ step, keyring = 'one', unlock = true, desktop = 'GNOME', keys = 'keys' }) => {
    const home = join(temp, keyring);
    const runtime = join(home, 'run');
    await mkdir(runtime, { recursive: true, mode: 0o700 });
    const env = { PATH: process.env.PATH, HOME: home, XDG_RUNTIME_DIR: runtime, XDG_DATA_HOME: join(home, 'data'), LANG: 'C.UTF-8',
      ORBIT_STEP: step, ORBIT_KEYS: join(temp, keys), ...(unlock ? { ORBIT_UNLOCK: '1' } : {}), ...(desktop ? { XDG_CURRENT_DESKTOP: desktop } : {}) };
    const result = spawnSync('dbus-run-session', ['--', 'sh', '-c', script, 'sh', electron, join(out, 'index.cjs'), ...root,
      '--ozone-platform=headless', '--user-data-dir=' + join(temp, 'profile')], { env, encoding: 'utf8', timeout: 40_000 });
    return /^RESULT (.*)$/m.exec(result.stdout ?? '')?.[1] ?? 'Electron did not finish: ' + (result.error ?? result.stderr);
  };
  const saved = () => readFile(join(temp, 'keys', 'credential-test.bin'));
  let failed = false;
  let first;
  for (const [name, options, expected] of [
    ['saves with an unlocked keyring', { step: 'save' }, /^synthetic-key$/],
    ['opens after a restart', { step: 'open' }, /^synthetic-key$/],
    ['does not open with a locked keyring', { step: 'open', unlock: false }, /locked or missing/],
    ['does not save with a locked keyring', { step: 'save', unlock: false, keys: 'refused' }, /locked or missing/],
    ['does not open with another keyring', { step: 'open', keyring: 'two' }, /current key store/],
    ['does not save on a desktop without a key store', { step: 'save', desktop: '', keys: 'refused' }, /no supported key store/],
    ['opens again once the keyring is back', { step: 'open' }, /^synthetic-key$/],
  ]) {
    const result = await launch(options);
    const bytes = await saved().catch(() => Buffer.alloc(0));
    first ??= bytes;
    const ok = expected.test(result) && bytes.subarray(0, 3).toString() === 'v11' && !bytes.includes('synthetic') && bytes.equals(first)
      && !(await readdir(join(temp, 'refused')).catch(() => [])).length;
    process.stdout.write((ok ? 'ok: ' : 'FAILED: ') + name + (ok ? '' : ' (' + result + ')') + '\n');
    failed ||= !ok;
  }
  if (failed) process.exitCode = 1;
} finally {
  await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
