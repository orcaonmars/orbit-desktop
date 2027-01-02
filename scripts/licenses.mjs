import { readFile, writeFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { otherPackages, shippedPackages, withOtherPackages } from './release-notices.mjs';

const allowed = /^(?:MIT|Apache-2\.0|BSD-(?:2|3)-Clause|ISC)$/;
// Test tools that never ship, each allowed by name with its license. Everything else must match the list above.
const testOnly = new Map([['axe-core', 'MPL-2.0']]);
// Fonts that ship, each allowed by name with its license.
const fonts = new Map([['@fontsource-variable/schibsted-grotesk', 'OFL-1.1'], ['@fontsource/commit-mono', 'OFL-1.1']]);
// Packages whose license field needs a closer look, each allowed by name with that exact field:
// dompurify offers a choice and Pagoda takes Apache-2.0; 0BSD is the BSD license without the notice rule.
const checked = new Map([['dompurify', '(MPL-2.0 OR Apache-2.0)'], ['tslib', '0BSD']]);
const lock = JSON.parse(await readFile('package-lock.json', 'utf8'));
const dependencies = new Map();
const rejected = [];
async function findAddon(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && await findAddon(join(dir, entry.name))) return true;
    if (entry.isFile() && /\.node$/i.test(entry.name)) return true;
  }
  return false;
}
for (const [path, pkg] of Object.entries(lock.packages)) {
  if (!path) continue;
  try {
    const installed = JSON.parse(await readFile(join(path, 'package.json'), 'utf8'));
    const license = installed.license ?? pkg.license ?? '';
    const key = installed.name + '@' + pkg.version;
    const test = pkg.dev === true && testOnly.get(installed.name) === license;
    if (!allowed.test(license) && !test && fonts.get(installed.name) !== license && checked.get(installed.name) !== license) rejected.push(key + ' (' + license + ')');
    dependencies.set(key, license);
  } catch (error) {
    if (error.code !== 'ENOENT' || !pkg.optional) throw error;
  }
}
if (await findAddon('node_modules')) rejected.push('Native Node module present');
if (rejected.length) throw new Error('Dependency policy rejected: ' + rejected.join(', '));
const contents = ['# Third-party packages', '', 'Installed Windows npm dependencies. Exact versions come from package-lock.json.', '', '| npm package | License |', '| --- | --- |',
  ...[...dependencies].sort(([a], [b]) => a.localeCompare(b)).map(([key, license]) => '| `' + key + '` | ' + license + ' |'), ''].join('\n');
await writeFile('THIRD_PARTY.md', contents);
const notices = (await readFile('THIRD_PARTY_NOTICES.md', 'utf8')).replaceAll('\r\n', '\n');
await writeFile('THIRD_PARTY_NOTICES.md', withOtherPackages(notices, otherPackages(notices, shippedPackages(lock))));
process.stdout.write('Audited ' + dependencies.size + ' installed npm package versions.\n');
