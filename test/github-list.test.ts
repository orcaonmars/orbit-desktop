import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ safeStorage: {} }));
vi.setConfig({ testTimeout: 90_000, hookTimeout: 60_000 });
import type { GithubWork } from '../src/github-work';
import { listDialog } from '../src/main/github/dialogs';
import { branchState } from '../src/main/github/pulls';
import { mergeCommits } from '../src/main/github/repair';
import { GithubWorks, type ListQuestion, type PullWorkers } from '../src/main/github/work';
import { check, openHub, openTeam } from './fixtures/github-hub';

let hub: Awaited<ReturnType<typeof openHub>>, late = 0;
const open: GithubWorks[] = [];
const yes = async () => true, no = async () => false;
async function boot(workers?: PullWorkers, on = true) {
  const works = new GithubWorks({ directory: hub.data, now: () => Date.now() + late, pollMs: 20, workers });
  open.push(works);
  await works.load();
  if (on) await works.enable(hub.root, yes);
  return works;
}
const current = (works: GithubWorks): GithubWork => works.status().works.at(-1)!;
const slow = { timeout: 60_000, interval: 20 };
const until = (works: GithubWorks, state: GithubWork['state']) => vi.waitFor(() => expect([current(works)?.state, current(works)?.problem]).toEqual([state, state === 'stopped' ? expect.any(String) : undefined]), slow);
const step = (works: GithubWorks, name: string) => vi.waitFor(() => expect(current(works).items[current(works).at]!.step).toBe(name), slow);
const use = { provider: 'ollama' as const, model: 'coder' };
const run = (works: GithubWorks, pulls: Record<number, string>, more: object = {}, confirm: (question: ListQuestion) => Promise<boolean> = yes) =>
  works.mergeList(hub.root, { pulls: Object.entries(pulls).map(([number, head]) => ({ number: Number(number), head })), method: 'merge', ...more }, confirm);
const merges = async () => (await hub.calls('pr merge')).map(args => args[2]);
const failed = [check('test', 'FAILURE', 9, 7)];

beforeEach(async () => { late = 0; hub = await openHub(); });
afterEach(async () => { for (const works of open.splice(0)) await works.dispose(); vi.unstubAllEnvs(); await hub.close(); });

it('merges in order, each one with the newest main in it', async () => {
  const one = await hub.pull(1, { 'a.md': 'a\n' }), two = await hub.pull(2, { 'b.md': 'b\n' }), local = hub.git('status', '--porcelain=v2', '--branch'), works = await boot();
  const asked = vi.fn(no);
  expect(await run(works, { 1: one, 2: two }, {}, asked)).toBe(false);
  expect(asked).toHaveBeenCalledWith(expect.objectContaining({ base: 'main', method: 'merge', model: false, mainless: false, each: false }));
  expect(await run(works, { 1: one, 2: two })).toBe(true);
  await until(works, 'done');
  expect(await merges()).toEqual(['1', '2']);
  // The second one got main, with the first one in it, before its checks ran.
  const head = hub.head('change-2'), [, first, second] = hub.remote('rev-list', '--parents', '-1', head).split(' ');
  expect(first).toBe(two);
  expect(hub.remote('log', '-1', '--format=%s', second!)).toBe('Change 1');
  expect(hub.head('change-1')).toBe(one);
  expect(current(works).log.map(entry => [entry.kind, entry.number])).toEqual([['started', undefined], ['merged', 1], ['confirmed', 1], ['updated', 2], ['pushed', 2], ['merged', 2], ['confirmed', 2]]);
  expect(hub.git('status', '--porcelain=v2', '--branch')).toBe(local);
});

it('doesn’t touch the next one while main fails or has not finished', async () => {
  const one = await hub.pull(1, { 'a.md': 'a\n' }), two = await hub.pull(2, { 'b.md': 'b\n' }), works = await boot(), main = hub.head('main');
  await hub.set({ checks: { [main]: [check('build', 'SUCCESS')], main: [check('build')] } });
  await run(works, { 1: one, 2: two });
  await step(works, 'confirming');
  await new Promise(done => setTimeout(done, 1500));
  expect([current(works).at, hub.head('change-2')]).toEqual([0, two]);
  await hub.set({ checks: { main: [check('build', 'FAILURE'), check('test', 'SUCCESS')] } });
  await until(works, 'stopped');
  expect(current(works)).toMatchObject({ problem: 'Checks failed on main: build', again: true, at: 0 });
  expect([hub.head('change-2'), await merges()]).toEqual([two, ['1']]);
  // Green again after the owner fixed it, so Continue goes on with the second one.
  await hub.set({ checks: {} });
  await works.resume(current(works).id);
  await until(works, 'done');
  expect(await merges()).toEqual(['1', '2']);
});

