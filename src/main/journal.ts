import { createHash, randomUUID } from 'node:crypto';
import { link, rename, rm, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Workspace } from './workspace';
import { fileKey, newestFirst, saveCheckpoint, snapshot } from './checkpoints';

import type { WorkspaceChange } from '../shared';

export function textDigest(value: string | null) {
  return value === null ? 'missing' : createHash('sha256').update(value, 'utf8').digest('hex');
}

export function replaceExactlyOnce(source: string, found: string, replacement: string) {
  if (!found || source.indexOf(found) < 0 || source.indexOf(found, source.indexOf(found) + 1) >= 0) {
    throw new Error('The original text must appear exactly once.');
  }
  const position = source.indexOf(found);
  return source.slice(0, position) + replacement + source.slice(position + found.length);
}

async function workspaceText(workspace: Workspace, file: string) {
  const target = await workspace.resolve(file, true);
  if (!target.local) throw new Error('Choose a file within the workspace.');
  if (target.stat && (!target.stat.isFile() || target.stat.nlink !== 1n)) throw new Error('Choose a regular workspace file.');
  return { ...target, text: target.stat ? await workspace.text(file, 262_144) : null };
}

/** The new text of a file, for a whole new text or for one exact replacement. */
export function textChange(before: string | null, value: string, find?: string): string {
  if (find !== undefined && before === null) throw new Error('The file to edit does not exist.');
  const next = find === undefined ? value : replaceExactlyOnce(before!, find, value);
  if (Buffer.byteLength(next, 'utf8') > 262_144 || next.includes('\u0000')) throw new Error('Choose UTF-8 text within the writing limit.');
  if (before === next) throw new Error('This change would leave the file as it is.');
  return next;
}

export async function previewWrite(workspace: Workspace, file: string, value: string, find?: string): Promise<WorkspaceChange> {
  const target = await workspaceText(workspace, file);
  return { path: target.local.split(path.sep).join('/'), before: target.text, after: textChange(target.text, value, find) };
}

export async function currentMatches(workspace: Workspace, change: WorkspaceChange) {
  if (textDigest((await workspaceText(workspace, change.path)).text) !== textDigest(change.before)) {
    throw new Error('A file changed since review. Review a fresh proposal.');
  }
}

async function replace(workspace: Workspace, change: WorkspaceChange) {
  await currentMatches(workspace, change);
  const target = await workspace.resolve(change.path, true);
  if (change.after === null) {
    await unlink(target.location);
    return;
  }
  const tempRelative = path.join(path.dirname(target.local), '.orbit-part-' + randomUUID());
  const temp = await workspace.resolve(tempRelative, true);
  if (temp.stat) throw new Error('A temporary file already exists.');
  try {
    await writeFile(temp.location, change.after, { encoding: 'utf8', flag: 'wx', flush: true, mode: target.stat ? Number(target.stat.mode & 0o777n) : 0o600 });
    await currentMatches(workspace, change);
    const fresh = await workspace.resolve(change.path, true);
    if (change.before === null) await link(temp.location, fresh.location);
    else await rename(temp.location, fresh.location);
  } finally { await rm(temp.location, { force: true }); }
}

// Overlapping tasks must not both pass the same precondition and replace each other's files.
const writing = new Set<string>();

export async function applyChanges(workspace: Workspace, directory: string, task: string, step: string, input: WorkspaceChange[]) {
  const changes = snapshot(workspace, input);
  const keys = changes.map(change => workspace.id + ':' + fileKey(change.path));
  if (keys.some(key => writing.has(key))) throw new Error('Another task is updating this file. Review a fresh proposal.');
  for (const key of keys) writing.add(key);
  try {
    for (const change of changes) await currentMatches(workspace, change);
    await saveCheckpoint(workspace, directory, task, step, changes);
    await applyBatch(workspace, changes);
  } finally {
    for (const key of keys) writing.delete(key);
  }
}

async function applyBatch(workspace: Workspace, changes: WorkspaceChange[]) {
  const completed: WorkspaceChange[] = [];
  try {
    for (const change of changes) { await replace(workspace, change); completed.push(change); }
  } catch (original) {
    let rollbackFailed = false;
    for (const change of completed.reverse()) {
      try { await replace(workspace, { ...change, before: change.after, after: change.before }); }
      catch { rollbackFailed = true; }
    }
    if (rollbackFailed) throw new Error('Pagoda could not roll back every file. The checkpoint is available for inspection.');
    throw original;
  }
}

export async function prepareRestore(workspace: Workspace, directory: string, task: string, steps: string[]) {
  const changes = new Map<string, WorkspaceChange>();
  for await (const batch of newestFirst(workspace, directory, task, steps)) {
    for (const old of batch) {
      const key = fileKey(old.path);
      const existing = changes.get(key);
      if (existing && textDigest(existing.after) !== textDigest(old.after)) throw new Error('Checkpoint history is discontinuous.');
      if (existing) existing.after = old.before;
      else changes.set(key, { path: old.path, before: old.after, after: old.before });
    }
  }
  const review = [...changes.values()].filter(change => textDigest(change.before) !== textDigest(change.after));
  if (review.length) snapshot(workspace, review);
  for (const change of review) await currentMatches(workspace, change);
  return review;
}
