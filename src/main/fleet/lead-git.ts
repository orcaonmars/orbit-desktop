import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { WorkspaceChange } from '../../shared';
import { gitIn } from '../git';
import { removeFolder } from '../links';
import { Workspace } from '../workspace';
import { identity, type Change } from './goal-merge';
import { projectFolders } from './goal-planner';
import { projectGit } from './goal-review';

export interface LeadPin { folder: string; workspaceId: string; commit: string }

const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
/** Keeps finished work reachable while a run is going. It is not a branch, so no checkout can be sitting on it. */
export const leadRef = (id: string) => 'refs/orbit/lead/' + id;
export const leadBranch = (id: string) => 'orbit/lead-' + id.slice(0, 8);
export const samePath = (path: string) => path.normalize().toLowerCase();

/** The project may switch branches while workers run. Its identity on disk and the reviewed commit must not change. */
export async function openPinned(pin: LeadPin) {
  const workspace = await Workspace.open(pin.folder, pin.workspaceId);
  if (workspace.directory !== pin.folder) throw new Error('The project folder changed. Start a new run.');
  return projectGit(workspace.directory);
}

/** Folders a worker copy can hold: 1 to 128 committed files and 4 MB, the same limits as the copy itself. */
export async function leadFolders(folder: string, commit: string) {
  const sizes = new Map<string, { files: number; bytes: number }>();
  for (const row of (await projectGit(folder)(['ls-tree', '-r', '-l', '-z', commit])).split('\0')) {
    const item = /^100(?:644|755) blob [a-f0-9]+ +([0-9]+)\t(.+)$/su.exec(row);
    if (!item) continue;
    const parts = item[2].split('/');
    for (let depth = 1; depth < parts.length; depth++) {
      const path = parts.slice(0, depth).join('/');
      const total = sizes.get(path) ?? { files: 0, bytes: 0 };
      sizes.set(path, { files: total.files + 1, bytes: total.bytes + Number(item[1]) });
    }
  }
  return (await projectFolders(folder, commit)).filter(path => {
    const total = sizes.get(path);
    return total && total.files <= 128 && total.bytes <= 4 * 1024 * 1024;
  });
}

export async function readRef(folder: string, ref: string) {
  const value = (await projectGit(folder)(['for-each-ref', '--format=%(refname) %(objectname)', ref])).split('\n')
    .find(row => row.startsWith(ref + ' '))?.slice(ref.length + 1).trim();
  return value && oid.test(value) ? value : undefined;
}

/** Whether a branch is open in the project or one of its worktrees. Moving it then would make those files look changed. */
export async function branchOpen(folder: string, branch: string) {
  return (await projectGit(folder)(['worktree', 'list', '--porcelain'])).split('\n').includes('branch refs/heads/' + branch);
}

/** Say why Git couldn't write, in fixed words, because its own text can name local paths. */
export function notSaved(error: unknown): never {
  const { cause } = (error ?? {}) as { cause?: unknown };
  if (typeof cause !== 'string') throw error;
  const why = /but expected|reference already exists/i.test(cause) ? ' The saved results changed outside Pagoda.'
    : /no space left/i.test(cause) ? ' The drive is full.'
    : /\.lock'?: File exists/i.test(cause) ? ' Another program is using the project’s Git files, or left a lock file behind.'
    : /permission denied/i.test(cause) ? ' It isn’t allowed to write to the project’s Git files.' : '';
  throw new Error('Git couldn’t save the result.' + why, { cause });
}

/** Move a ref only from the value this run last wrote. An empty old value means it must not exist yet. */
export async function moveRef(folder: string, ref: string, next: string, previous = '') {
  await projectGit(folder)(['update-ref', '--no-deref', ref, next, previous]).catch(notSaved);
}

export async function dropRef(folder: string, ref: string, previous: string) {
  await projectGit(folder)(['update-ref', '--no-deref', '-d', ref, previous]);
}

/** Git with an index of its own, in a scratch folder that goes afterwards. The owner's index isn't used. */
export async function withIndex<T>(folder: string, work: (git: ReturnType<typeof projectGit>, scratch: string) => Promise<T>) {
  const scratch = await mkdtemp(join(tmpdir(), 'orbit-lead-'));
  try {
    return await work(projectGit(folder, false, { GIT_INDEX_FILE: join(scratch, 'index'), ...await identity(projectGit(folder)) }), scratch);
  } finally {
    await rm(scratch, { recursive: true, force: true }).catch(() => {});
  }
}

/** The first few of a list of files, for a sentence. */
export const named = (paths: string[]) => paths.slice(0, 5).join(', ') + (paths.length > 5 ? ' and ' + (paths.length - 5) + ' more' : '');

const title = (text: string) => text.replace(/\p{Cc}/gu, ' ').trim().slice(0, 200);

