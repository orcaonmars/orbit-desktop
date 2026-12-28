// Small style checks that the TypeScript compiler does not cover.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cssProblems } from './css-rules.mjs';

const roots = ['src', 'test', 'scripts'];
const problems = [];
async function walk(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await walk(path);
    else if (/\.(?:ts|tsx|mjs|css)$/.test(entry.name)) check(path, await readFile(path, 'utf8'));
  }
}
function check(path, text) {
  text.split('\n').forEach((line, index) => {
    const where = path + ':' + (index + 1);
    if (/\s+$/.test(line.replace(/\r$/, ''))) problems.push(where + ' trailing whitespace');
    if (/^\s*(?:debugger;|it\.only\(|describe\.only\()/.test(line)) problems.push(where + ' leftover debugging code');
    if (/[<]{7}|[>]{7}/.test(line) && /^(?:<{7}|>{7}|={7})/.test(line)) problems.push(where + ' merge conflict marker');
  });
  if (path.endsWith('.css')) checkCss(path, text);
}
function checkCss(path, text) {
  for (const { line, problem } of cssProblems(text)) problems.push(path + ':' + line + ' ' + problem);
}
/** A text over 120 characters is shown through <Note>, which keeps its first sentence and puts the rest under Details. */
async function checkLongTexts() {
  const path = 'src/ui/locales/en.ts';
  const ui = await Promise.all((await readdir('src/ui')).filter(name => name.endsWith('.tsx')).map(name => readFile(join('src/ui', name), 'utf8')));
  const code = ui.join('\n');
  (await readFile(path, 'utf8')).split('\n').forEach((line, index) => {
    const [, name, text] = /^export const (\w+) = "((?:[^"\\]|\\.)*)"/.exec(line) ?? [];
    // The help of the / menu opens as a document of its own.
    if (!name || text.length <= 120 || name.startsWith('command_help_')) return;
    const plain = code.replace(new RegExp('<Note\\b[^>]*>\\{uiText\\(en\\.' + name + '\\b', 'g'), '');
    if (new RegExp('\\ben\\.' + name + '\\b').test(plain)) problems.push(path + ':' + (index + 1) + ' text over 120 characters without Details');
  });
}
for (const root of roots) await walk(root);
await checkLongTexts();
if (problems.length) {
  process.stderr.write(problems.join('\n') + '\n');
  process.exit(1);
}
process.stdout.write('Checked style in ' + roots.join(', ') + '.\n');
