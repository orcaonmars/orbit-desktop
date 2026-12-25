import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const doc = readFileSync('docs/DESIGN.md', 'utf8').replace(/\r\n/g, '\n');
const css = readFileSync('src/ui/theme.css', 'utf8').replace(/\r\n/g, '\n');

/** The custom properties of the first rule with exactly this selector. */
const tokens = (selector: string) => {
  const start = css.indexOf('\n' + selector + ' {');
  expect(start, selector).toBeGreaterThan(-1);
  const body = css.slice(start, css.indexOf('\n}', start));
  return Object.fromEntries([...body.matchAll(/^\s*--([\w-]+):\s*([^;]+);/gm)].map(match => [match[1]!, match[2]!.trim()]));
};
const night = tokens(':root'), paper = tokens(':root[data-theme=light]'), midnight = tokens(':root[data-theme=midnight]');

/** One entry of the shared token list, up to the next entry. */
const entry = (name: string) => {
  const list = doc.slice(doc.indexOf('## Shared tokens'), doc.indexOf('## The scale'));
  const found = new RegExp('^' + name + '[^]*?(?=^\\S|(?![^]))', 'm').exec(list)?.[0];
  expect(found, name).toBeTruthy();
  return found!;
};
const names: Record<string, string[]> = { surface2: ['surface-2'], bubble: ['bubble'], textReading: ['text-reading'], fieldLine: ['field-line'] };
/** "surface2 and bubble #272B30" gives both names the color. */
const colors = (text: string) => [...text.matchAll(/([a-zA-Z\d/ ]+?)\s(#[\dA-F]{6})/g)].flatMap(match =>
  match[1]!.trim().split(/\/| and /).flatMap(name => (names[name.trim()] ?? [name.trim()]).map(token => [token, match[2]!] as const)));

it.each([['Night', night, 12], ['Paper', paper, 12], ['Midnight', midnight, 6]] as const)('lists the %s colors that the app uses', (name, theme, least) => {
  const listed = colors(entry(name)).filter(([token]) => token !== 'scrim');
  expect(listed.length).toBeGreaterThanOrEqual(least);
  for (const [token, color] of listed) expect(theme[token], name + ' ' + token).toBe(color);
});

it('lists the state colors and the accent that the app uses', () => {
  for (const state of ['negative', 'positive', 'warning']) {
    const pair = new RegExp(state + '[^#]*(#[\\dA-F]{6}) / (#[\\dA-F]{6})', 'i').exec(entry('State'))!;
    expect([night[state], paper[state]], state).toEqual([pair[1], pair[2]]);
  }
  const accent = [...entry('Accent').matchAll(/#[\dA-F]{6}/g)].map(match => match[0]);
  expect(accent).toEqual([night.accent, '#FFD36B', night['on-accent'], paper.accent, paper['accent-fill'], paper['accent-edge'], paper['on-accent']]);
});

it('gives the sizes that the app uses', () => {
  const role = (name: string) => doc.split('\n').find(line => line.startsWith('| ' + name + ' |'))!;
  const sizes = (prefix: string) => Object.entries(night).filter(([name, value]) => name.startsWith(prefix) && value.endsWith('px')).map(([, value]) => parseInt(value));
  const numbers = (text: string) => [...text.matchAll(/\d+/g)].map(match => Number(match[0]));
  expect(numbers(/`--type-\*`: ([^.]*)/.exec(role('Type'))![1]!.replace(/, and no size.*/, ''))).toEqual(sizes('type-'));
  expect(numbers(/: ([\d, ]+) px/.exec(role('Space'))![1]!)).toEqual(sizes('space-').filter(size => size !== 2));
  expect(numbers(/: ([\d, ]+) px/.exec(role('Shape'))![1]!)).toEqual(sizes('radius-').filter(size => size !== 999));
  for (const match of role('Depth').matchAll(/`--([\w-]+)` (#[\dA-F]{6})/g)) expect(night[match[1]!], match[1]).toBe(match[2]);
  for (const match of doc.matchAll(/--(z-[a-z]+) (\d+)/g)) expect(night[match[1]!], match[1]).toBe(match[2]);
  for (const match of entry('Motion').matchAll(/\b(tap|enter|panel|cycle|follow) (\d+)/g)) expect(night['motion-' + match[1]], match[1]).toBe(match[2] + 'ms');
});

it('describes only the current look', () => {
  expect(doc).not.toMatch(/sea-green|Geist|#16181A|composer shadow/i);
});
