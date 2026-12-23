import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { parse, type DefaultTreeAdapterTypes as Tree } from 'parse5';
import { expect, it } from 'vitest';
import { updateInterval } from '../src/main/updates';
import { presets, recommendedOllamaModel } from '../src/shared';

const repo = 'https://github.com/orcaonmars/orbit-desktop';
const text = (file: string) => readFileSync(file, 'utf8');
const html = text('docs/index.html');
const errors: string[] = [];
const elements: Tree.Element[] = [];
function collect(node: Tree.Node) {
  if ('tagName' in node) elements.push(node);
  if ('childNodes' in node) node.childNodes.forEach(collect);
}
collect(parse(html, { onParseError: error => errors.push(error.code) }));
const attrs = (node: Tree.Element) => new Map(node.attrs.map(({ name, value }) => [name, value]));

it('ships an offline project page with relative assets and working section links', () => {
  expect(errors).toEqual([]);
  const ids = elements.map(node => attrs(node).get('id')).filter(Boolean);
  expect(new Set(ids).size).toBe(ids.length);
  expect(elements.some(node => node.tagName === 'script')).toBe(false);
  const links = new Set<string>();
  for (const node of elements) {
    const values = attrs(node);
    if (node.tagName === 'img') expect(values.has('alt')).toBe(true);
    for (const field of ['href', 'src', 'poster']) {
      const path = values.get(field);
      if (!path) continue;
      if (node.tagName === 'a' && path.startsWith('https://')) {
        links.add(path);
        if (path.startsWith(repo + '/blob/main/')) {
          expect(statSync(path.slice((repo + '/blob/main/').length).split('#')[0]).isFile()).toBe(true);
        }
      } else if (path.startsWith('#')) expect(ids).toContain(path.slice(1));
      else {
        expect(path).not.toMatch(/^(?:\/|\w+:)|\.\./);
        expect(statSync('docs/' + path).size).toBeGreaterThan(0);
      }
    }
  }
  expect(links.has(repo + '/releases/latest')).toBe(true);
  expect(links.has(repo + '/blob/main/docs/CODE-SIGNING-POLICY.md')).toBe(true);
  expect([...links].some(link => link.startsWith(repo + '/actions/workflows/windows-package.yml'))).toBe(true);
  for (const name of ['geist_variable.ttf', 'OFL-Geist.txt']) {
    expect(readFileSync('docs/site/fonts/' + name).equals(readFileSync('public/fonts/' + name))).toBe(true);
  }
  // Only this page still uses the serif, so it keeps its own copy and license.
  expect(createHash('sha256').update(readFileSync('docs/site/fonts/instrument_serif_regular.ttf')).digest('hex'))
    .toBe('498efd461f6ddfcb7a111bf9a565709d2085d48201d501ead960d93e84ffbb88');
  const license = text('docs/site/fonts/OFL-InstrumentSerif.txt');
  expect(license).toContain('Instrument Serif Project Authors');
  expect(license).toContain('SIL Open Font License, Version 1.1');
});

it('shows real screens, one primary action and no decoration', () => {
  expect(elements.some(node => node.tagName === 'video' || node.tagName === 'audio')).toBe(false);
  const shots = elements.filter(node => node.tagName === 'img' && attrs(node).get('src')!.startsWith('screenshots/'));
  expect(shots.length).toBeGreaterThanOrEqual(3);
  for (const shot of shots) expect(attrs(shot).get('alt')).toBeTruthy();
  expect(elements.filter(node => (attrs(node).get('class') ?? '').split(' ').includes('primary'))).toHaveLength(1);
  expect(text('docs/site/desktop.css')).not.toMatch(/gradient|box-shadow|text-shadow|blur\(/);
});

it('links the code signing policy, and the policy names what Orbit does by itself', () => {
  for (const file of ['README.md', 'README.zh-CN.md']) expect(text(file)).toContain('](docs/CODE-SIGNING-POLICY.md)');
  const policy = text('docs/CODE-SIGNING-POLICY.md');
  for (const role of ['Authors', 'Reviewers', 'Approvers']) expect(policy).toContain(`| ${role} | [Orcaonmars](https://github.com/orcaonmars) |`);
  expect(policy).toContain('Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org)');
  expect(updateInterval).toBe(4 * 60 * 60_000);
  expect(policy).toContain('every four hours');
});

it('describes the built-in connections and the actual local download', () => {
  const guide = text('docs/PROVIDERS.md');
  for (const key of ['openai', 'anthropic', 'google', 'openrouter', 'ollama', 'lmstudio'] as const) {
    expect(html).toContain(presets[key].label);
    expect(guide).toContain(presets[key].label);
  }
  expect(text('docs/OLLAMA.md')).toContain(recommendedOllamaModel);
  expect(text('docs/PAIRING.md')).toContain('Allow fleet access');
  expect(text('docs/FAQ.md')).toContain('PAIRING.md');
});
