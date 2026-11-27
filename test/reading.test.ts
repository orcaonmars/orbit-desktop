import { createElement } from 'react';
import { PassThrough } from 'node:stream';
import { renderToPipeableStream } from 'react-dom/server';
import { expect, it } from 'vitest';
import { horizonPosition, greeting } from '../src/ui/horizon';
import { toCsv } from '../src/ui/csv';
import { RenderMessage } from '../src/ui/visuals';

const time = (h: number, m: number) => new Date(2026, 10, 21, h, m);
it.each([
  [5, 59, 316, 65, true], [6, 0, 4, 65, false], [12, 0, 160, 4, false],
  [17, 59, 316, 65, false], [18, 0, 4, 65, true], [0, 0, 160, 4, true],
])('positions the horizon at %i:%i', (hour, minute, x, y, moon) => {
  const actual = horizonPosition(time(hour, minute));
  expect(actual.x).toBeCloseTo(x, 0);
  expect(actual.y).toBeCloseTo(y, 0);
  expect(actual.moon).toBe(moon);
});

it('uses the first name in the day but keeps the late greeting short', () => {
  expect(greeting(time(5, 0), 'Sam Kim')).toBe('Good morning, Sam');
  expect(greeting(time(12, 0), ' Sam ')).toBe('Good afternoon, Sam');
  expect(greeting(time(18, 0))).toBe('Good evening');
  expect(greeting(time(23, 0), 'Sam')).toBe('Still up?');
});

it('quotes commas, quotes and line breaks, and uses flattened cell text', () => {
  const rows = [
    { cells: ['first, second', '"word"', 'one\ntwo', ''].map(textContent => ({ textContent })) },
    { cells: [
      { textContent: 'inline code', innerHTML: '<code>inline code</code>' },
      { textContent: 'link text', innerHTML: '<a href="#">link text</a>' },
      { textContent: null },
    ] },
  ];
  expect(toCsv({ rows })).toBe('"first, second","""word""","one\ntwo",\r\ninline code,link text,');
});

it('renders inline and display math through Markdown with no errors', async () => {
  const text = '$x^2$\n\n$$\n' + String.raw`\int_0^1 x\,dx` + '\n$$';
  const html = await new Promise<string>((resolve, reject) => {
    const result = new PassThrough();
    let markup = '';
    result.setEncoding('utf8');
    result.on('data', chunk => { markup += chunk; });
    result.on('end', () => resolve(markup));
    result.on('error', reject);
    const stream = renderToPipeableStream(createElement(RenderMessage, { text }), {
      onAllReady() { stream.pipe(result); },
      onError: reject,
    });
  });
  expect(html).toContain('class="katex"');
  expect(html).toContain('class="katex-display"');
  expect(html).not.toContain('katex-error');
});