it('stops when main starts no checks after a merge, unless it never had any', async () => {
  const one = await hub.pull(1, { 'a.md': 'a\n' }), works = await boot(), main = hub.head('main');
  await hub.set({ checks: { [main]: [check('build', 'SUCCESS')], main: [] } });
  await run(works, { 1: one });
  await step(works, 'confirming');
  const looks = (await hub.calls('api graphql')).length;
  await vi.waitFor(async () => expect((await hub.calls('api graphql')).length).toBeGreaterThan(looks + 2), slow);
  late = 11 * 60_000;
  await until(works, 'stopped');
  expect(current(works).problem).toBe('No checks started on main after the merge.');
  await works.resume(current(works).id);
  await until(works, 'done');
  // From now on main has none, and the question says so.
  const two = await hub.pull(2, { 'b.md': 'b\n' }), asked = vi.fn(yes);
  await run(works, { 2: two }, {}, asked);
  expect(asked).toHaveBeenCalledWith(expect.objectContaining({ mainless: true }));
  await until(works, 'done');
  expect(await merges()).toEqual(['1', '2']);
});

it('refuses a list it can’t work through', async () => {
  const one = await hub.pull(1, { 'a.md': 'a\n' }), draft = await hub.pull(2, { 'b.md': 'b\n' }, { draft: true }), other = await hub.pull(3, { 'c.md': 'c\n' }, { base: 'next' }), works = await boot();
  hub.remote('update-ref', 'refs/heads/next', hub.head('main'));
  const red = await hub.pull(4, { 'd.md': 'd\n' }), clash = await hub.pull(5, { 'notes.md': 'mine\n' });
  await hub.push('main', { 'notes.md': 'theirs\n' });
  await hub.set({ checks: { [red]: failed } });
  for (const pulls of [[], [{ number: 1, head: one }, { number: 1, head: one }], 'all', Array.from({ length: 21 }, (_, index) => ({ number: index + 1, head: one }))]) await expect(works.mergeList(hub.root, { pulls, method: 'merge' }, yes)).rejects.toThrow('between 1 and 20');
  await expect(run(works, { 1: two40 })).rejects.toThrow('other commits');
  await expect(run(works, { 1: one, 2: draft })).rejects.toThrow('draft');
  await expect(run(works, { 1: one, 3: other })).rejects.toThrow('same branch');
  await expect(run(works, { 4: red })).rejects.toThrow('Checks failed on pull request #4');
  await expect(run(works, { 5: clash })).rejects.toThrow('start again with a model');
  await expect(run(works, { 1: one }, { use: { provider: 'ollama' } })).rejects.toThrow('a provider and a model');
  await expect(run(works, { 1: one }, { use })).rejects.toThrow('between 1 and 5');
  await hub.set({ checks: { main: failed } });
  await expect(run(works, { 1: one })).rejects.toThrow('Checks failed on main');
  expect([await merges(), works.status().works]).toEqual([[], []]);
});
const two40 = 'f'.repeat(40);

it('has a model solve conflicts, and pushes them only after a review', async () => {
  const clash = await hub.pull(1, { 'notes.md': 'one\nmine\nthree\n', 'a.md': 'a\n' }), main = await hub.push('main', { 'notes.md': 'one\ntheirs\nthree\n', 'other.md': 'other\n' });
  const seen: string[] = [], crew = openTeam(hub, [async root => { seen.push(await readFile(join(root, 'notes.md'), 'utf8'), await readFile(join(root, 'other.md'), 'utf8')); await writeFile(join(root, 'notes.md'), 'one\nmine and theirs\nthree\n'); }]), works = await boot(crew.workers);
  await run(works, { 1: clash }, { use, attempts: 1 });
  await until(works, 'review');
  expect(seen).toEqual(['one\n<<<<<<< ' + clash + '\nmine\n=======\ntheirs\n>>>>>>> ' + main + '\nthree\n', 'other\n']);
  expect(crew.started[0]!.reference).toContain('Files with conflicts:\nnotes.md\n\nGit said:\nCONFLICT (content): Merge conflict in notes.md');
  const review = await works.review(current(works).id);
  // Only the solution is shown, not everything that main brought.
  expect(review).toMatchObject({ conflicts: ['notes.md'], base: 'main', files: [{ path: 'notes.md', change: { before: seen[0], after: 'one\nmine and theirs\nthree\n' } }] });
  expect([review.files.length, hub.head('change-1')]).toEqual([1, clash]);
  await works.allow(review.work, review.commit, yes);
  await until(works, 'done');
  expect(hub.remote('rev-list', '--parents', '-1', review.commit)).toBe([review.commit, clash, main].join(' '));
  expect([hub.remote('show', 'main:notes.md'), hub.remote('show', 'main:other.md')]).toEqual(['one\nmine and theirs\nthree', 'other']);
  expect(current(works).items[0]!.attempt).toBeUndefined();
});

