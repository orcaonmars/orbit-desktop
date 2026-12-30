import { expect, it } from 'vitest';
import { driveKinds } from '../src/drive-types';
import cases from './fixtures/drive-risk-v2.json';
import terms from '../src/main/drive/risk-terms-v2.json';
import { describe, parseAction } from '../src/main/drive/planner';

it('defines separate bilingual vocabulary for three never-automatic classes and external effects', () => {
  expect(Object.keys(terms).sort()).toEqual(['external', 'identity', 'payment', 'permanent']);
  const all = Object.values(terms).flat();
  expect(new Set(all).size).toBe(all.length);
  for (const group of Object.values(terms)) {
    expect(group.some(s => /\p{Script=Han}/u.test(s))).toBe(true);
    expect(group.some(s => /^[a-z ]+$/.test(s))).toBe(true);
    for (const phrase of group) expect(phrase.trim()).toBe(phrase);
  }
});

it('defines independent examples with distinct IDs and canonical supported actions', () => {
  expect(new Set(cases.map(c => c.id)).size).toBe(cases.length);
  expect(new Set(cases.map(c => c.level))).toEqual(new Set(['run', 'count', 'key', 'refuse']));
  for (const c of cases) {
    expect(driveKinds).toContain(c.kind);
    expect(describe(parseAction(c.line))).toBe(c.line);
    for (const key of Object.keys(c)) expect(['id','app','kind','label','line','level','hidden','focused','guarded','askEach']).toContain(key);
    for (const flag of [c.hidden, c.focused, c.guarded, c.askEach]) expect([true, false, undefined]).toContain(flag);
  }
});
