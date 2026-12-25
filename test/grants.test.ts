import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { grantIdle, grantLife, Grants, grantScope } from '../src/main/grants';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it('offers a scope only when it is the exact, whole and harmless command', () => {
  for (const fine of ['npm test', 'npm run lint', 'node build.mjs', 'git status', 'dotnet test | Select-Object -Last 5']) expect(grantScope(fine), fine).toBe(fine);
  for (const asks of ['', ' npm test', 'npm test ', 'npm test\u200b', 'npm t\u0435st', 'npm test\nnpm publish', 'x'.repeat(81), undefined, 4]) expect(grantScope(asks), String(asks)).toBeUndefined();
});
it('never offers one for what can lose work, reaches the network or changes Git', () => {
  for (const asks of ['Remove-Item notes.txt', 'del notes.txt', 'npm test > log.txt', 'Set-Content a.txt x', 'Move-Item a b', 'npm run clean', 'npm run deploy', 'dropdb; drop table x',
    'npm install', 'curl example.com', 'npx cowsay', 'git push', 'git commit -m x', 'git reset', 'Set-Content .orbit/hooks.json x'])
    expect(grantScope(asks), asks).toBeUndefined();
  expect(grantScope('npm test', ['Stops other programs'])).toBeUndefined();
});
it('ends a grant after two idle hours, and after a day of use', () => {
  const changed = vi.fn(), grants = new Grants(changed);
  grants.add('a', '1:2', 'C:/Harbor', 'npm test');
  expect(grants.use('1:2', 'npm test')).toBe(true);
  for (const [folder, command] of [['3:4', 'npm test'], [undefined, 'npm test'], ['1:2', 'npm test '], ['1:2', 'NPM TEST']] as const) expect(grants.use(folder, command)).toBe(false);
  vi.advanceTimersByTime(grantIdle - 1);
  expect(grants.use('1:2', 'npm test')).toBe(true);
  vi.advanceTimersByTime(grantIdle);
  expect(grants.use('1:2', 'npm test')).toBe(false);

  grants.add('b', '1:2', 'C:/Harbor', 'npm test');
  let hours = 0;
  while (grants.use('1:2', 'npm test')) { vi.advanceTimersByTime(3_600_000); hours++; }
  expect(hours).toBe(grantLife / 3_600_000);
});
it('tells the window when a grant is given, removed or runs out', () => {
  const changed = vi.fn(), grants = new Grants(changed);
  grants.add('a', '1:2', 'C:/Harbor', 'npm test');
  grants.add('b', '1:2', 'C:/Harbor', 'npm test');
  expect(grants.list().map(item => item.id)).toEqual(['b']);
  grants.remove('b');
  expect(grants.list()).toEqual([]);
  expect(changed).toHaveBeenCalledTimes(3);
  grants.add('c', '1:2', 'C:/Harbor', 'npm test');
  vi.advanceTimersByTime(grantIdle);
  expect(changed).toHaveBeenCalledTimes(5);
});
it('keeps each exact command in each folder, and the 50 newest', () => {
  const grants = new Grants(vi.fn());
  grants.add('a', '1:2', 'C:/Harbor', 'npm test');
  grants.add('b', '1:2', 'C:/Harbor', 'npm run lint');
  grants.add('c', '3:4', 'C:/Quay', 'npm test');
  expect(grants.list().map(item => item.id)).toEqual(['a', 'b', 'c']);
  expect(grantScope('npm test -- --reporter=dot')).toBe('npm test -- --reporter=dot');
  for (let count = 0; count < 52; count++) grants.add('n' + count, '5:6', 'C:/Pier', 'node step' + count + '.mjs');
  const kept = grants.list().map(item => item.id);
  expect(kept).toHaveLength(50);
  expect(kept[0]).toBe('n2');
  expect(kept.at(-1)).toBe('n51');
});
it('tells the window when the first of two grants runs out, not only the last', () => {
  const changed = vi.fn(), grants = new Grants(changed);
  grants.add('a', '1:2', 'C:/Harbor', 'npm test');
  vi.advanceTimersByTime(grantIdle / 2);
  grants.add('b', '1:2', 'C:/Harbor', 'npm run lint');
  changed.mockClear();
  vi.advanceTimersByTime(grantIdle / 2);
  expect(changed).toHaveBeenCalledTimes(1);
  expect(grants.list().map(item => item.id)).toEqual(['b']);
});
