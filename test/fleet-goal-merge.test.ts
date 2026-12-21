import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { previewPlan, proposePlan } from '../src/fleet-plan';
import { GoalReview, type CheckedGoal } from '../src/main/fleet/goal-review';
import { combineGoal, goalBranch, prepareGoal, type CombineTask } from '../src/main/fleet/goal-merge';

vi.mock('electron', () => ({ safeStorage: {} }));
import { makeGoalCopy } from '../src/main/fleet/goal-copy';

let directory: string;
let root: string;
let checked: CheckedGoal;
const id = 'a1b2c3d4-0000-4000-8000-000000000000';
const model = 'local/reader-7b';
const signal = new AbortController().signal;
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const plan = () => proposePlan('Explain the new receipt column', root, 2);

async function copy(number: number) {
  const made = await makeGoalCopy(checked, number, directory, signal);
  return { made, root: made.root };
}
const task = (number: number, root: string | undefined, done = true): CombineTask => {
  const part = checked.plan.tasks[number - 1];
  return { number, name: part.name, scope: part.scope, after: part.after, root, done };
};
const combine = (tasks: CombineTask[]) => combineGoal({ id, folder: checked.pin.folder, commit: checked.pin.commit, tasks }, () => 7);

beforeEach(async () => {
  directory = await realpath(await mkdtemp(join(tmpdir(), 'orbit-goal-merge-')));
  root = join(directory, 'Receipts');
  await mkdir(root);
  git('init', '--quiet', '--initial-branch=main');
  git('config', 'user.name', 'Orcaonmars');
  git('config', 'user.email', '338427511+orcaonmars@users.noreply.github.com');
  git('config', 'core.autocrlf', 'false');
  for (const { scope } of plan().tasks) {
    await mkdir(join(root, scope));
    await writeFile(join(root, scope, 'notes.md'), 'first line\n');
  }
  await writeFile(join(root, 'src', 'old.md'), 'remove me\n');
  git('add', '-A');
  git('commit', '--quiet', '-m', 'First column');
  const review = new GoalReview(() => 2, async () => [model], () => 1);
  review.picked(root);
  checked = await review.take((await review.check(plan(), model)).id);
});
afterEach(async () => { await rm(directory, { recursive: true, force: true, maxRetries: 5 }); });

it('plans dependent tasks after the ones they wait for', () => {
  expect(previewPlan(plan(), 2).waves).toEqual([[1, 2], [3]]);
  expect(checked.waves).toEqual([[1, 2], [3]]);
});

it('commits passing tasks in plan order onto a new branch and leaves the owner’s folder alone', async () => {
  await writeFile(join(root, 'src', 'notes.md'), 'owner draft\n');
  const first = await copy(1);
  const second = await copy(2);
  const third = await copy(3);
  await writeFile(join(first.made.workspace.directory, 'notes.md'), 'edited by task 1\n');
  await writeFile(join(first.made.workspace.directory, 'new.md'), 'created by task 1\n');
  await rm(join(first.made.workspace.directory, 'old.md'));
  await writeFile(join(second.made.workspace.directory, 'notes.md'), 'edited by task 2\n');

  const result = await combine([task(1, first.root), task(2, second.root), task(3, third.root)]);
  const branch = goalBranch(id);
  expect(result).toMatchObject({ branch, at: 7, parts: [
    { number: 1, state: 'combined', paths: ['src/new.md', 'src/notes.md', 'src/old.md'] },
    { number: 2, state: 'combined', paths: ['test/notes.md'] },
    { number: 3, state: 'unchanged' },
  ] });
  expect(git('rev-parse', branch)).toBe(result.commit);
  expect(git('log', '--format=%s', branch, '-3').split('\n')).toEqual([
    'Task 2: ' + checked.plan.tasks[1].name, 'Task 1: ' + checked.plan.tasks[0].name, 'First column',
  ]);
  expect(git('log', '--format=%an', '-1', branch)).toBe('Orcaonmars');
  expect(git('show', branch + ':src/notes.md')).toBe('edited by task 1');
  expect(git('show', branch + ':src/new.md')).toBe('created by task 1');
  expect(git('show', branch + ':test/notes.md')).toBe('edited by task 2');
  expect(() => git('cat-file', '-e', branch + ':src/old.md')).toThrow();
  expect(git('show', branch + ':docs/notes.md')).toBe('first line');
  // The owner's branch, index and draft are as they were.
  expect(git('branch', '--show-current')).toBe('main');
  expect(git('rev-parse', 'HEAD')).toBe(checked.pin.commit);
  expect(await readFile(join(root, 'src', 'notes.md'), 'utf8')).toBe('owner draft\n');
  expect(git('diff', '--cached', '--name-only')).toBe('');
  await expect(combine([task(1, first.root)])).rejects.toThrow(/already exists/);
});

it('leaves out a failed task and anything that waits for it', async () => {
  const first = await copy(1);
  const second = await copy(2);
  await writeFile(join(first.made.workspace.directory, 'notes.md'), 'edited by task 1\n');
  await writeFile(join(second.made.workspace.directory, 'notes.md'), 'half done\n');
  const result = await combine([task(1, first.root), task(2, second.root, false), task(3, undefined, false)]);
  expect(result.parts.map(part => [part.number, part.state])).toEqual([[1, 'combined'], [2, 'skipped'], [3, 'skipped']]);
  expect(result.parts[1].note).toMatch(/didn’t finish/);
  expect(git('show', result.branch + ':test/notes.md')).toBe('first line');
});

