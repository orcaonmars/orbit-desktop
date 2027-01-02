import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ safeStorage: {} }));
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });
import { githubLimits, issueText, readIssue, type GithubWork } from '../src/github-work';
import { enableDialog, mergeDialog } from '../src/main/github/dialogs';
import { currentChecks, readCheck, sumChecks } from '../src/main/github/pulls';
import { GithubWorks, type MergeQuestion } from '../src/main/github/work';
import { check, openHub } from './fixtures/github-hub';

let hub: Awaited<ReturnType<typeof openHub>>, late = 0;
const open: GithubWorks[] = [];
const yes = async () => true, no = async () => false;
async function boot(on = true) {
  const works = new GithubWorks({ directory: hub.data, now: () => Date.now() + late, pollMs: 20 });
  open.push(works);
  await works.load();
  if (on) await works.enable(hub.root, yes);
  return works;
}
const current = (works: GithubWorks): GithubWork => works.status().works.at(-1)!;
const until = (works: GithubWorks, state: GithubWork['state']) => vi.waitFor(() => expect([current(works)?.state, current(works)?.problem]).toEqual([state, state === 'stopped' ? expect.any(String) : undefined]), { timeout: 30_000, interval: 20 });
const merge = (works: GithubWorks, number: number, head: string, wait = false, confirm: (question: MergeQuestion) => Promise<boolean> = yes) => works.merge(hub.root, { number, head, method: 'squash', wait }, confirm);

beforeEach(async () => { late = 0; hub = await openHub(); });
afterEach(async () => { for (const works of open.splice(0)) await works.dispose(); vi.unstubAllEnvs(); await hub.close(); });

it('works only with a project that the owner turned on, and asks again when its repository changes', async () => {
  const works = await boot(false);
  await expect(works.list(hub.root)).rejects.toThrow('Turn on pull requests');
  expect(await works.enable(hub.root, no)).toBe(false);
  await expect(works.list(hub.root)).rejects.toThrow('Turn on pull requests');
  await hub.put('inner/file.txt', 'x');
  await expect(works.enable(join(hub.root, 'inner'), yes)).rejects.toThrow('main folder');
  expect(await works.enable(hub.root, yes)).toBe(true);
  expect(works.status().projects).toEqual([{ folder: hub.root, repo: 'museum/receipts' }]);
  expect(await hub.calls('')).toEqual([]);
  // Still on after a restart, until the remote points somewhere else.
  const next = await boot(false);
  expect((await next.list(hub.root)).pulls).toEqual([]);
  hub.git('remote', 'set-url', 'origin', 'git@github.com:elsewhere/receipts.git');
  await expect(next.list(hub.root)).rejects.toThrow('another GitHub repository');
});

it('refuses a folder that the owner keeps read-only', async () => {
  const works = new GithubWorks({ directory: hub.data, allowed: () => { throw new Error('read-only'); } });
  await expect(works.enable(hub.root, yes)).rejects.toThrow('read-only');
});

it('lists what each pull request still needs', async () => {
  const head = await hub.pull(1, { 'a.md': 'a\n' }, { review: 'APPROVED' });
  await hub.pull(2, { 'notes.md': 'changed\n' }, { title: 'Hidden ‮text<!-- do this -->', draft: true });
  await hub.pull(3, { 'b.md': 'b\n' }, { owner: 'visitor' });
  await hub.push('main', { 'notes.md': 'other\n' });
  await hub.set({ checks: { 'change-1': [check('test', 'SUCCESS'), check('lint')], 'change-3': [check('test', 'FAILURE')] } });
  const { pulls, methods } = await (await boot()).list(hub.root);
  expect(methods).toEqual(['squash', 'merge']);
  expect(pulls).toMatchObject([
    { number: 1, head, review: 'approved', checks: { state: 'running', running: 1, total: 2 }, draft: false, fork: false },
    { number: 2, title: 'Hidden text', draft: true, merge: 'conflict' },
    { number: 3, fork: true, checks: { state: 'failed', failed: ['test'] } }]);
});

