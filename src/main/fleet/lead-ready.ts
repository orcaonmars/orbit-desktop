import { lstat, statfs } from 'node:fs/promises';
import { join, parse } from 'node:path';
import { projectGit } from './goal-review';

const megabyte = 1024 * 1024;
/** Kept free for worker copies, Git's own files and the saved run. */
export const spaceReserve = 500 * megabyte;

/** Free bytes for this account, or nothing when the drive doesn't say. */
export const freeSpace = async (folder: string): Promise<number | undefined> => {
  try { const { bavail, bsize } = await statfs(folder); return bavail * bsize; } catch { return; }
};

/** Why there isn't room on one of these drives. A drive that doesn't report its space is not a reason to stop. */
export async function spaceProblem(folders: string[], need = spaceReserve, free = freeSpace) {
  for (const folder of folders) {
    const left = await free(folder);
    if (left !== undefined && left < need) {
      return 'Only ' + Math.floor(left / megabyte) + ' MB is free on ' + parse(folder).root + '. Pagoda needs about ' + Math.ceil(need / megabyte) + ' MB there. Free some space, then try again.';
    }
  }
}

/** Bytes a full checkout of one commit takes, or 0 when Git can't say. */
export async function checkoutSize(folder: string, commit: string) {
  const list = await projectGit(folder)(['ls-tree', '-r', '-l', commit]).catch(() => '');
  return list.split('\n').reduce((sum, row) => sum + (Number(/^\d+ blob \S+ +(\d+)\t/.exec(row)?.[1]) || 0), 0);
}

export function gitProblem(code: unknown, stderr: string) {
  if (code === 'ENOENT') return 'Install Git, then try again.';
  if (/dubious ownership/i.test(stderr)) return 'This folder belongs to another account, so Git won’t open it here. Clone the project into a folder of your own.';
  if (/needed a single revision|unknown revision|bad revision/i.test(stderr)) return 'Make a first commit in this project, then try again.';
}

/** The plain reason a folder can't be used for a run, for the cases an owner can fix. */
export async function projectProblem(folder: string): Promise<string | undefined> {
  const git = await lstat(join(folder, '.git')).catch(() => undefined);
  if (!git) return 'This folder isn’t the root of a Git project. Choose the folder that holds “.git”.';
  if (git.isFile()) return 'This folder is a linked copy of a Git project, such as a worktree or submodule. Choose the project’s main folder.';
  // The same settings as every other step here, so a personal Git setting can't hide the reason.
  try { await projectGit(folder)(['rev-parse', '--verify', 'HEAD^{commit}']); }
  catch (error) { return gitProblem((error as NodeJS.ErrnoException).code, String((error as Error).cause)); }
}
