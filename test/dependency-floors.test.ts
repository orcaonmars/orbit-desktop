import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

// #248, #249 and #250: keep the lockfile off versions with known advisories, in every place a package resolves.
const lock = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url), 'utf8')) as {
  packages: Record<string, { name?: string; version?: string; resolved?: string; link?: boolean }>;
};
const entries = Object.entries(lock.packages).filter(([path]) => path.startsWith('node_modules/'));
const named = (name: string) => entries.filter(([path, entry]) => path.endsWith('node_modules/' + name) || entry.name === name);
const atLeast = (version: string, floor: string) => {
  const [a, b] = [version, floor].map(text => text.split('.').map(Number));
  for (let index = 0; index < 3; index++) if (a[index] !== b[index]) return a[index] > b[index];
  return true;
};

describe('dependency floors', () => {
  it('bundles only a patched KaTeX', () => {
    const found = named('katex');
    expect(found.length).toBeGreaterThan(0);
    for (const [path, entry] of found) expect(atLeast(entry.version!, '0.18.2'), path + ' ' + entry.version).toBe(true);
  });

  it('unpacks archives without extract-zip, in our launcher and in Electron', () => {
    expect(named('extract-zip')).toEqual([]);
    expect(lock.packages['node_modules/@electron-internal/extract-zip']).toMatchObject({ resolved: 'scripts/safe-extract', link: true });
  });

  it('runs tests on a worker stack without the known advisories', () => {
    for (const [path, entry] of named('@vitest/mocker')) expect(atLeast(entry.version!, '4.1.11'), path).toBe(true);
    for (const [path, entry] of named('tinypool')) expect(atLeast(entry.version!, '2.1.2'), path).toBe(true);
  });
});
