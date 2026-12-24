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

// The interface face, in two character ranges, and the code face. KaTeX brings its own faces for formulas.
const own = ['schibsted-grotesk-latin-wght-normal', 'schibsted-grotesk-latin-ext-wght-normal', 'commit-mono-latin-400-normal'];
const fonts = entries.filter(entry => entry.isFile() && /\.(?:ttf|otf|ttc|woff2?)$/i.test(entry.name)).map(entry => entry.name)
  .filter(name => !name.startsWith('KaTeX_'));
const missing = own.filter(name => !fonts.some(font => font.startsWith(name + '-')));
if (missing.length || fonts.length !== own.length) {
  throw new Error('dist/ui must hold only the fonts ' + own.join(', ') + '. Found: ' + (fonts.join(', ') || 'none'));
}
