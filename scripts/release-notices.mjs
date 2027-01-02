import { existsSync, readFileSync } from 'node:fs';
import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const start = '<!-- Written by scripts/licenses.mjs from package-lock.json. Change nothing between these lines. -->';
const end = '<!-- End of the written list. -->';
const row = /^\| `((?:@[\w-]+\/)?[\w-][\w.-]*)@([^`]+)\x60 \|/gm;

/** Every npm package the app needs at run time, with its place in node_modules. Type packages hold no code that ships, and links are Pagoda's own. */
export function shippedPackages(lock) {
  return Object.entries(lock.packages).flatMap(([path, entry]) => {
    if (!path.startsWith('node_modules/') || entry.dev || entry.devOptional || entry.link || !entry.version || !existsSync(join(path, 'package.json'))) return [];
    const { name, license } = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8'));
    return name.startsWith('@types/') || name === 'undici-types' ? [] : [{ path, name, version: entry.version, license: entry.license ?? license }];
  });
}

/** The shipped packages that no hand-written table names. */
export function otherPackages(text, packages) {
  const [before, rest] = text.split(start);
  const written = before + (rest?.split(end)[1] ?? '');
  const listed = new Set([...written.matchAll(row)].map(([, name, version]) => name + '@' + version));
  const rows = packages.map(({ name, version, license }) => [name + '@' + version, license]).filter(([key]) => !listed.has(key));
  return [...new Map(rows)].sort(([a], [b]) => a < b ? -1 : 1);
}

export function withOtherPackages(text, rows) {
  const list = [start, '', 'Every other npm package in the app:', '', '| Package | License |', '| --- | --- |',
    ...rows.map(([key, license]) => '| `' + key + '` | ' + license + ' |'), '', end].join('\n');
  const from = text.indexOf(start), to = text.indexOf(end);
  return from < 0 ? text.trimEnd() + '\n\n' + list + '\n' : text.slice(0, from) + list + text.slice(to + end.length);
}

// Resolve aliases and nested dependencies from the same locations the updater uses.
export function noticeRoot(name) {
  if (name === '@visulima/yaml' || name === 'sax') {
    const updater = createRequire(createRequire(import.meta.url).resolve('electron-updater'));
    if (name === 'sax') return dirname(createRequire(updater.resolve('builder-util-runtime')).resolve('sax/package.json'));
    return dirname(updater.resolve('js-yaml/package.json'));
  }
  // The app has docx's own copy. The one at the top is an older version that only build tools use.
  if (name === 'nanoid') return join('node_modules', 'docx', 'node_modules', name);
  return join('node_modules', name);
}

export async function copyReleaseNotices(app, version) {
  if (version === '0.1.0') return;
  const source = await readFile('THIRD_PARTY_NOTICES.md', 'utf8');
  await writeFile(join(app, 'THIRD_PARTY_NOTICES.md'), source);
  const licenseRoot = join(app, 'licenses');
  const places = new Map(shippedPackages(JSON.parse(await readFile('package-lock.json', 'utf8'))).map(item => [item.name + '@' + item.version, item.path]));
  // A few packages ship in two versions. The second one gets its version in the folder name.
  const folders = new Map();
  for (const [, name, version] of source.matchAll(row)) folders.set(folders.has(name) ? name + '@' + version : name, { name, version });
  await Promise.all([...folders].map(async ([folder, { name, version }]) => {
    const root = places.get(name + '@' + version) ?? noticeRoot(name);
    const licenses = (await readdir(root, { withFileTypes: true })).filter(entry =>
      entry.isFile() && /^licen[cs]e(?:[.-].*)?$/i.test(entry.name));
    const destination = join(licenseRoot, folder);
    await mkdir(destination, { recursive: true });
    if (!licenses.length && (name === 'remark-math' || name === 'rehype-katex')) {
      await cp(join('third-party', 'licenses', 'remark-math.txt'), join(destination, 'LICENSE'));
    } else if (!licenses.length && name === 'lazy-val') {
      // This package declares MIT without a separate file. Its author also publishes the updater.
      await cp(join('node_modules', 'electron-updater', 'LICENSE'), join(destination, 'LICENSE'));
    } else if (!licenses.length && name === 'qrcode-generator') {
      await cp(join('third-party', 'licenses', 'qrcode-generator.txt'), join(destination, 'LICENSE'));
    } else if (name === '@fontsource/commit-mono') {
      // The package leaves out the copyright line, so this is the font's own license file.
      await cp(join('third-party', 'licenses', 'commit-mono.txt'), join(destination, 'LICENSE'));
    } else {
      if (!licenses.length) throw new Error('No license file was found for ' + name + '.');
      for (const license of licenses) await cp(join(root, license.name), join(destination, license.name));
    }
    // Mermaid's packages list the code they adapted from other projects in this file.
    await cp(join(root, 'THIRD_PARTY_NOTICES'), join(destination, 'THIRD_PARTY_NOTICES'))
      .catch(error => { if (error.code !== 'ENOENT') throw error; });
  }));
  // Code that other people sent to Pagoda before it moved to AGPL-3.0.
  await cp(join('third-party', 'licenses', 'apache-2.0.txt'), join(licenseRoot, 'orbit-contributions', 'LICENSE'));
  await cp(join('third-party', 'licenses', 'katex-fonts.txt'), join(licenseRoot, 'katex', 'LICENSE-FONTS'));
  await cp(join('third-party', 'licenses', 'pdf-character-maps.txt'), join(licenseRoot, 'unpdf', 'LICENSE-CHARACTER-MAPS'));
  await cp(join('node_modules', 'unpdf', 'dist', 'licenses'), join(licenseRoot, 'unpdf', 'bundled'), { recursive: true });
}