it('skips a finished task whose dependency was left out', async () => {
  const third = await copy(3);
  await writeFile(join(third.made.workspace.directory, 'notes.md'), 'docs\n');
  const result = await combine([task(1, undefined, false), task(2, undefined, false), task(3, third.root)]);
  expect(result.parts[2]).toMatchObject({ state: 'skipped', note: 'Waits for task 1, which wasn’t combined.' });
  expect(result.branch).toBeUndefined();
  expect(git('branch', '--list')).toBe('* main');
});

it('flags two tasks that change the same file as a conflict and keeps the first', async () => {
  const first = await copy(1);
  const again = await copy(1);
  await writeFile(join(first.made.workspace.directory, 'notes.md'), 'first version\n');
  await writeFile(join(again.made.workspace.directory, 'notes.md'), 'second version\n');
  const clash = { ...task(1, again.root), number: 2, name: 'Rewrite the same notes', after: [] };
  const result = await combine([task(1, first.root), clash]);
  expect(result.parts[1]).toMatchObject({ state: 'conflict', paths: ['src/notes.md'], note: 'Changes the same files as task 1.' });
  expect(git('show', result.branch + ':src/notes.md')).toBe('first version');
  expect(git('log', '--format=%s', result.branch!, '-1')).toBe('Task 1: ' + checked.plan.tasks[0].name);
});

it('refuses a copy that changed files outside its folder', async () => {
  const first = await copy(1);
  const second = await copy(2);
  // Files outside the folder are hidden in the copy, so an edit there never shows up. A new file would.
  await writeFile(join(first.root, 'docs', 'notes.md'), 'hidden edit\n').catch(() => {});
  await mkdir(join(first.root, 'extra'), { recursive: true });
  await writeFile(join(first.root, 'extra', 'new.md'), 'outside\n');
  await writeFile(join(second.made.workspace.directory, 'notes.md'), 'fine\n');
  const result = await combine([task(1, first.root), task(2, second.root)]);
  expect(result.parts[0]).toMatchObject({ state: 'refused', note: 'Changed files outside its folder.' });
  expect(result.parts[1]).toMatchObject({ state: 'combined' });
});

it('prepares the real candidate objects without creating a ref or modifying the owner checkout and index', async () => {
  const first = await copy(1);
  const second = await copy(2);
  await writeFile(join(first.made.workspace.directory, 'notes.md'), 'prepared first\n');
  await writeFile(join(second.made.workspace.directory, 'notes.md'), 'prepared second\n');
  await writeFile(join(root, 'owner-staged.txt'), 'already staged\n');
  git('add', 'owner-staged.txt');
  await writeFile(join(root, 'src', 'notes.md'), 'uncommitted owner draft\n');
  const ownerHead = git('rev-parse', 'HEAD'), branch = git('branch', '--show-current');
  const ownerRefs = git('for-each-ref', '--format=%(refname) %(objectname)');
  const ownerIndex = await readFile(join(root, '.git', 'index'));
  const candidate = await prepareGoal({
    id, folder: checked.pin.folder, commit: checked.pin.commit, tasks: [task(1, first.root), task(2, second.root)],
  });
  expect(candidate.branch).toBe(goalBranch(id));
  expect(candidate.commit).toMatch(/^[a-f0-9]{40}$/);
  expect(git('cat-file', '-t', candidate.commit!)).toBe('commit');
  expect(git('rev-list', '--count', checked.pin.commit + '..' + candidate.commit)).toBe('2');
  expect(git('diff-tree', '--no-commit-id', '--name-only', '-r', checked.pin.commit, candidate.commit!).split(/\r?\n/))
    .toEqual(['src/notes.md', 'test/notes.md']);
  expect(git('show', candidate.commit + ':src/notes.md')).toBe('prepared first');
  expect(git('show', candidate.commit + ':test/notes.md')).toBe('prepared second');
  expect(git('for-each-ref', '--format=%(refname) %(objectname)')).toBe(ownerRefs);
  expect(git('branch', '--show-current')).toBe(branch);
  expect(git('rev-parse', 'HEAD')).toBe(ownerHead);
  expect(await readFile(join(root, '.git', 'index'))).toEqual(ownerIndex);
  expect(await readFile(join(root, 'src', 'notes.md'), 'utf8')).toBe('uncommitted owner draft\n');
});

it('preserves ordinary Combine from the checked base after the owner has detached at another commit', async () => {
  const first = await copy(1);
  await writeFile(join(first.made.workspace.directory, 'notes.md'), 'approved legacy candidate\n');
  git('commit', '--allow-empty', '--quiet', '-m', 'Newer original branch change');
  const live = git('rev-parse', 'HEAD');
  git('checkout', '--quiet', '--detach', live);
  const before = await readFile(join(root, '.git', 'index'));
  const result = await combine([task(1, first.root)]);
  expect(result).toMatchObject({ branch: goalBranch(id), at: 7 });
  expect(git('rev-parse', result.branch + '^')).toBe(checked.pin.commit);
  expect(git('rev-parse', 'HEAD')).toBe(live);
  expect(git('branch', '--show-current')).toBe('');
  expect(git('rev-parse', 'refs/heads/main')).toBe(live);
  expect(await readFile(join(root, '.git', 'index'))).toEqual(before);
});
