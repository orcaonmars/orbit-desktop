import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { publicUpdateKey, updateManifest } from '../src/main/update-manifest.mts';

// Pagoda checks its own signature on the manifest, because the installer may be unsigned. The last line says
// so outright, so a later updater that insists on a Windows publisher can't leave people without updates.
export const updateConfig = [
  'provider: github',
  'owner: orcaonmars',
  'repo: orbit-desktop',
  'updaterCacheDirName: orbit-desktop-updater',
  'verifyUpdateCodeSignature: false',
  '',
].join('\n');

export function installerName(version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Expected a stable desktop version.');
  return 'Pagoda-Setup-' + version + '-x64.exe';
}

export function signingKey(encoded, pin = publicUpdateKey) {
  if (!encoded) throw new Error('Set ORBIT_UPDATE_PRIVATE_KEY for the signing step.');
  let key;
  try {
    const der = Buffer.from(encoded, 'base64');
    try {
      if (der.toString('base64') !== encoded) throw new Error();
      key = createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
    } finally { der.fill(0); }
  } catch { throw new Error('Expected a base64 PKCS#8 update signing key.'); }
  const actual = createPublicKey(key).export({ type: 'spki', format: 'der' });
  if (key.asymmetricKeyType !== 'ed25519' || actual.toString('base64') !== pin) {
    throw new Error('The signing key does not match the update key in Pagoda Desktop.');
  }
  return key;
}

/** Ordinary package checks can build unsigned fixtures. Installed apps refuse them. */
export async function writeUpdateFeed(directory, version, key) {
  const name = installerName(version);
  const path = join(directory, name);
  const { size } = await stat(path);
  const hash = createHash('sha512');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  const sha512 = hash.digest('base64');
  const manifest = updateManifest({ version, name, size, sha512, releaseDate: new Date().toISOString() });
  const signature = key ? 'orbitSignature: ' + sign(null, Buffer.from(manifest), key).toString('base64') + '\n' : '';
  await writeFile(join(directory, 'latest.yml'), manifest + signature);
}
