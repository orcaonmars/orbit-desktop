import { downloadArtifact } from '@electron/get';
import extract from 'extract-zip';
import { spawn } from 'node:child_process';
import { access, mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const version = manifest.devDependencies.electron;
const runtime = resolve('.cache', 'runtime', version + '-' + process.arch);
const exe = resolve(runtime, 'electron.exe');
try {
  await access(exe);
} catch {
  const archive = await downloadArtifact({ version, artifactName: 'electron', platform: 'win32',
    arch: process.arch, cacheRoot: resolve('.cache', 'electron-downloads') });
  await mkdir(runtime, { recursive: true });
  await extract(archive, { dir: runtime });
}
if (process.argv.includes('--prepare')) {
  process.stdout.write(runtime + '\n');
} else {
  const environment = { ...process.env };
  delete environment.ELECTRON_RUN_AS_NODE;
  const child = spawn(exe, ['.', ...process.argv.slice(2)], { stdio: 'inherit', env: environment });
  child.on('error', error => { process.stderr.write(error.message + '\n'); process.exitCode = 1; });
  child.on('exit', code => { process.exitCode = code ?? 1; });
}
