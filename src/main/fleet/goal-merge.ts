import { lstat, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FleetGoalCombine, FleetGoalPart } from '../../fleet-types';
import { inPlace, linkInside, outsideLink, readInside } from '../links';
import { projectGit } from './goal-review';

/** One finished or unfinished task copy. Only the plan scheduler fills this in, never the renderer or a phone. */
export interface CombineTask { number: number; name: string; scope: string; after: number[]; root?: string; done: boolean }
export interface CombineInput { id: string; folder: string; commit: string; tasks: CombineTask[] }

export type Change = { path: string; hash?: string; mode?: string };

const fileLimit = 4 * 1024 * 1024;
const listLimit = 512;

/** Read a copy's changes against its own index. Skipped files stay out of status, so only real edits appear. */
export async function changes(task: Pick<CombineTask, 'root' | 'scope'>): Promise<Change[] | string> {
  // Before Git looks, because it lists and reads the files behind a junction as if they were in the copy.
  const link = await inPlace(task.root!).then(there => there ? linkInside(task.root!) : task.scope).catch(cause => { throw new Error('Couldn’t read this task’s copy.', { cause }); });
  if (link) return outsideLink(link);
  const git = projectGit(task.root!, true);
  const status = (await git(['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames'])).split('\0').filter(Boolean);
  if (status.length > listLimit) return 'Too many changed files to combine here. Check the copy yourself.';
  // Status leaves out files this copy never had and files the project ignores, so a worker's work there would vanish unseen.
  for (const row of (await git(['ls-files', '-v', '-z', '--', ':(literal)' + task.scope])).split('\0')) {
    if (row.startsWith('S ') && await lstat(join(task.root!, row.slice(2))).catch(() => undefined)) return 'Wrote over a file its copy leaves out: ' + row.slice(2) + '. Use another name.';
  }
  const ignored = (await git(['ls-files', '-z', '--others', '--ignored', '--exclude-standard'])).split('\0')[0];
  if (ignored) return 'Added a file this project ignores in Git: ' + ignored + '. Use another name.';
  const result: Change[] = [];
  for (const row of status) {
    const code = row.slice(0, 2);
    const path = row.slice(3);
    if (!path.startsWith(task.scope + '/') || path.split('/').some(part => !part || part === '.' || part === '..')) {
      return 'Changed files outside its folder.';
    }
    if (code.includes('D')) { result.push({ path }); continue; }
    const info = await lstat(join(task.root!, path)).catch(() => undefined);
    if (!info?.isFile() || info.size > fileLimit) return 'Changed something that isn’t a regular text file: ' + path;
    const bytes = await readInside(task.root!, path).catch(cause => { throw new Error('Couldn’t read ' + path + '.', { cause }); });
    if (!bytes) return outsideLink(path);
    const hash = (await git(['hash-object', '-w', '--stdin'], bytes)).trim();
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(hash)) return 'Couldn’t read ' + path + '.';
    result.push({ path, hash });
  }
  return result.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

/** Local identity if the project sets one; global settings stay unread, like every other plan step. */
export async function identity(git: ReturnType<typeof projectGit>) {
  const read = async (key: string) => (await git(['config', '--get', key]).catch(() => '')).trim();
  const [name, email] = await Promise.all([read('user.name'), read('user.email')]);
  const safe = (value: string, fallback: string) => value && value.length <= 200 && !/[\p{Cc}<>]/u.test(value) ? value : fallback;
  const who = safe(name, 'Orbit Fleet');
  const where = safe(email, 'fleet@orbit.invalid');
  return { GIT_AUTHOR_NAME: who, GIT_AUTHOR_EMAIL: where, GIT_COMMITTER_NAME: who, GIT_COMMITTER_EMAIL: where };
}

export const goalBranch = (id: string) => 'orbit/goal-' + id.replace(/[^a-f0-9]/gi, '').slice(0, 8).toLowerCase();

type PreparedGoal = Readonly<{ branch: string; commit?: string; parts: FleetGoalPart[] }>;

