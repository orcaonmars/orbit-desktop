import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { downloadArtifact } from '@electron/get';
import { iconPng, orbitIcns } from './icon.mjs';
import { copyReleaseNotices } from './release-notices.mjs';
import { checkFuses, headerHash, packApp, setFuses } from './electron-hardening.mjs';

const { version, devDependencies } = JSON.parse(await readFile('package.json', 'utf8'));
const mac = process.platform === 'darwin';
if ((!mac && process.platform !== 'linux') || !['arm64', 'x64'].includes(process.arch) || !/^\d+\.\d+\.\d+$/.test(version))
  throw new Error('Run the native package build on macOS or Linux.');
const archive = await downloadArtifact({ version: devDependencies.electron, artifactName: 'electron', platform: process.platform, arch: process.arch });
const stage = await mkdtemp(join(tmpdir(), 'orbit-native-'));
const out = resolve('native-artifacts');
const run = (name, args) => execFileSync(name, args, { stdio: 'inherit' });
try {
  await mkdir(out, { recursive: true });
  const root = join(stage, 'root');
  const runtime = mac ? stage : join(root, 'opt', 'orbit-desktop');
  await mkdir(runtime, { recursive: true });
  if (mac) run('ditto', ['-x', '-k', archive, runtime]); else run('unzip', ['-q', archive, '-d', runtime]);
  const appRoot = join(root, 'Applications', 'Pagoda Desktop.app');
  if (mac) {
    await mkdir(join(root, 'Applications'), { recursive: true });
    run('ditto', [join(stage, 'Electron.app'), appRoot]);
  }
  const resources = mac ? join(appRoot, 'Contents', 'Resources') : join(runtime, 'resources');
  await rm(join(resources, 'default_app.asar'), { force: true });
  const app = join(resources, 'app');
  await mkdir(app, { recursive: true });
  await copyReleaseNotices(app, version);
  await cp('LICENSE', join(app, 'LICENSE'));
  // Pagoda runs only from app.asar. The app folder just keeps the licenses readable.
  const code = join(stage, 'code');
  await cp('dist', join(code, 'dist'), { recursive: true });
  // The window icon: Electron cannot read the Windows .ico file on Linux.
  if (!mac) await writeFile(join(code, 'dist/ui/orbit.png'), iconPng(256));
  await writeFile(join(code, 'package.json'), JSON.stringify({ name: 'orbit-desktop', productName: 'Orbit Desktop', version, main: 'dist/main/index.cjs' }));
  const integrity = await packApp(code, resources);
  if (mac) {
    const plist = join(appRoot, 'Contents', 'Info.plist');
    const icon = join(resources, 'orbit.icns');
    await writeFile(icon, orbitIcns());
    await rm(join(resources, 'electron.icns'), { force: true });
    // iconutil refuses a malformed icon file, which Finder would silently replace with a blank one.
    run('iconutil', ['--convert', 'iconset', '--output', join(stage, 'check.iconset'), icon]);
    for (const [key, value] of Object.entries({ CFBundleIdentifier: 'io.github.orcaonmars.orbit.desktop', CFBundleIconFile: 'orbit.icns',
      CFBundleName: 'Pagoda Desktop', CFBundleDisplayName: 'Pagoda Desktop', CFBundleShortVersionString: version, CFBundleVersion: version }))
      run('/usr/libexec/PlistBuddy', ['-c', 'Set :' + key + ' ' + value, plist]);
    // Electron's own entry covers only its default app, which is removed above.
    for (const command of ['Delete :ElectronAsarIntegrity', 'Add :ElectronAsarIntegrity dict', 'Add :ElectronAsarIntegrity:Resources/app.asar dict',
      'Add :ElectronAsarIntegrity:Resources/app.asar:algorithm string SHA256', 'Add :ElectronAsarIntegrity:Resources/app.asar:hash string ' + integrity])
      run('/usr/libexec/PlistBuddy', ['-c', command, plist]);
    // Changing the fuses breaks Electron's own signature, so this has to come before signing.
    await setFuses(appRoot);
    // Ad hoc signing restores local bundle integrity. This is not a Developer ID signature or notarization.
    run('codesign', ['--force', '--deep', '--sign', '-', appRoot]);
    run('codesign', ['--verify', '--deep', '--strict', appRoot]);
    const pkg = join(out, 'Pagoda-Desktop-' + version + '-' + process.arch + '.pkg');
    run('pkgbuild', ['--root', root, '--identifier', 'io.github.orcaonmars.orbit.desktop.pkg', '--version', version, '--install-location', '/', pkg]);
    const listing = execFileSync('pkgutil', ['--payload-files', pkg], { encoding: 'utf8' });
    for (const file of ['app.asar', 'orbit.icns'])
      if (!listing.includes('Pagoda Desktop.app/Contents/Resources/' + file)) throw new Error(file + ' missing from installer.');
  } else {
    await setFuses(join(runtime, 'electron'));
    const arch = process.arch === 'x64' ? 'amd64' : 'arm64';
    await mkdir(join(root, 'DEBIAN'));
    await writeFile(join(root, 'DEBIAN', 'control'), ['Package: orbit-desktop', 'Version: ' + version, 'Architecture: ' + arch,
      'Maintainer: Orcaonmars <338427511+orcaonmars@users.noreply.github.com>',
      'Depends: libgtk-3-0 | libgtk-3-0t64, libnss3, libgbm1, libasound2 | libasound2t64, libxss1, libxtst6, libdrm2, libxkbcommon0, libatspi2.0-0 | libatspi2.0-0t64',
      'Description: Pagoda Desktop chat and project workspace', ''].join('\n'));
    for (const size of [16, 24, 32, 48, 64, 128, 256]) {
      const folder = join(root, 'usr/share/icons/hicolor', size + 'x' + size, 'apps');
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, 'orbit-desktop.png'), iconPng(size));
    }
    const apps = join(root, 'usr/share/applications');
    await mkdir(apps, { recursive: true });
    await writeFile(join(apps, 'orbit-desktop.desktop'), '[Desktop Entry]\nType=Application\nName=Pagoda Desktop\nExec=/opt/orbit-desktop/electron\nIcon=orbit-desktop\nTerminal=false\nCategories=Utility;\n');
    const deb = join(out, 'pagoda-desktop_' + version + '_' + arch + '.deb');
    run('dpkg-deb', ['--root-owner-group', '--build', root, deb]);
    const extracted = join(stage, 'inspect');
    run('dpkg-deb', ['--extract', deb, extracted]);
    if (headerHash(join(extracted, 'opt/orbit-desktop/resources/app.asar')) !== integrity) throw new Error('app.asar changed while packaging.');
    await checkFuses(join(extracted, 'opt/orbit-desktop/electron'));
    await readFile(join(extracted, 'usr/share/icons/hicolor/256x256/apps/orbit-desktop.png'));
  }
} finally {
  await rm(stage, { recursive: true, force: true });
}
