import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { defaultDisplayStack, defaultUiStack } from '../src/preferences';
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

  it.each([
    ['Geist', defaultUiStack, 'geist_variable.ttf', '73894e0448cae90a92b6c2f8732b7bb9acb7b94c418bff559dad4a18e1de9659'],
    ['Instrument Serif', defaultDisplayStack, 'instrument_serif_regular.ttf', '498efd461f6ddfcb7a111bf9a565709d2085d48201d501ead960d93e84ffbb88'],
  ])('ships the matching %s face and license offline', (family, stack, file, sha) => {
    const directory = new URL('../public/fonts/', import.meta.url);
    const license = readFileSync(new URL('OFL-' + family.replace(' ', '') + '.txt', directory), 'utf8');
    expect(license).toContain(family + ' Project Authors');
    expect(license).toContain('SIL Open Font License, Version 1.1');
    expect(createHash('sha256').update(readFileSync(new URL(file, directory))).digest('hex')).toBe(sha);
    expect(css).toContain('url("/fonts/' + file + '")');
    expect(css).toContain(stack);
  });

  it('keeps the empty chat free of template suggestion cards', () => {
    const html = renderToStaticMarkup(<EmptyChat name="Long name" setPrompt={() => undefined} attach={() => undefined}/>);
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
