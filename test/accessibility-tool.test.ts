import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

it('keeps axe-core a pinned test tool that never ships', () => {
  const { dependencies, devDependencies } = JSON.parse(read('package.json'));
  expect(dependencies).not.toHaveProperty('axe-core');
  expect(devDependencies['axe-core']).toMatch(/^\d+\.\d+\.\d+$/);
  // Nothing that ships depends on it either.
  expect(JSON.parse(read('package-lock.json')).packages['node_modules/axe-core'].dev).toBe(true);
  expect(read('THIRD_PARTY_NOTICES.md')).not.toContain('axe-core');
  const sources = readdirSync(new URL('../src', import.meta.url), { recursive: true, encoding: 'utf8' }).filter(name => /\.(?:tsx?|css)$/.test(name));
  expect(sources.filter(name => /axe-core/.test(read('src/' + name)))).toEqual([]);
});
