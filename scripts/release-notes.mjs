import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

/** Fill in the release notes. Every file in the checksum list must be named, and nothing may stay unfilled. */
export function releaseNotes(template, { version, signing, checksums }) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Use a version such as 1.2.3.');
  if (signing !== 'signed' && signing !== 'unsigned') throw new Error('Say whether the installer is signed.');
  const rows = checksums.trim().split(/\r?\n/);
  const names = rows.map(row => /^[a-f0-9]{64}  ([\w.-]+)$/.exec(row)?.[1]);
  if (names.some(name => !name)) throw new Error('The checksum list is not readable.');
  for (const name of [`Orbit-Setup-${version}-x64.exe`, `Orbit-Portable-${version}-x64.zip`, `orbit-desktop_${version}_amd64.deb`])
    if (!names.includes(name)) throw new Error('No checksum for ' + name);
  const values = {
    VERSION: version,
    SIGNING: signing === 'signed' ? 'The Windows installer is signed by Orcaonmars.' : "The Windows installer isn't signed, so Windows may warn before it runs.",
    SHA256SUMS: rows.join('\n'),
  };
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    if (!Object.hasOwn(values, key)) throw new Error('Unknown field in the release notes: ' + key);
    return values[key];
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [version, signing, checksums] = process.argv.slice(2);
  const template = await readFile(new URL('../.github/release-notes-template.md', import.meta.url), 'utf8');
  process.stdout.write(releaseNotes(template, { version, signing, checksums: await readFile(checksums, 'utf8') }));
}
