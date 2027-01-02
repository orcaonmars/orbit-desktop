import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { contextPercent } from '../src/ui/utility-panels';

const banned = /\u2014|\b(?:seamless(?:ly)?|powerful|unlock|supercharge|elevate|effortless|magic(?:al)?|revolutionary|cutting-edge|delve|dive in|harness|leverage|robust|journey|empower|ai-powered|let['’]s|great question|i['’]d be happy to|please note)\b/i;

it('uses Pagoda wording across renderer source', () => {
  const dir = resolve('src/ui');
  const failed = readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter(name => /\.(?:tsx?|css)$/.test(name))
    .flatMap(name => {
      const match = readFileSync(resolve(dir, name), 'utf8').match(banned);
      return match ? [[name, match[0]]] : [];
    });
  expect(failed).toEqual([]);
});

it('counts how full the context is against the configured limit', () => {
  expect(contextPercent(7200, 10_000)).toBe(72);
  expect(contextPercent(5000, 10_000)).toBe(50);
  expect(contextPercent(5001, 10_000)).toBe(50);
  expect(contextPercent(50, 0)).toBeUndefined();
  expect(contextPercent(5000)).toBeUndefined();
  expect(contextPercent(18_000, 10_000)).toBe(100);
});
