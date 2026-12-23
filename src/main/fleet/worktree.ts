import { lstat, mkdir, realpath, rm } from 'node:fs/promises';
import { basename, join, relative, resolve } from 'node:path';
import type { FleetWorktree } from '../../fleet-types';
import { gitIn } from '../git';
import { inPlace, linkOnTheWay, outsideLink, removeFolder } from '../links';

/** Lowercase words joined by dashes, short enough for a branch name. */
export function branchSlug(title: string) {
  const slug = title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  return slug || 'task';
}

export function branchFor(title: string, taskId: string) {
  return 'orbit/' + branchSlug(title) + '-' + taskId.replace(/[^a-z0-9]/gi, '').slice(0, 6).toLowerCase();
}

/** Where the separate copies are kept, inside Orbit's data folder. */
export const copiesFolder = (userData: string) => join(userData, 'worktrees');

/**
 * Gives a fleet task its own checkout: a git worktree on a new branch, started from the folder's
 * last commit, so tasks running side by side never edit the same files. Uncommitted work in the
 * original folder stays there.
 */
export async function createWorktree(source: string, userData: string, taskId: string, title: string, git = gitIn) {
  const inSource = git(source);
  let top: string, prefix: string;
  try {
    [top, prefix = ''] = (await inSource(['rev-parse', '--show-toplevel', '--show-prefix'])).split(/\r?\n/);
  } catch (error) {
    if (error instanceof Error && 'git' in error) throw new Error('A separate copy needs a folder inside a Git repository.');
    throw error;
  }
  try {
    await inSource(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
  } catch (error) {
    if (error instanceof Error && 'git' in error) throw new Error('Make a first commit in this repository, then start the task in a separate copy.');
    throw error;
  }
  const parent = copiesFolder(userData);
  await mkdir(parent, { recursive: true });
  const root = join(parent, taskId.slice(0, 8));
  const branch = branchFor(title, taskId);
  await git(top)(['worktree', 'add', '--quiet', '-b', branch, root, 'HEAD'], { timeout: 120_000 });
  const worktree: FleetWorktree = { root, branch, source };
  // The last commit can have a link where the owner now has a folder.
  const link = await linkOnTheWay(root, [prefix]);
  if (link) {
    await finishWorktree(worktree, title, 'discard', git).catch(() => undefined);
    throw new Error(outsideLink(link));
  }
  return { worktree, directory: prefix ? join(root, ...prefix.split('/').filter(Boolean)) : root };
}

/**
 * Ends a task's separate copy. 'keep' commits anything left uncommitted to the task's branch, then
 * removes the checkout, so the branch holds all the work. 'discard' removes the checkout and the branch.
 */
export async function finishWorktree(worktree: FleetWorktree, title: string, mode: 'keep' | 'discard', git = gitIn) {
  const inCopy = git(worktree.root);
  const inSource = git(worktree.source);
  // Git's record of a copy can be gone while the folder is still there, for example when a file in it was open.
  const forgotten = async () => {
    const lines = (await inSource(['worktree', 'list', '--porcelain'])).split(/\r?\n/);
    return !lines.some(line => line.startsWith('worktree ') && basename(line.slice(9)) === basename(worktree.root));
  };
  let committed = false;
  // Only a missing folder means the copy is gone. Any other failure could hide unsaved work, so nothing is removed.
  let exists = await lstat(worktree.root).then(() => true, (error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return false;
    throw error;
  });
  if (exists) {
    try {
      const top = (await inCopy(['rev-parse', '--show-toplevel'])).trim();
      // A link in place of the copy, or a copy without its .git file, can make Git answer for another folder.
      if (!await inPlace(worktree.root) || relative(await realpath(top), await realpath(worktree.root))) throw new Error('Git answered for another folder.');
    } catch (error) {
      const linked = await inPlace(worktree.root).then(there => !there, () => false);
      if (mode !== 'discard' || !(linked || await forgotten())) throw new Error('Git could not read the separate copy, so nothing was removed. Check the copy\'s folder, then try again.', { cause: error });
      await removeFolder(worktree.root);
      exists = false;
    }
  }
  if (mode === 'keep' && exists) {
    // A program in the copy can switch it to another branch. Saving there would change that branch instead of the task's own.
    const head = await inCopy(['symbolic-ref', '--quiet', 'HEAD']).then(name => name.trim(), error => { if (error instanceof Error && 'git' in error) return ''; throw error; });
    if (head !== 'refs/heads/' + worktree.branch) throw new Error(`The copy is no longer on its branch, so nothing was saved or removed. Switch it back to ${worktree.branch}, then try again.`);
    const listed = (await inCopy(['status', '--porcelain', '-z', '--no-renames', '--untracked-files=all'])).split('\0').filter(Boolean);
    if (listed.length) {
      const link = await linkOnTheWay(worktree.root, listed.map(row => row.slice(3)));
      if (link) throw new Error(outsideLink(link));
      await inCopy(['add', '-A']);
      // A program that a command left running can still have changed the files, so look at what Git took.
      const taken = (await inCopy(['diff', '--cached', '--name-only', '--no-renames', '-z'])).split('\0').filter(Boolean);
      const late = await linkOnTheWay(worktree.root, taken);
      if (late) {
        await inCopy(['reset', '--quiet']);
        throw new Error(outsideLink(late));
      }
      await inCopy(['commit', '--quiet', '-m', 'Work from the Orbit task "' + title.replace(/["\s]+/g, ' ').trim() + '"'], { timeout: 120_000 });
      committed = true;
    }
  }
  if (exists) {
    if (mode === 'keep') {
      // Git refuses to remove a copy with unsaved work or submodules, so ask it only then. Orbit deletes the files itself, because Git on Windows can leave a copy with a junction in it behind.
      const unsaved = (await inCopy(['status', '--porcelain', '--untracked-files=all', '--ignore-submodules=none'])).trim();
      const modules = await lstat(resolve(worktree.root, (await inCopy(['rev-parse', '--git-path', 'modules'])).trim())).catch(() => undefined);
      // A submodule can hold commits of its own. A list that is too long to read is Git's to judge.
      const nested = unsaved || modules || await inCopy(['ls-files', '--stage', '--abbrev=7']).then(rows => /^160000 /m.test(rows), () => true);
      if (nested) await inSource(['worktree', 'remove', worktree.root], { timeout: 120_000 });
    }
    // Without its .git file, a copy that is only half deleted is never taken for the task's work.
    await rm(join(worktree.root, '.git'), { force: true });
    await inSource(['worktree', 'prune']);
    await removeFolder(worktree.root);
  } else await inSource(['worktree', 'prune']);
  if (mode === 'discard') {
    try { await inSource(['branch', '-D', worktree.branch]); } catch (error) { if (!(error instanceof Error && 'git' in error)) throw error; }
  }
  return { branch: worktree.branch, committed };
}