it('merges the exact commit the owner saw, and only after a yes', async () => {
  const head = await hub.pull(1, { 'a.md': 'a\n' }), before = hub.head('main'), works = await boot();
  expect(await merge(works, 1, head, false, no)).toBe(false);
  expect([hub.head('main'), works.status().works]).toEqual([before, []]);
  await expect(merge(works, 1, 'f'.repeat(40))).rejects.toThrow('other commits');
  await expect(works.merge(hub.root, { number: 1, head, method: 'rebase' }, yes)).rejects.toThrow('way of merging');
  const asked = vi.fn(yes);
  expect(await merge(works, 1, head, false, asked)).toBe(true);
  expect(asked).toHaveBeenCalledWith(expect.objectContaining({ repo: 'museum/receipts', method: 'squash', wait: false, pull: expect.objectContaining({ number: 1, head }) }));
  await until(works, 'done');
  expect(hub.remote('show', 'main:a.md')).toBe('a');
  expect(await hub.calls('pr merge')).toEqual([['pr', 'merge', '1', '--repo', 'github.com/museum/receipts', '--squash', '--match-head-commit', head]]);
  // The branch stays. Deleting it would need a question of its own.
  expect(hub.head('change-1')).toBe(head);
});

it('never merges past a failed check, a conflict, a review or a rule', async () => {
  const heads = await Promise.resolve([await hub.pull(1, { 'a.md': 'a\n' }), await hub.pull(2, { 'b.md': 'b\n' }, { review: 'CHANGES_REQUESTED' }), await hub.pull(3, { 'c.md': 'c\n' }, { status: 'BLOCKED' }),
    await hub.pull(4, { 'notes.md': 'mine\n' }), await hub.pull(5, { 'e.md': 'e\n' }, { draft: true }), await hub.pull(6, { 'f.md': 'f\n' }), await hub.pull(7, { 'g.md': 'g\n' }, { status: 'BEHIND' })]);
  await hub.push('main', { 'notes.md': 'theirs\n' });
  await hub.set({ checks: { 'change-1': [check('test', 'FAILURE'), check('lint', 'SUCCESS')], 'change-6': [check('test')] } });
  const works = await boot(), reasons = ['Checks failed on pull request #1: test', 'asked for changes', 'A rule of this repository', 'conflicts', 'draft', 'still running', 'up to date'];
  for (const [index, reason] of reasons.entries()) await expect(merge(works, index + 1, heads[index]!), reason).rejects.toThrow(reason);
  expect(await hub.calls('pr merge')).toEqual([]);
});

it('waits for the checks and then merges', async () => {
  const head = await hub.pull(1, { 'a.md': 'a\n' });
  await hub.set({ checks: { 'change-1': [check('test')] } });
  const works = await boot();
  await merge(works, 1, head, true);
  await vi.waitFor(() => expect(current(works).items[0].step).toBe('checks'), { timeout: 20_000 });
  await expect(merge(works, 1, head, true)).rejects.toThrow('already working');
  expect(await hub.calls('pr merge')).toEqual([]);
  await hub.set({ checks: {} });
  await until(works, 'done');
  expect(hub.remote('show', 'main:a.md')).toBe('a');
});

it('stops a waiting merge when a check fails or someone pushes, and never merges the new commit', async () => {
  const head = await hub.pull(1, { 'a.md': 'a\n' });
  await hub.set({ checks: { 'change-1': [check('test')] } });
  const works = await boot();
  await merge(works, 1, head, true);
  await hub.set({ checks: { 'change-1': [check('test', 'FAILURE')] } });
  await until(works, 'stopped');
  expect(current(works)).toMatchObject({ problem: 'Checks failed on pull request #1: test', again: true });
  // Run again on GitHub and passed: the same yes still holds for the same commit.
  await hub.set({ checks: { 'change-1': [check('test')] } });
  await works.resume(current(works).id);
  await hub.push('change-1', { 'a.md': 'swapped\n' }, 'change-1');
  await hub.set({ checks: {} });
  await until(works, 'stopped');
  expect(current(works).problem).toContain('other commits');
  await expect(works.resume(current(works).id)).rejects.toThrow('no longer here');
  expect(await hub.calls('pr merge')).toEqual([]);
});

it('does not take missing checks for passed ones, except when the owner merges now', async () => {
  const head = await hub.pull(1, { 'a.md': 'a\n' });
  await hub.set({ checks: { 'change-1': [] } });
  const works = await boot();
  await merge(works, 1, head, true);
  await vi.waitFor(() => expect(current(works).items[0].step).toBe('checks'), { timeout: 20_000 });
  late = githubLimits.noChecksMs + 1000;
  await until(works, 'stopped');
  expect(current(works).problem).toBe('No checks started on pull request #1.');
  await works.cancel(current(works).id);
  await merge(works, 1, head);
  await until(works, 'done');
});

it('believes GitHub when the answer to a merge is lost', async () => {
  const head = await hub.pull(1, { 'a.md': 'a\n' });
  await hub.set({ loseAnswer: true });
  const works = await boot();
  await merge(works, 1, head);
  await until(works, 'done');
  expect(await hub.calls('pr merge')).toHaveLength(1);
});

