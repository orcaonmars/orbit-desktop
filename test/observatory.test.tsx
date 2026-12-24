import { readdirSync, readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { defaultCodeStack, defaultUiStack } from '../src/preferences';
import { EmptyChat } from '../src/ui/empty-chat';
import { Icon, ThoughtLine } from '../src/ui/visuals';

const css = readFileSync(new URL('../src/ui/theme.css', import.meta.url), 'utf8');

describe('Observatory', () => {
  it('defines the scale once and resolves all of its references', () => {
    const tokens = css.match(/--(?:space|type|radius|motion)-[a-z0-9-]+(?=:)/g) ?? [];
    expect(tokens).toEqual(expect.arrayContaining(['--space-4', '--type-heading', '--radius-card', '--motion-follow']));
    expect(new Set(tokens).size).toBe(tokens.length);
    for (const [, token] of css.matchAll(/var\((--(?:space|type|radius|motion)-[a-z0-9-]+)/g)) {
      expect(tokens).toContain(token);
    }
  });

  it('bundles Schibsted Grotesk and Commit Mono with their licenses', () => {
    for (const [, file] of css.matchAll(/src:url\("(@fontsource[^"]+)"\)/g)) {
      expect(readFileSync(new URL('../node_modules/' + file, import.meta.url)).toString('latin1', 0, 4)).toBe('wOF2');
    }
    for (const [file, author] of [['node_modules/@fontsource-variable/schibsted-grotesk/LICENSE', 'Schibsted-Grotesk Project Authors'],
      ['third-party/licenses/commit-mono.txt', 'Eigil Nikolajsen']] as const) {
      const license = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
      expect(license).toContain(author);
      expect(license).toContain('SIL Open Font License, Version 1.1');
    }
    expect(css).toContain('--ui-font: ' + defaultUiStack + ';');
    expect(css).toContain('--code-font: ' + defaultCodeStack + ';');
    expect(defaultUiStack).toMatch(/^"Schibsted Grotesk", "Segoe UI Variable Text"/);
    expect(defaultCodeStack).toMatch(/^"Commit Mono"/);
  });

  it('uses Schibsted Grotesk and Commit Mono only: no serif in the interface or its package', () => {
    // scripts/check-bundle.mjs checks the built files too.
    const ui = new URL('../src/ui/', import.meta.url);
    const sheets = readdirSync(ui, { recursive: true, encoding: 'utf8' }).filter(name => name.endsWith('.css'));
    expect(sheets).toContain('theme.css');
    const all = sheets.map(name => readFileSync(new URL(name.replaceAll('\\', '/'), ui), 'utf8')).join('\n');
    // The owner can still choose a serif for reading answers in Settings. It is a system font and off by default.
    const choice = ':root[data-reading-font=serif] .answer .markdown { font-family: "Sitka Text", Georgia, serif; }';
    expect(all.split(choice)).toHaveLength(2);
    const rest = all.replace(choice, '');
    expect(rest.match(/@font-face \{\s*font-family:"[^"]+"/g)?.map(face => face.split('"')[1])).toEqual(['Schibsted Grotesk', 'Schibsted Grotesk', 'Commit Mono']);
    for (const text of [rest, defaultUiStack]) {
      expect(text.replaceAll('sans-serif', '')).not.toMatch(/serif|sitka|georgia|cambria|times new roman|--display-font/i);
    }
  });

  it.each([
    ['theme.css', '.welcome h1'], ['theme.css', '.page-heading h1'], ['theme.css', '.onboard-heading h1'],
    ['theme.css', '.fleet-empty h2'], ['theme.css', '.fleet-plan-summary strong'],
    ['relay-review.css', '.relay-dialog h2'], ['photo-batch-review.css', '.photo-review-dialog h2'],
  ])('sets %s %s in the interface face at 600', (file, selector) => {
    const sheet = readFileSync(new URL('../src/ui/' + file, import.meta.url), 'utf8');
    const rule = sheet.split('\n').find(line => line.startsWith(selector + ' {'));
    expect(rule).toMatch(/font:600 var\(--type-(?:heading|number)\)\/[\d.]+ var\(--ui-font\)/);
  });

  it('keeps the empty chat free of template suggestion cards', () => {
    const html = renderToStaticMarkup(<EmptyChat model="A long model name" setPrompt={() => undefined} attach={() => undefined}/>);
    expect(html).not.toContain('class="horizon"');
    expect(html).not.toContain('class="starter"');
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toContain('Drop screenshots or files anywhere');
  });

  it('does not repeat the assistant mark on a thinking disclosure', () => {
    const html = renderToStaticMarkup(<ThoughtLine text="Study the table" milliseconds={4500}/>);
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('class="mark"');
    for (const name of ['controls', 'fleet'] as const) {
      expect(renderToStaticMarkup(<Icon name={name}/>)).toContain('stroke-width="1.75"');
    }
  });
});
