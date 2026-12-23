import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = fileURLToPath(new URL('../dist/ui/', import.meta.url));
const entries = await readdir(directory, { recursive: true, withFileTypes: true });
const scripts = await Promise.all(entries.filter(entry => entry.isFile() && entry.name.endsWith('.js')).map(async entry => ({
  name: entry.name,
  size: (await stat(join(entry.parentPath, entry.name))).size,
})));
scripts.sort((left, right) => right.size - left.size || left.name.localeCompare(right.name));
if (!scripts.length) throw new Error('No JavaScript bundles were emitted in dist/ui.');

const limit = 500_000;
for (const script of scripts.slice(0, 5)) console.log(script.name + '  ' + script.size.toLocaleString('en-US') + ' bytes');
const oversized = scripts.filter(script => script.size > limit);
if (oversized.length) throw new Error('Renderer JavaScript exceeds 500 kB: ' + oversized.map(script => script.name).join(', '));

// Geist is the only interface typeface. KaTeX brings its own faces for formulas.
const fonts = entries.filter(entry => entry.isFile() && /\.(?:ttf|otf|ttc|woff2?)$/i.test(entry.name)).map(entry => entry.name);
const extra = fonts.filter(name => name !== 'geist_variable.ttf' && !name.startsWith('KaTeX_'));
if (extra.length || !fonts.includes('geist_variable.ttf')) throw new Error('Geist must be the only interface font in dist/ui. Found: ' + (extra.join(', ') || 'no Geist'));
