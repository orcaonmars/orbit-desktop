import { readFileSync, statSync } from 'node:fs';
import { parse, type DefaultTreeAdapterTypes as Tree } from 'parse5';
import { expect, it } from 'vitest';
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
  expect([...links].some(link => link.startsWith(repo + '/actions/workflows/windows-package.yml'))).toBe(true);
  for (const name of ['geist_variable.ttf', 'instrument_serif_regular.ttf', 'OFL-Geist.txt', 'OFL-InstrumentSerif.txt']) {
    expect(readFileSync('docs/site/fonts/' + name).equals(readFileSync('public/fonts/' + name))).toBe(true);
  }
});

it.each(['docs/index.html', 'docs/index.zh-CN.html'])('keeps releases primary and test builds separate in %s', file => {
  const page = text(file);
  expect(page).toContain('class="primary" href="' + repo + '/releases/latest"');
  expect(page).toContain('href="' + repo + '/blob/main/CONTRIBUTING.md"');
  expect(text('CONTRIBUTING.md')).toContain('[Windows test builds](' + repo + '/actions/workflows/windows-package.yml?query=branch%3Amain)');
  expect(statSync('.github/workflows/windows-package.yml').isFile()).toBe(true);
});

it('points the Chinese download page at the release and its verification steps', () => {
  const page = text('docs/index.zh-CN.html');
  expect(page).toContain('class="button" href="' + repo + '/releases/latest"');
  expect(page).toContain('href="' + repo + '/blob/main/SECURITY.md#verify-a-download"');
  expect(page).toContain('href="' + repo + '/blob/main/docs/CODE-SIGNING-POLICY.md"');
  expect(page).not.toContain('/actions/');
});

it('shows real screens, one primary action and no decoration', () => {
  expect(elements.some(node => node.tagName === 'video' || node.tagName === 'audio')).toBe(false);
  const shots = elements.filter(node => node.tagName === 'img' && attrs(node).get('src')!.startsWith('screenshots/'));
  expect(shots.length).toBeGreaterThanOrEqual(3);
  for (const shot of shots) expect(attrs(shot).get('alt')).toBeTruthy();
  expect(elements.filter(node => (attrs(node).get('class') ?? '').split(' ').includes('primary'))).toHaveLength(1);
  expect(text('docs/site/desktop.css')).not.toMatch(/gradient|box-shadow|text-shadow|blur\(/);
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
