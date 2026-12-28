import { createElement } from 'react';
import { renderReady } from './render-ready';
import { expect, it } from 'vitest';
import { toCsv } from '../src/ui/csv';
import { RenderMessage } from '../src/ui/visuals';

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
  const html = await renderReady(createElement(RenderMessage, { text }));
  expect(html).toContain('class="katex"');
  expect(html).toContain('class="katex-display"');
  expect(html).not.toContain('katex-error');
});
