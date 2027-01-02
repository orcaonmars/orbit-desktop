// Usage: node scripts/check-package.mjs <packaged Pagoda program> [--tamper] [--no-sandbox]
// Reads the Electron fuses from a packaged app. With --tamper it also starts throwaway copies of the app, where
// an unchanged copy must run and copies with a changed app.asar must refuse to start (Windows and macOS only).
import asar from '@electron/asar';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { checkFuses, fuses, headerHash } from './electron-hardening.mjs';

const [program, ...options] = process.argv.slice(2);
if (!program || options.some(option => !['--tamper', '--no-sandbox'].includes(option))) throw new Error('Name one packaged Pagoda program.');
const executable = resolve(program);
await checkFuses(executable);
process.stdout.write('Fuses are correct in ' + basename(executable) + ': ' +
  Object.entries(fuses).map(([name, on]) => name + ' ' + (on ? 'on' : 'off')).join(', ') + '\n');

const mac = process.platform === 'darwin';
// The .app bundle on macOS, the program's folder elsewhere.
const root = mac ? resolve(executable, '../../..') : dirname(executable);
const archiveIn = copy => mac ? join(copy, 'Contents', 'Resources', 'app.asar') : join(copy, 'resources', 'app.asar');
const main = 'dist/main/index.cjs';

/** Same length and valid JavaScript, but no longer the packaged bytes. */
async function editInPlace(archive) {
  const bytes = await readFile(archive);
  const code = asar.extractFile(archive, join('dist', 'main', 'index.cjs'));
  const start = bytes.indexOf(code);
  const strict = code.indexOf('use strict');
  if (start < 0 || strict < 0) throw new Error('The packaged main script was not found.');
  bytes.write('use Strict', start + strict);
  await writeFile(archive, bytes);
}

/** A complete archive with correct hashes of its own. Only the hash kept in the app can tell it apart. */
async function repack(archive, work) {
  const folder = join(work, 'code'); // Never the copy itself, or the archive would keep packing its own output.
  asar.extractAll(archive, folder);
  await writeFile(join(folder, main), "require('electron').app.whenReady().then(() => setInterval(() => {}, 1000));\n");
  const before = headerHash(archive);
  await asar.createPackageWithOptions(folder, archive, { unpack: '*.exe' });
  if (headerHash(archive) === before) throw new Error('Repacking did not change the archive.');
}

/** The exit code, or undefined when the app is still running after the wait. */
async function start(copy, profile, wait) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(join(copy, relative(root, executable)), ['--user-data-dir=' + profile, ...options.filter(option => option === '--no-sandbox')],
    { env, stdio: 'ignore' });
  const closed = once(child, 'exit');
  let timer;
  const result = await Promise.race([closed, new Promise(done => { timer = setTimeout(() => done(undefined), wait); })]);
  clearTimeout(timer);
  if (!result) { child.kill(); await closed; return undefined; }
  return result[0] ?? result[1];
}

if (options.includes('--tamper')) {
  if (process.platform !== 'win32' && !mac) {
    process.stdout.write('Electron does not check app.asar on Linux, so no changed copy was started.\n');
  } else {
    const work = await mkdtemp(join(process.env.RUNNER_TEMP || tmpdir(), 'orbit-tamper-'));
    try {
      for (const [name, change] of [['unchanged', undefined], ['edited', editInPlace], ['repacked', repack]]) {
        const copy = join(work, name + (mac ? '.app' : ''));
        await cp(root, copy, { recursive: true, verbatimSymlinks: true });
        if (change) await change(archiveIn(copy), work);
        const code = await start(copy, join(work, name + '-profile'), change ? 30_000 : 10_000);
        if (!change && code !== undefined) throw new Error('The unchanged copy stopped with ' + code + ', so this check proves nothing.');
        if (change && !code) throw new Error('Pagoda ' + (code === 0 ? 'closed normally' : 'kept running') + ' with a changed app.asar (' + name + ').');
        process.stdout.write(change ? 'Refused an app.asar that was ' + name + ' (exit ' + code + ').\n' : 'An unchanged copy runs.\n');
        // Each copy is several hundred megabytes.
        await rm(copy, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
      }
    } finally {
      await rm(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    }
  }
}
