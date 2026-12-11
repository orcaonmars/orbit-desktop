import { spawnSync } from 'node:child_process';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';

function checked(executable, args, options = {}) {
  const result = spawnSync(executable, args, { windowsHide: true, encoding: 'utf8', ...options });
  if (result.status !== 0) throw new Error(basename(executable) + ' exited ' + result.status + ': ' +
    (result.stdout ?? '') + (result.stderr ?? '') + (result.error?.message ?? ''));
  return result.stdout ?? '';
}

if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Orbit distribution currently targets Windows x64.');
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Expected a three-part Windows package version.');
const releaseName = version === '0.1.0' ? 'release' : 'release-' + version;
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
const outputs = [{ name: 'Orbit-Setup-' + version + '-x64.exe', setup: true },
  { name: 'Orbit-Portable-' + version + '-x64.exe', setup: false }];
const excludeFromPayload = new Set(['.cache', 'default_app.asar']);
const includeInPayload = source => !excludeFromPayload.has(basename(source).toLowerCase());

async function copyReleaseNotices(app) {
  if (version === '0.1.0') return;
  const source = await readFile('THIRD_PARTY_NOTICES.md', 'utf8');
  await writeFile(join(app, 'THIRD_PARTY_NOTICES.md'), source);
  const licenseRoot = join(app, 'licenses');
  const packages = [...source.matchAll(/^\| `((?:@[\w-]+\/)?[\w-]+)@[^`]+\x60 \|/gm)].map(match => match[1]);
  for (const name of new Set(packages)) {
    const root = join('node_modules', name);
    const licenses = (await readdir(root, { withFileTypes: true })).filter(entry =>
      entry.isFile() && /^licen[cs]e(?:[.-].*)?$/i.test(entry.name));
    const destination = join(licenseRoot, name);
    await mkdir(destination, { recursive: true });
    if (!licenses.length && (name === 'remark-math' || name === 'rehype-katex')) {
      await cp(join('third-party', 'licenses', 'remark-math.txt'), join(destination, 'LICENSE'));
    } else if (!licenses.length && name === 'qrcode-generator') {
      await cp(join('third-party', 'licenses', 'qrcode-generator.txt'), join(destination, 'LICENSE'));
    } else {
      if (!licenses.length) throw new Error('No license file was found for ' + name + '.');
      for (const license of licenses) await cp(join(root, license.name), join(destination, license.name));
    }
  }
  await cp(join('third-party', 'licenses', 'katex-fonts.txt'), join(licenseRoot, 'katex', 'LICENSE-FONTS'));
  await cp(join('node_modules', 'unpdf', 'dist', 'licenses'), join(licenseRoot, 'unpdf', 'bundled'), { recursive: true });
}

try {
  await cp(runtime, unpacked, { recursive: true, filter: includeInPayload });
  await rename(join(unpacked, 'electron.exe'), join(unpacked, 'Orbit.exe'));
  const app = join(unpacked, 'resources', 'app');
  await mkdir(app, { recursive: true });
  await cp('dist', join(app, 'dist'), { recursive: true, filter: includeInPayload });
  await copyReleaseNotices(app);
  await writeFile(join(app, 'package.json'), JSON.stringify({
    name: 'orbit-desktop', productName: 'Orbit', version, main: 'dist/main/index.cjs',
  }));

  const windows = process.env.SystemRoot ?? 'C:\\Windows';
  const zipScript = 'Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory($env:ORBIT_PACK_STAGE, $env:ORBIT_PACK_PAYLOAD, [System.IO.Compression.CompressionLevel]::Optimal, $false)';
  const powershell = join(windows, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  checked(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(zipScript, 'utf16le').toString('base64')], {
    env: { ...process.env, ORBIT_PACK_STAGE: unpacked, ORBIT_PACK_PAYLOAD: payload },
  });

  const compiler = join(windows, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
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
  const release = resolve(releaseName);
  await mkdir(release, { recursive: true });
  const outputDirectory = await lstat(release);
  if (!outputDirectory.isDirectory() || outputDirectory.isSymbolicLink()
      || relative(await realpath('.'), await realpath(release)) !== releaseName) {
    throw new Error('The package output must be a local release directory.');
  }
  for (const output of outputs) {
    await rename(join(stage, output.name), join(release, output.name));
    process.stdout.write(relative(process.cwd(), join(release, output.name)) + '\n');
  }
} finally {
  if (dirname(resolve(stage)) === cache && basename(stage).startsWith('dist-')) await rm(stage, { recursive: true, force: true });
}
