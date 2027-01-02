import asar from '@electron/asar';
import { flipFuses, FuseState, FuseV1Options, FuseVersion, getCurrentFuseWire } from '@electron/fuses';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

/** The Electron switches set in every package. scripts/check-package.mjs reads them back from the finished app. */
export const fuses = {
  RunAsNode: false,
  EnableCookieEncryption: true,
  EnableNodeOptionsEnvironmentVariable: false,
  EnableNodeCliInspectArguments: false,
  EnableEmbeddedAsarIntegrityValidation: true,
  OnlyLoadAppFromAsar: true,
};

export async function setFuses(app) {
  await flipFuses(app, { version: FuseVersion.V1,
    ...Object.fromEntries(Object.entries(fuses).map(([name, on]) => [FuseV1Options[name], on])) });
  await checkFuses(app);
}

/** Throws unless the binary on disk holds exactly the expected value of every fuse. */
export async function checkFuses(app) {
  const wire = await getCurrentFuseWire(app);
  if (wire.version !== FuseVersion.V1) throw new Error('Unexpected Electron fuse version: ' + wire.version);
  const wrong = Object.entries(fuses).filter(([name, on]) => wire[FuseV1Options[name]] !== (on ? FuseState.ENABLE : FuseState.DISABLE));
  if (wrong.length) throw new Error('Wrong Electron fuses: ' + wrong.map(([name, on]) => name + ' should be ' + (on ? 'on' : 'off')).join(', '));
}

/** Writes app.asar and returns the header hash that Electron compares with the copy kept in the app itself. */
export async function packApp(source, resources) {
  const archive = join(resources, 'app.asar');
  // Windows can't start a program inside the archive, so Pagoda's helpers go to app.asar.unpacked.
  await asar.createPackageWithOptions(source, archive, { unpack: '*.exe' });
  return headerHash(archive);
}

export function headerHash(archive) {
  asar.uncache(archive);
  return createHash('sha256').update(asar.getRawHeader(archive).headerString).digest('hex');
}