/** Inspect and build the existing combined objects without creating any reachable ref. Not authority to publish. */
export function prepareGoal(input: CombineInput): Promise<PreparedGoal> {
  return prepare(input, projectGit(input.folder));
}

/**
 * Check each task, then prepare the passing commits in plan order from the plan's commit.
 * Only Git plumbing runs: no checkout, merge driver, hook or push, and the owner's working folder is untouched.
 * A task that touches a path another task already changed is a conflict and is left out whole.
 */
async function prepare(input: CombineInput, git: ReturnType<typeof projectGit>): Promise<PreparedGoal> {
  const branch = goalBranch(input.id);
  if ((await git(['rev-parse', '--verify', '--quiet', 'refs/heads/' + branch]).catch(() => '')).trim()) {
    throw new Error(`A branch named ${branch} already exists. Rename or delete it, then try again.`);
  }
  const parts: FleetGoalPart[] = [];
  const combined = new Set<number>();
  const touched = new Map<string, number>();
  const ready: { task: CombineTask; list: Change[] }[] = [];

  for (const task of [...input.tasks].sort((a, b) => a.number - b.number)) {
    const row = { number: task.number, name: task.name };
    const waiting = task.after.find(n => !combined.has(n));
    if (!task.done || !task.root) { parts.push({ ...row, state: 'skipped', note: 'The task didn’t finish.' }); continue; }
    if (waiting) { parts.push({ ...row, state: 'skipped', note: `Waits for task ${waiting}, which wasn’t combined.` }); continue; }
    const list = await changes(task).catch(() => 'Couldn’t read this task’s copy.');
    if (typeof list === 'string') { parts.push({ ...row, state: 'refused', note: list }); continue; }
    if (!list.length) { parts.push({ ...row, state: 'unchanged' }); combined.add(task.number); continue; }
    const clash = list.filter(change => touched.has(change.path));
    if (clash.length) {
      parts.push({ ...row, state: 'conflict', paths: clash.map(change => change.path).slice(0, 20),
        note: `Changes the same files as task ${touched.get(clash[0].path)}.` });
      continue;
    }
    for (const change of list) touched.set(change.path, task.number);
    combined.add(task.number);
    ready.push({ task, list });
    parts.push({ ...row, state: 'combined', paths: list.map(change => change.path).slice(0, 20) });
  }
  if (!ready.length) return { branch, parts };

  // A private index file keeps the project's own index and working folder exactly as they were.
  const scratch = await mkdtemp(join(tmpdir(), 'orbit-goal-'));
  try {
    const people = await identity(git);
    const staged = projectGit(input.folder, false, { GIT_INDEX_FILE: join(scratch, 'index'), ...people });
    await staged(['read-tree', input.commit]);
    let parent = input.commit;
    for (const { task, list } of ready) {
      for (const change of list) {
        if (!change.hash) { await staged(['update-index', '--force-remove', '--', change.path]); continue; }
        const existing = await staged(['ls-tree', '-z', input.commit, '--', ':(literal)' + change.path]);
        const mode = existing.startsWith('100755 ') ? '100755' : '100644';
        await staged(['update-index', '--add', '--cacheinfo', `${mode},${change.hash},${change.path}`]);
      }
      const tree = (await staged(['write-tree'])).trim();
      const title = ('Task ' + task.number + ': ' + task.name).replace(/[\p{Cc}]/gu, ' ').slice(0, 200);
      parent = (await staged(['commit-tree', tree, '-p', parent, '-m', title])).trim();
    }
    return { branch, commit: parent, parts };
  } finally {
    await rm(scratch, { recursive: true, force: true }).catch(() => {});
  }
}

/** Ordinary PC Combine keeps its original consent, pinned commit, accepted subset, and create-only ref behavior. */
export async function combineGoal(input: CombineInput, now = Date.now): Promise<FleetGoalCombine> {
  const git = projectGit(input.folder);
  const { branch, commit, parts } = await prepare(input, git);
  if (!commit) return { parts, at: now() };
  // An empty old value means the branch must not exist yet, so a racing branch is never overwritten.
  await git(['update-ref', 'refs/heads/' + branch, commit, '']);
  return { branch, commit, parts, at: now() };
}
