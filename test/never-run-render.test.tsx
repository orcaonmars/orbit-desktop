import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { defaultStops } from '../src/never-run';
import { NeverRunSettings, RemoveWarning } from '../src/ui/never-run';

const noop = () => {};
const source = (file: string) => readFileSync(resolve(file), 'utf8').replace(/\r\n/g, '\n');

it('lists every default, what was removed and the owner’s patterns', () => {
  const html = renderToStaticMarkup(<NeverRunSettings rules={{ patterns: ['npm publish'], off: ['force'] }} saved={noop}/>);
  expect(html.split('aria-label="Remove: ').length - 1).toBe(defaultStops.length);
  expect(html).toContain('aria-label="Block again: Force-pushes and can overwrite remote history"');
  expect(html).toContain('Asks every time');
  expect(html).toContain('<code>npm publish</code>');
  expect(html).toContain('This is a safety net, not a sandbox.');
});

it('warns in red and waits for the typed word', () => {
  const html = renderToStaticMarkup(<RemoveWarning name="Changes the firewall" busy={false} close={noop} confirm={noop}/>);
  expect(html).toContain('role="alertdialog"');
  expect(html).toMatch(/class="danger-text"><strong>Changes the firewall\. If you remove this, a single Run once can do damage/);
  expect(html).toContain('Type REMOVE to confirm');
  expect(html).toContain('class="danger" disabled="">Remove this protection</button>');
});

it('can be changed from the main window only', () => {
  const main = source('src/main/index.ts');
  const start = main.indexOf("  channel('neverRun',");
  const handler = main.slice(start, main.indexOf("\n  channel(", start + 1));
  // The word is checked here, and no other window is allowed in.
  expect(handler).toContain('editNeverRun(previous ?? { patterns: [], off: [] }, action, value, typed)');
  expect(handler.trimEnd().endsWith('  });')).toBe(true);
  expect(main.split('editNeverRun(').length - 1).toBe(1);
  // Nothing a phone sends, a Fleet task or a tool can reach it.
  for (const folder of ['src/main/bridge', 'src/main/fleet', 'src/main/mcp']) {
    for (const file of readdirSync(resolve(folder))) if (file.endsWith('.ts')) expect(source(folder + '/' + file), file).not.toMatch(/never-?run/i);
  }
});
