import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { otherPackages, shippedPackages, withOtherPackages } from '../scripts/release-notices.mjs';

const json = path => JSON.parse(readFileSync(path, 'utf8'));
const notices = readFileSync('THIRD_PARTY_NOTICES.md', 'utf8').replaceAll('\r\n', '\n');
const listed = new Map([...notices.matchAll(/^\| `(.+)@([^@`]+)` \| ([^|]+?) \|$/gm)].map(([, name, version, license]) => [name + '@' + version, license]));
const names = new Set([...listed.keys()].map(key => key.slice(0, key.lastIndexOf('@'))));

it('names everything the app needs at run time, including what those packages need', () => {
  for (const name of Object.keys(json('package.json').dependencies)) expect(names, name).toContain(name);
  const shipped = shippedPackages(json('package-lock.json'));
  expect(shipped.length).toBeGreaterThan(200);
  for (const { name, version } of shipped) expect(listed.get(name + '@' + version), name).toMatch(/^[A-Za-z0-9.-]+$/);
  expect(names).not.toContain('electron-builder');
});

it('has an up to date generated part. Run `node scripts/licenses.mjs` after a change to the dependencies', () => {
  const packages = shippedPackages(json('package-lock.json'));
  expect(withOtherPackages(notices, otherPackages(notices, packages))).toBe(notices);
});

it('adds only what no hand-written table names, and replaces the old list', () => {
  const packages = [{ name: 'a', version: '1.0.0', license: 'MIT' }, { name: 'b', version: '2.0.0', license: 'ISC' }, { name: 'b', version: '2.0.0', license: 'ISC' }];
  const rows = otherPackages('| `a@1.0.0` | MIT |\n', packages);
  expect(rows).toEqual([['b@2.0.0', 'ISC']]);
  const first = withOtherPackages('Intro\n\n| `a@1.0.0` | MIT |\n', rows);
  expect(first).toContain('| `b@2.0.0` | ISC |');
  expect(otherPackages(first, packages)).toEqual(rows);
  const second = withOtherPackages(first + '\nThe end.\n', []);
  expect(second).not.toContain('b@2.0.0');
  expect(second).toMatch(/^Intro\n[\s\S]*The end\.\n$/);
});
