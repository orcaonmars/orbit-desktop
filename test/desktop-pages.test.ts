import { readFileSync, readdirSync, statSync } from 'node:fs';
import { parse, type DefaultTreeAdapterTypes as Tree } from 'parse5';
import { expect, it } from 'vitest';
import * as en from '../src/ui/locales/en';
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
  // Downloads come from releases, never from test builds.
  expect([...links].filter(link => link.includes('/actions/'))).toEqual([]);
  // One typeface, like the app.
  expect(readdirSync('docs/site/fonts').sort()).toEqual(['OFL-SchibstedGrotesk.txt', 'schibsted_grotesk_variable.ttf']);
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

it('uses the colors of the app in the dark theme', () => {
  const night = text('src/ui/theme.css').split('\n:root {')[1].split('\n}')[0], page = text('docs/site/desktop.css');
  const token = (css: string, name: string) => new RegExp('--' + name + ':\\s*(#[0-9a-f]{6})', 'i').exec(css)?.[1].toLowerCase();
  for (const name of ['bg', 'text', 'muted', 'line', 'field-line', 'accent', 'on-accent']) {
    expect(token(page, name), name).toMatch(/^#/);
    expect(token(page, name), name).toBe(token(night, name));
  }
  expect(readdirSync('docs/site').sort()).toEqual(['apple-touch-icon.png', 'desktop.css', 'favicon.ico', 'fonts',
    'icon-192.png', 'icon-512.png', 'icon-mask.png', 'icon.svg', 'manifest.webmanifest', 'mark.svg']);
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
  expect(en.allow_fleet_access).toBe('Allow Fleet access');
  expect(text('docs/PAIRING.md')).toContain('**' + en.allow_fleet_access + '**');
  expect(text('docs/FAQ.md')).toContain('PAIRING.md');
});

it('names the same Fleet controls in the guide and the app', () => {
  expect(en.use_in_fleet).toBe('Use in Fleet');
  expect(text('README.md')).toContain('**Follow on phone**');
  expect(text('README.zh-CN.md')).toContain('**在手机上跟进**');
  expect(text('docs/USER-GUIDE.md')).toContain('**Settings → ' + en.fleet_keys + '**');
  expect(en.each_run_starts_an_ordinary_fleet_task_with_the).toContain('Fleet task');
});

it('links the phone settings and keeps the verification commands in the fact sheet current', () => {
  const faq = text('docs/FAQ.md');
  for (const path of ['Never auto sleeping apps', 'Orbit > Battery > Unrestricted', 'Permissions > Background autostart', 'Orbit > No restrictions']) {
    expect(faq).toContain(path);
  }
  const facts = text('docs/launch/FACTS.md');
  for (const command of ['Get-FileHash <file>', 'sha256sum <file>', 'gh attestation verify <file> -R orcaonmars/orbit-desktop']) {
    expect(facts).toContain(command);
    expect(text('.github/release-notes-template.md')).toContain(command);
  }
});

it('keeps the pictures light, at one size and without notes about who made them', () => {
  const png = (file: string) => {
    const data = readFileSync(file), kinds: string[] = [];
    for (let at = 8; at < data.length; at += 12 + data.readUInt32BE(at)) kinds.push(data.toString('latin1', at + 4, at + 8));
    return { width: data.readUInt32BE(16), height: data.readUInt32BE(20), kinds: [...new Set(kinds)] };
  };
  const folder = 'docs/screenshots/showcase/', names = readdirSync(folder);
  expect(names.sort()).toEqual(['chat', 'fleet-review', 'fleet-tasks', 'fleet', 'goal-plan', 'light', 'receipts', 'settings', 'snip', 'usage'].map(name => name + '.png').sort());
  const files = [...names.map(name => folder + name), 'docs/screenshots/dark/setup.png', 'docs/brand/social-preview.png', 'docs/brand/photo-fares.png', 'docs/media/fleet-run.png'];
  for (const file of files) {
    const { width, height, kinds } = png(file);
    expect(kinds.filter(kind => !['IHDR', 'sRGB', 'IDAT', 'IEND'].includes(kind)), file).toEqual([]);
    if (file.startsWith(folder) && !file.endsWith('snip.png')) expect([width, height], file).toEqual([2560, 1600]);
    expect(statSync(file).size, file).toBeLessThanOrEqual(file.endsWith('/fleet.png') ? 500_000 : 400_000);
  }
  expect(png('docs/brand/social-preview.png')).toMatchObject({ width: 1280, height: 640 });
  expect(png('docs/media/fleet-run.png')).toMatchObject({ width: 1920, height: 1200 });
  expect(statSync('docs/media/fleet-run.gif').size).toBeLessThanOrEqual(5_000_000);
  expect(statSync('docs/media/fleet-run.mp4').size).toBeLessThanOrEqual(10_000_000);
  expect(statSync('docs/brand/photo-fares.gif').size).toBeLessThanOrEqual(1_000_000);
});