/** One commit holding exactly these changes on top of `parent`. Objects only: no ref, checkout, hook or merge driver. */
export function stackCommit(folder: string, parent: string, list: Change[], message: string) {
  return withIndex(folder, async git => {
    await git(['read-tree', parent]);
    for (const change of list) {
      if (!change.hash) { await git(['update-index', '--force-remove', '--', change.path]); continue; }
      const existing = await git(['ls-tree', '-z', parent, '--', ':(literal)' + change.path]);
      const mode = change.mode ?? (existing.startsWith('100755 ') ? '100755' : '100644');
      await git(['update-index', '--add', '--cacheinfo', `${mode},${change.hash},${change.path}`]);
    }
    const tree = (await git(['write-tree'])).trim();
    return (await git(['commit-tree', tree, '-p', parent, '-m', title(message)])).trim();
  }).catch(notSaved);
}

/** The files of a commit. Unlike the commit's own hash, this is the same whenever the files are. */
export async function treeOf(folder: string, commit: string) {
  return (await projectGit(folder)(['rev-parse', '--verify', commit + '^{tree}'])).trim();
}

export async function changedPaths(folder: string, from: string, to: string) {
  if (from === to) return [];
  return (await projectGit(folder)(['diff-tree', '-r', '-z', '--no-renames', '--name-only', from, to])).split('\0').filter(Boolean);
}

/** Paths in `list` that someone else also changed between the worker's starting point and the current candidate. */
export async function clashes(folder: string, base: string, tip: string, list: Pick<Change, 'path'>[]) {
  const others = new Set((await changedPaths(folder, base, tip)).map(samePath));
  return list.filter(change => others.has(samePath(change.path))).map(change => change.path);
}

/** The whole difference, or only that of the given files. */
export async function patchText(folder: string, from: string, to: string, limit: number, paths: string[] = []) {
  const text = await projectGit(folder)(['diff-tree', '-r', '-p', '--no-ext-diff', '--no-textconv', '--no-renames', '--no-color', from, to, ...(paths.length ? ['--', ...paths.map(path => ':(literal)' + path)] : [])]);
  return text.length > limit ? text.slice(0, limit) + '\n[Diff shortened]' : text;
}

/** What a change did to these files, whole files first come, first served. `cut` names the ones that are shortened or left out. */
export async function earlierChange(folder: string, from: string, to: string, paths: string[], limit: number) {
  const parts: string[] = [], cut: string[] = [];
  let left = limit;
  for (const path of paths) {
    const text = left > 0 ? await patchText(folder, from, to, left, [path]) : '';
    if (!text || text.length > left) cut.push(path);
    if (text) parts.push(text);
    left -= text.length;
  }
  return { text: parts.join('\n'), cut };
}

/** Files first, so Git only has to forget the copy. If that fails, Git isn't asked to go on with it. */
export async function removeCopy(folder: string, root: string) {
  await removeFolder(root).then(() => projectGit(folder)(['worktree', 'remove', '--force', root])).catch(() => undefined);
}

const previewLimit = 128 * 1024;

async function blobText(git: ReturnType<typeof projectGit>, commit: string, path: string): Promise<string | null | undefined> {
  const row = await git(['ls-tree', '-l', '-z', commit, '--', ':(literal)' + path]);
  if (!row) return null;
  const item = /^100(?:644|755) blob ([a-f0-9]+) +([0-9]+)\t/.exec(row);
  if (!item || Number(item[2]) > previewLimit) return undefined;
  const text = await git(['cat-file', 'blob', item[1]]);
  return text.includes('\0') || text.includes('�') ? undefined : text;
}

/** One line of a file in a commit, or nothing when it has no such line. */
export async function fileLine(folder: string, commit: string, path: string, line: number) {
  return (await blobText(projectGit(folder), commit, path))?.split(/\r?\n/)[line - 1];
}

/** Each path's text on both sides. A file that is too large or isn't text has no preview. */
export async function fileChanges(folder: string, from: string, to: string, paths: string[]) {
  const git = projectGit(folder);
  const files: { path: string; change?: WorkspaceChange }[] = [];
  for (const path of paths) {
    const [before, after] = await Promise.all([blobText(git, from, path), blobText(git, to, path)]);
    files.push({ path, ...(before !== undefined && after !== undefined ? { change: { path, before, after } } : {}) });
  }
  return files;
}

/** The changes between two commits in the same form a worker's copy gives. */
export async function commitChanges(folder: string, from: string, to: string): Promise<Change[]> {
  const raw = (await projectGit(folder)(['diff-tree', '-r', '-z', '--no-renames', '--raw', '--no-abbrev', from, to])).split('\0');
  const list: Change[] = [];
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const [, mode, , hash, state] = raw[i].split(' ');
    list.push(state === 'D' ? { path: raw[i + 1] } : { path: raw[i + 1], hash, mode });
  }
  return list;
}