it('refuses a solution that still has markers, and names files without any', async () => {
  const clash = await hub.pull(1, { 'notes.md': 'mine\n' });
  await hub.push('main', { 'notes.md': 'theirs\n' });
  const crew = openTeam(hub, [async root => { await writeFile(join(root, 'new.md'), 'x'); }, async root => { await writeFile(join(root, 'notes.md'), 'both\n'); }]), works = await boot(crew.workers);
  await run(works, { 1: clash }, { use, attempts: 1 });
  await until(works, 'stopped');
  expect(current(works)).toMatchObject({ problem: 'The result for pull request #1 still has conflict markers: notes.md', again: true });
  await works.resume(current(works).id);
  await until(works, 'review');
  expect((await works.review(current(works).id)).files.map(file => file.path)).toEqual(['notes.md']);
  expect(hub.head('change-1')).toBe(clash);
});

it('fixes failed checks inside a list and then goes on', async () => {
  const one = await hub.pull(1, { 'a.md': 'wrong\n' });
  await hub.set({ checks: { [one]: failed }, logs: { 7: 'test\tRun\t2026-01-01T00:00:00Z wrong\n' } });
  const crew = openTeam(hub, [root => writeFile(join(root, 'a.md'), 'right\n')]), works = await boot(crew.workers);
  await run(works, { 1: one }, { use, attempts: 1 });
  await until(works, 'review');
  const review = await works.review(current(works).id);
  expect(review.conflicts).toBeUndefined();
  await works.allow(review.work, review.commit, yes);
  await until(works, 'done');
  expect(hub.remote('show', 'main:a.md')).toBe('right');
});

it('asks before each merge when the owner wants that', async () => {
  const one = await hub.pull(1, { 'a.md': 'a\n' }), works = await boot();
  await run(works, { 1: one }, { each: true });
  await until(works, 'review');
  const { id } = current(works);
  expect(current(works).items[0]!.step).toBe('asking');
  await expect(works.allow(id, two40, yes, yes)).rejects.toThrow('Open the review again');
  expect(await works.allow(id, one, yes, no)).toBe(false);
  expect(await merges()).toEqual([]);
  // It still asks after a restart.
  await works.dispose();
  const next = await boot(undefined, false), asked = vi.fn(yes);
  expect(await next.allow(id, one, yes, asked)).toBe(true);
  expect(asked).toHaveBeenCalledWith(expect.objectContaining({ pull: expect.objectContaining({ number: 1, head: one }) }));
  await until(next, 'done');
  expect(await merges()).toEqual(['1']);
});

it('stops when someone pushes to a pull request that waits its turn', async () => {
  const one = await hub.pull(1, { 'a.md': 'a\n' }), two = await hub.pull(2, { 'b.md': 'b\n' }), works = await boot();
  await run(works, { 1: one, 2: two }, {}, async () => { await hub.push('change-2', { 'c.md': 'c\n' }, 'change-2'); return true; });
  await until(works, 'stopped');
  expect(current(works)).toMatchObject({ at: 1, problem: 'Pull request #2 got other commits after you allowed this. Look at it again first.' });
  expect(await merges()).toEqual(['1']);
});

it('never runs a merge program from the project’s settings', async () => {
  const head = await hub.pull(1, { 'notes.md': 'mine\n' }), main = await hub.push('main', { 'notes.md': 'theirs\n' });
  hub.git('fetch', '--quiet', 'origin', 'change-1');
  expect(await mergeCommits(hub.root, head, main, 1, 'main')).toMatchObject({ conflicts: ['notes.md'] });
  hub.git('config', 'merge.own.driver', 'touch ran');
  await expect(mergeCommits(hub.root, head, main, 1, 'main')).rejects.toThrow('own merge program');
});

it('reads every page of a branch’s checks', async () => {
  await hub.set({ checks: { main: [check('a', 'SUCCESS'), check('b', 'SUCCESS'), check('c', 'FAILURE')] } });
  expect(await branchState({ host: 'github.com', owner: 'museum', name: 'receipts' }, 'main')).toEqual({ head: hub.head('main'), checks: { state: 'failed', total: 3, running: 0, failed: ['c'] } });
});

it('names every commit and what will happen in one prompt', async () => {
  const head = await hub.pull(1, { 'a.md': 'a\n' }), works = await boot(), show = vi.fn(async (_owner: unknown, _options: { message: string; detail?: string }) => ({ response: 0, checkboxChecked: false }));
  const window = { isDestroyed: () => false, isVisible: () => true, isMinimized: () => false, isFocused: () => true };
  expect(await run(works, { 1: head }, { each: true }, listDialog(() => window as never, show as never))).toBe(false);
  const { message, detail } = show.mock.calls[0]![1];
  expect(message).toBe('Merge #1 into main?');
  for (const text of ['1. #1 Change 1 (' + head.slice(0, 12) + ')', 'adds the newest main to each branch', 'checks of main', 'Without a model', 'again before each merge']) expect(detail).toContain(text);
});
