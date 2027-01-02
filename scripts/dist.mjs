import { windowsPackage } from './windows-artifacts.mjs';
import { copyReleaseNotices } from './release-notices.mjs';
import { includeInPayload } from './payload-filter.mjs';
import { packApp, setFuses } from './electron-hardening.mjs';
import { spawnSync } from 'node:child_process';
import { updateConfig, writeUpdateFeed } from './update-feed.mjs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { cp, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';

function checked(executable, args, options = {}) {
  const result = spawnSync(executable, args, { windowsHide: true, encoding: 'utf8', ...options });
  if (result.status !== 0) throw new Error(basename(executable) + ' exited ' + result.status + ': ' +
    (result.stdout ?? '') + (result.stderr ?? '') + (result.error?.message ?? ''));
  return result.stdout ?? '';
}

if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Pagoda distribution currently targets Windows x64.');
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Expected a three-part Windows package version.');
const { directory: releaseName, setup, zip } = windowsPackage(version);
const requested = process.argv.slice(2);
if (requested.length > 1 || (requested.length === 1 && requested[0] !== '--output=' + releaseName)) {
  throw new Error('The package output must be ' + releaseName + '.');
}
const runtime = checked(process.execPath, ['scripts/run-electron.mjs', '--prepare']).trim();
const cache = resolve('.cache');
await mkdir(cache, { recursive: true });
const stage = await mkdtemp(join(cache, 'dist-'));
const unpacked = join(stage, 'app');
const payload = join(stage, 'payload.zip');
const outputs = [{ name: setup, setup: true },
  { name: 'Pagoda-Portable-' + version + '-x64.exe', setup: false }];

try {
  await cp(runtime, unpacked, { recursive: true, filter: includeInPayload });
  await rename(join(unpacked, 'electron.exe'), join(unpacked, 'Pagoda.exe'));
  const resources = join(unpacked, 'resources');
  const code = join(stage, 'code');
  await mkdir(code);
  await writeFile(join(unpacked, 'resources', 'app-update.yml'), updateConfig);
  await cp('dist', join(code, 'dist'), { recursive: true, filter: includeInPayload });
  await writeFile(join(code, 'package.json'), JSON.stringify({
    name: 'orbit-desktop', productName: 'Orbit', version, main: 'dist/main/index.cjs',
  }));
  const integrity = join(stage, 'integrity.json');
  await writeFile(integrity, JSON.stringify([{ file: 'resources\\app.asar', alg: 'SHA256', value: await packApp(code, resources) }]));
  // Pagoda runs only from app.asar. This folder keeps the licenses readable, and the icon where existing
  // shortcuts, pinned ones included, already look for it.
  const app = join(resources, 'app');
  await mkdir(join(app, 'dist', 'ui'), { recursive: true });
  await cp('dist/ui/orbit.ico', join(app, 'dist', 'ui', 'orbit.ico'));
  await copyReleaseNotices(app, version);
  await cp('LICENSE', join(app, 'LICENSE'));

  const windows = process.env.SystemRoot ?? 'C:\\Windows';
  const compiler = join(windows, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  const brand = join(stage, 'Brand.exe');
  checked(compiler, ['/nologo', '/platform:x64', '/out:' + brand, resolve('packaging/Brand.cs')]);
  checked(brand, [join(unpacked, 'Pagoda.exe'), resolve('.cache/build/orbit.ico'), integrity]);
  await setFuses(join(unpacked, 'Pagoda.exe'));
  // Keep ordinary Deflate for both the .NET installer and Explorer. The stronger encoder
  // on the Windows runner saves several MB without dropping runtime files.
  const programs = process.env.ProgramFiles;
  const sevenZip = programs && isAbsolute(programs) && join(programs, '7-Zip', '7z.exe');
  if (sevenZip && existsSync(sevenZip)) {
    checked(sevenZip, ['a', '-tzip', '-mm=Deflate', '-mx=9', '-mmt=3', '-mtc=off', '-bd', payload, '.\\*'], { cwd: unpacked });
  } else {
    const zipScript = 'Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory($env:ORBIT_PACK_STAGE, $env:ORBIT_PACK_PAYLOAD, [System.IO.Compression.CompressionLevel]::Optimal, $false)';
    const powershell = join(windows, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    checked(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(zipScript, 'utf16le').toString('base64')], {
      env: { ...process.env, ORBIT_PACK_STAGE: unpacked, ORBIT_PACK_PAYLOAD: payload },
    });
  }

  const versionSource = join(stage, 'Version.cs');
  await writeFile(versionSource, '[assembly: System.Reflection.AssemblyVersion("' + version + '.0")]\n');
  const compilerOptions = ['/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001',
    '/win32manifest:' + resolve('packaging/orbit.manifest'), '/win32icon:' + resolve('.cache/build/orbit.ico'),
    '/reference:System.IO.Compression.dll', '/reference:System.Windows.Forms.dll', '/reference:Microsoft.CSharp.dll'];
  const sources = [versionSource, resolve('packaging/Launcher.cs')];
  const uninstall = join(stage, 'Uninstall.exe');
  checked(compiler, [...compilerOptions, '/define:UNINSTALL', '/out:' + uninstall, ...sources]);
  for (const output of outputs) {
    const executable = join(stage, output.name);
    checked(compiler, [...compilerOptions, '/out:' + executable, '/resource:' + payload + ',OrbitPayload',
      ...(output.setup ? ['/define:SETUP', '/resource:' + uninstall + ',OrbitUninstaller'] : []), ...sources]);
    checked(executable, ['--verify-package']);
  }
  // The payload is a complete, directly runnable runtime, not a compressed installer.
  await rename(payload, join(stage, zip));
  await writeUpdateFeed(stage, version);
  const release = resolve(releaseName);
  await mkdir(release, { recursive: true });
  const outputDirectory = await lstat(release);
  if (!outputDirectory.isDirectory() || outputDirectory.isSymbolicLink()
      || relative(await realpath('.'), await realpath(release)) !== releaseName) {
    throw new Error('The package output must be a local release directory.');
  }
  for (const output of [...outputs, { name: zip }, { name: 'latest.yml' }]) {
    await rename(join(stage, output.name), join(release, output.name));
    process.stdout.write(relative(process.cwd(), join(release, output.name)) + '\n');
  }
} finally {
  if (dirname(resolve(stage)) === cache && basename(stage).startsWith('dist-')) await rm(stage, { recursive: true, force: true });
}