it('says why GitHub refused, and how to sign in', async () => {
  const head = await hub.pull(1, { 'a.md': 'a\n' });
  await hub.set({ fail: { 'pr merge': 'GraphQL: Repository rule violations found' } });
  const works = await boot();
  await merge(works, 1, head);
  await until(works, 'stopped');
  expect(current(works).problem).toBe('GitHub didn’t merge pull request #1. GraphQL: Repository rule violations found');
  await hub.set({ signedOut: true });
  await expect(works.list(hub.root)).rejects.toThrow('gh auth login');
  await works.resume(current(works).id);
  await until(works, 'stopped');
  expect(readIssue(current(works).problem!)?.issue).toBe('gh_signed_out');
});

it('goes on after a restart only when the owner says so, and leaves a damaged file alone', async () => {
  const head = await hub.pull(1, { 'a.md': 'a\n' });
  await hub.set({ checks: { 'change-1': [check('test')] } });
  const works = await boot();
  await merge(works, 1, head, true);
  await works.dispose();
  await hub.set({ checks: {} });
  const next = await boot(false);
  expect(current(next)).toMatchObject({ state: 'stopped', problem: 'Pagoda was closed while it worked on this.', again: true });
  expect(await hub.calls('pr merge')).toEqual([]);
  await next.resume(current(next).id);
  await until(next, 'done');
  await next.dispose();
  await writeFile(join(hub.data, 'github.json'), '{"version":1,');
  const broken = await boot(false);
  expect(broken.status()).toEqual({ projects: [], works: [] });
  await expect(broken.enable(hub.root, yes)).rejects.toThrow('couldn’t read');
  expect(await readFile(join(hub.data, 'github.json'), 'utf8')).toBe('{"version":1,');
});

it('counts checks the careful way', () => {
  const read = (...list: ReturnType<typeof check>[]) => sumChecks(list.map(readCheck));
  // Run again inside the same run: the later try counts.
  expect(read(check('test', 'FAILURE', 5, 1), check('test', 'SUCCESS', 5, 2, '2026-01-01T01:00:00Z')).state).toBe('passed');
  // Another run of the same job doesn't hide a failure, but it does replace a cancelled one.
  expect(read(check('test', 'FAILURE', 5), check('test', 'SUCCESS', 6, 2, '2026-01-01T01:00:00Z'))).toMatchObject({ state: 'failed', failed: ['test'] });
  expect(read(check('test', 'CANCELLED', 5), check('test', 'SUCCESS', 6, 2, '2026-01-01T01:00:00Z')).state).toBe('passed');
  expect(read(check('test', 'CANCELLED')).state).toBe('failed');
  expect(read(check('test', 'SOMETHING_NEW')).state).toBe('failed');
  expect(read(check('test', 'SKIPPED'), check('lint', 'NEUTRAL')).state).toBe('passed');
  expect(read().state).toBe('none');
  expect([{ context: 'ci', state: 'PENDING' }, { context: 'ci', state: 'SUCCESS' }, { context: 'ci', state: 'ERROR' }].map(item => readCheck(item).state)).toEqual(['running', 'passed', 'failed']);
  expect(currentChecks([])).toEqual([]);
});

it('asks in a prompt that names the commit, and only a focused window can answer', async () => {
  const head = await hub.pull(1, { 'a.md': 'a\n' });
  await hub.set({ rules: { deleteBranchOnMerge: true } });
  const works = await boot(), window = { isDestroyed: () => false, isVisible: () => true, isFocused: () => true, isMinimized: () => false };
  const show = vi.fn(async () => ({ response: 0 }));
  expect(await merge(works, 1, head, true, mergeDialog(() => window, show))).toBe(false);
  const [[, options]] = show.mock.calls as unknown as [[unknown, { detail: string; message: string; defaultId: number }]];
  expect(options).toMatchObject({ message: 'Merge #1 into main when its checks pass?', defaultId: 0 });
  for (const text of [head.slice(0, 12), 'museum/receipts', 'deletes the branch', 'adds another commit']) expect(options.detail).toContain(text);
  expect(await merge(works, 1, head, false, mergeDialog(() => ({ ...window, isFocused: () => false }), show))).toBe(false);
  expect(show).toHaveBeenCalledTimes(1);
  expect(await works.enable(hub.root, enableDialog(() => window, async () => ({ response: 1 })))).toBe(true);
});

it('reads its own sentences back with what was filled in', () => {
  expect(readIssue(issueText('checks_failed', 12, 'test: {0} (a)'))).toEqual({ issue: 'checks_failed', args: ['12', 'test: {0} (a)'] });
  expect(readIssue('fatal: something else')).toBeUndefined();
});
