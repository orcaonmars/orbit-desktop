// Ed25519 public key, base64 SPKI. Only a reviewed app build can change this trust root.
export const publicUpdateKey = 'MCowBQYDK2VwAyEAd0B2lCa8YhFs7q29UFtGBec1m4qwejVVO6Homokd7ss=';

type Manifest = { version: string; name: string; sha512: string; size: number; releaseDate: string };

// Canonical UTF-8 bytes shared by the release signer and the installed updater.
// The provider adds the tag and release notes after parsing the YAML.
export function updateManifest({ version, name, sha512, size, releaseDate }: Manifest) {
  return [
    'version: ' + version,
    'files:',
    '  - url: ' + name,
    '    sha512: ' + sha512,
    '    size: ' + size,
    'path: ' + name,
    'sha512: ' + sha512,
    "releaseDate: '" + releaseDate + "'",
    '',
  ].join('\n');
}
