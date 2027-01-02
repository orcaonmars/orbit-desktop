import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { OpenSourceLicenses, licenseRows } from '../src/ui/licenses';

const notices = readFileSync('THIRD_PARTY_NOTICES.md', 'utf8');

it('lists every shipped package from the notices file once, and leaves out test data', () => {
  const rows = licenseRows(notices);
  const keys = rows.map(row => row.name + '@' + row.version);
  expect(new Set(keys).size).toBe(keys.length);
  expect(rows).toContainEqual({ name: 'katex', version: '0.19.4', license: 'MIT' });
  expect(rows).toContainEqual({ name: '@fontsource/commit-mono', version: '5.3.1', license: 'OFL-1.1' });
  expect(rows.every(row => row.license.length > 0 && !row.license.includes('|'))).toBe(true);
  const tableRows = new Set(notices.split(/^Test data\b/m)[0].match(/^\| `[^`]+` \|/gm));
  expect(rows.length).toBe(tableRows.size);
});

it('reads a scoped package and ignores text outside the table', () => {
  const text = 'Intro with `fake@1.0.0` inline.\n\n| `@scope/pkg@2.1.0` | ISC |\n| `plain@1.0.0` | MIT |\n\nTest data copied:\n\n| `fixture@9.9.9` | MIT |\n';
  expect(licenseRows(text)).toEqual([
    { name: '@scope/pkg', version: '2.1.0', license: 'ISC' },
    { name: 'plain', version: '1.0.0', license: 'MIT' },
  ]);
});

it('opens the package list as a dialog', () => {
  const html = renderToStaticMarkup(<OpenSourceLicenses initiallyOpen rows={[{ name: 'katex', version: '0.19.1', license: 'MIT' }]}/>);
  expect(html).toContain('role="dialog"');
  expect(html).toContain('Open source licenses');
  expect(html).toContain('katex 0.19.1');
  expect(html).toContain('GNU Affero General Public License 3.0 (AGPL-3.0)');
});

it('starts closed, as a button', () => {
  const html = renderToStaticMarkup(<OpenSourceLicenses/>);
  expect(html).toContain('<button');
  expect(html).not.toContain('role="dialog"');
});