export interface PreparedApply { branch: string; from: string; to: string; tree: string; moved: boolean; files: { path: string; change?: WorkspaceChange }[];
  /** Files in this result that the owner's checks rely on. Filled in for the review. */
  touched?: string[] }

export const isAncestor = (git: ReturnType<typeof projectGit>, older: string, newer: string) =>
  git(['merge-base', '--is-ancestor', older, newer]).then(() => true, () => false);

export async function currentBranch(folder: string) {
  const git = projectGit(folder);
  const ref = (await git(['symbolic-ref', '--quiet', 'HEAD']).catch(() => '')).trim();
  if (!ref.startsWith('refs/heads/')) throw new Error('Switch the project to a branch first.');
  return { branch: ref.slice('refs/heads/'.length), commit: (await git(['rev-parse', '--verify', 'HEAD^{commit}'])).trim() };
}

/** The owner's branch and the finished work both changed these files. `from` is the owner's commit. */
export class SharedFiles extends Error {
  constructor(readonly paths: string[], readonly from: string) {
    super('Your branch changed the same files since the plan was reviewed: ' + named(paths) + '. Have a worker redo these on top of your version, merge the candidate branch yourself, or start a new run.');
  }
}

/** A commit with the finished work on top of the owner's commit. Files in `except` stay as the owner has them. Objects only: no ref or checkout changes. */
export function carryOver(pin: LeadPin, from: string, candidate: string, message: string, except: string[] = []) {
  const theirs = new Set(except.map(samePath));
  return withIndex(pin.folder, async index => {
    await index(['read-tree', from]);
    for (const { path, hash, mode } of await commitChanges(pin.folder, pin.commit, candidate)) {
      if (theirs.has(samePath(path))) continue;
      if (!hash) await index(['update-index', '--force-remove', '--', path]);
      else await index(['update-index', '--add', '--cacheinfo', `${mode},${hash},${path}`]);
    }
    const tree = (await index(['write-tree'])).trim();
    return (await index(['commit-tree', tree, '-p', from, '-p', candidate, '-m', message])).trim();
  });
}

/**
 * Build what applying would produce, without touching the owner's branch, index or files. If the branch has moved since
 * the plan was reviewed, only changes to files nobody else touched are carried over. A shared file is refused, never merged.
 */
export async function prepareApply(pin: LeadPin, candidate: string): Promise<PreparedApply | 'applied'> {
  const git = await openPinned(pin);
  const { branch, commit: from } = await currentBranch(pin.folder);
  if (await isAncestor(git, candidate, from)) return 'applied';
  if (!await isAncestor(git, pin.commit, from)) throw new Error('This branch doesn’t contain the commit the plan was reviewed against. Switch back to that branch first.');
  const ours = await changedPaths(pin.folder, pin.commit, candidate);
  let to = candidate;
  if (from !== pin.commit) {
    // A file that already has the finished text, such as after a squash merge by hand, is no clash.
    const differs = new Set(await changedPaths(pin.folder, from, candidate));
    if (ours.every(path => !differs.has(path))) return 'applied';
    const shared = await clashes(pin.folder, pin.commit, from, ours.filter(path => differs.has(path)).map(path => ({ path })));
    if (shared.length) throw new SharedFiles(shared, from);
    to = await carryOver(pin, from, candidate, 'Apply reviewed Fleet work');
  }
  const paths = await changedPaths(pin.folder, from, to);
  if (!paths.length) throw new Error('The finished work leaves every file as it was, so there is nothing to apply.');
  const files = await fileChanges(pin.folder, from, to, paths);
  const tree = await treeOf(pin.folder, to);
  return { branch, from, to, tree, moved: from !== pin.commit, files };
}

/**
 * The only step that changes the owner's branch and files. A fast-forward to the exact reviewed commit: Git itself refuses
 * if the branch moved or if it would overwrite uncommitted work or an ignored file. Uses the owner's Git settings, but runs no hooks and never pushes.
 */
export async function fastForward(pin: LeadPin, review: Pick<PreparedApply, 'branch' | 'from' | 'to'>) {
  await openPinned(pin);
  const now = await currentBranch(pin.folder);
  if (now.branch !== review.branch || now.commit !== review.from) throw new Error('Your branch changed after this review. Review the changes again.');
  try {
    await gitIn(pin.folder)(['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', 'merge', '--ff-only', '--no-autostash', '--no-overwrite-ignore', '--quiet', review.to],
      { timeout: 120_000 });
  } catch {
    const after = await currentBranch(pin.folder).catch(() => undefined);
    if (after?.commit === review.to) return;
    throw new Error('Git left your branch as it was. Commit or move your own changes to these files, then review again.');
  }
}
