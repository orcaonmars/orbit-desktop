import { readFileSync, readdirSync } from 'node:fs';
import { expect, it } from 'vitest';
// @ts-expect-error A plain script without types.
import { cssProblems } from '../scripts/css-rules.mjs';

const problems = (css: string) => (cssProblems(css) as { line: number; problem: string }[]).map(({ line, problem }) => line + ' ' + problem);

it('accepts tokens, percentages and the layers inside one component', () => {
  expect(problems(`:root { --bg: #111315; --space-2: 8px; }
.a { padding:var(--space-2) 0; margin:0 auto; gap:calc(2 * var(--space-2)); font:400 var(--type-ui)/1.4 var(--ui-font); letter-spacing:.02em; }
.b { z-index:calc(var(--z-bar) - 1); transition:opacity 1s; background:var(--bg); width:12px; border:1px solid ButtonText; }
.c { z-index:2; mask:linear-gradient(#000, transparent); } /* padding:3px; */`)).toEqual(['4 color outside :root: mask: linear-gradient(#000, transparent)']);
});

it('names each value that belongs in a token, with its line', () => {
  expect(problems(`/* two
lines */
.a { padding:7px 0; row-gap:1rem; }
@media (width > 900px) {
  .b { margin-inline-start:-4px; font-size:.9rem;
    color:rgb(0 0 0 / 38%); }
}
:root { background:#fff; }
.c { transition:all .2s; z-index:40; font:600 1.2em/1 serif; }
.d { backdrop-filter:blur(4px); }
.e { font-size:11px; }
.f { font:600 var(--type-title)/1.2 var(--ui-font); }`)).toEqual([
    '3 spacing outside the --space scale: padding: 7px 0',
    '3 spacing outside the --space scale: row-gap: 1rem',
    '5 spacing outside the --space scale: margin-inline-start: -4px',
    '5 font size in rem or em: font-size: .9rem',
    '6 color outside :root: color: rgb(0 0 0 / 38%)',
    '8 color outside :root: background: #fff',
    '9 transition: all: transition: all .2s',
    '9 layer outside the --z scale: z-index: 40',
    '9 font size in rem or em: font: 600 1.2em/1 serif',
    '10 blur behind content: backdrop-filter: blur(4px)',
    '11 text smaller than 12 px: font-size: 11px',
    '12 title without its tracking, -.01em: font: 600 var(--type-title)/1.2 var(--ui-font)',
  ]);
});

it('widens digits only where whole numbers change or line up', () => {
  // Schibsted Grotesk also widens . , and : with its tabular digits, so a sentence would read "US$0 . 31".
  const users = readdirSync('src/ui').filter(file => file.endsWith('.css')).flatMap(file =>
    [...readFileSync('src/ui/' + file, 'utf8').matchAll(/([^{};]*)\{[^{}]*tabular-nums[^{}]*\}/g)].map(match => match[1]!.replace(/\/\*[^]*?\*\//g, '').trim().replace(/\s+/g, ' ')));
  expect(users.sort()).toEqual(['.context-ring', '.diff-counts', '.diff-line-number', '.drive-companion-count', '.find-count', '.fleet-group > h3 span', '.fleet-state > span', '.goal-time', '.photo-read', '.photo-thumb b,.photo-remove', '.todo-count', '.voice-toolbar time', '.work-step-number', '.working-tail']);
});

it('draws the mark of a disclosure in one place', () => {
  expect(problems(`details > summary { list-style:none; }
:where(details:not(.share-menu)) > summary::before { content:''; }
.a > summary { cursor:pointer; }
.a > summary::before { margin-inline-end:0; }
.b > summary { list-style:none; }
.b > summary::before { content:''; }
.b summary::marker { color:red; }`)).toEqual([
    '5 disclosure mark outside the one rule: list-style: none',
    "6 disclosure mark outside the one rule: content: ''",
    '7 disclosure mark outside the one rule: color: red',
  ]);
  // A drawn arrow is for menus, which open over the page. Everything that unfolds in place has the chevron.
  const menus = /className="[^"]*\b(?:thread-actions|message-menu|share-menu|mode-menu|profile-menu)\b/;
  const arrows = readdirSync('src/ui').filter(file => file.endsWith('.tsx')).flatMap(file =>
    [...readFileSync('src/ui/' + file, 'utf8').matchAll(/<details([^]*?)<summary([^]*?)<\/summary>/g)]
      .filter(match => /<Icon name="(?:down|right|up)"/.test(match[2]!) && !menus.test(match[1]!))
      .map(match => file + ': ' + match[2]!.trim().slice(0, 80)));
  expect(arrows).toEqual([]);
});

it('gives a field its look in one place', () => {
  expect(problems(`input:where(:not([type=checkbox])),select,textarea { border:1px solid var(--field-line); }
.a input { width:100%; min-height:40px; }
.b input { border:1px solid var(--line); }
.c :is(textarea,select) { background:var(--bg); }
.d input[type=checkbox] { border-radius:var(--radius-tiny); }
.e textarea { border:0; background:none; }
.f-input-row { border:1px solid var(--line); }`)).toEqual([
    '3 field look outside the one input rule: border: 1px solid var(--line)',
    '4 field look outside the one input rule: background: var(--bg)',
  ]);
});

it('keeps the accent for links, focus and progress', () => {
  expect(problems(`.text-link { color:var(--accent); }
.a:focus-visible { border-color:var(--accent); }
.todo-meter > span { background:var(--accent); }
.primary { background:var(--accent-fill); }
.b:hover { color:var(--accent); }
.c { border-inline-start:2px solid var(--accent); }
.d { background:color-mix(in srgb, var(--accent) 7%, var(--raised)); }`)).toEqual([
    '5 accent on something other than a link, focus or progress: color: var(--accent)',
    '6 accent on something other than a link, focus or progress: border-inline-start: 2px solid var(--accent)',
    '7 accent on something other than a link, focus or progress: background: color-mix(in srgb, var(--accent) 7%, var(--raised))',
  ]);
});
