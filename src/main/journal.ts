import { createHash, randomUUID } from 'node:crypto';
import { link, mkdir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Workspace } from './workspace';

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

export async function previewWrite(workspace: Workspace, file: string, value: string, find?: string): Promise<WorkspaceChange> {
  const target = await workspaceText(workspace, file);
  if (find !== undefined && target.text === null) throw new Error('The file to edit does not exist.');
  const next = find === undefined ? value : replaceExactlyOnce(target.text!, find, value);
  if (Buffer.byteLength(next, 'utf8') > 262_144 || next.includes('\u0000')) throw new Error('Choose UTF-8 text within the writing limit.');
  if (target.text === next) throw new Error('This change would leave the file as it is.');
  return { path: target.local.split(path.sep).join('/'), before: target.text, after: next };
}

async function currentMatches(workspace: Workspace, change: WorkspaceChange) {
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
    await writeFile(temp.location, change.after, { encoding: 'utf8', flag: 'wx', mode: target.stat ? Number(target.stat.mode & 0o777n) : 0o600 });
    await currentMatches(workspace, change);
    const fresh = await workspace.resolve(change.path, true);
    if (change.before === null) await link(temp.location, fresh.location);
    else await rename(temp.location, fresh.location);
  } finally { await rm(temp.location, { force: true }); }
}

function checkpointPath(directory: string, task: string, step: string) {
  if (![task, step].every(id => /^[a-f0-9-]{36}$/i.test(id))) throw new Error('The checkpoint identity is invalid.');
  return path.join(directory, 'checkpoints', task, step);
}

export async function applyChanges(workspace: Workspace, directory: string, task: string, step: string, changes: WorkspaceChange[]) {
  for (const change of changes) await currentMatches(workspace, change);
  const folder = checkpointPath(directory, task, step);
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, 'changes.json'), JSON.stringify({ workspace: workspace.id, changes }), { flag: 'wx' });
  const completed: WorkspaceChange[] = [];
  try {
    for (const change of changes) { await replace(workspace, change); completed.push(change); }
  } catch (original) {
    let rollbackFailed = false;
    for (const change of completed.reverse()) {
      try { await replace(workspace, { ...change, before: change.after, after: change.before }); }
      catch { rollbackFailed = true; }
    }
    if (rollbackFailed) throw new Error('Orbit could not roll back every file. The checkpoint is available for inspection.');
    throw original;
  }
}

export async function prepareRestore(workspace: Workspace, directory: string, task: string, steps: string[]) {
  const changes = new Map<string, WorkspaceChange>();
  for (const step of steps.slice().reverse()) {
    const receipt = JSON.parse(await readFile(path.join(checkpointPath(directory, task, step), 'changes.json'), 'utf8')) as {
      workspace: string; changes: WorkspaceChange[];
    };
    if (receipt.workspace !== workspace.id) throw new Error('This checkpoint belongs to a different workspace.');
    for (const old of receipt.changes) {
      const key = process.platform === 'win32' ? old.path.toLowerCase() : old.path;
      const existing = changes.get(key);
      if (existing && textDigest(existing.after) !== textDigest(old.after)) throw new Error('Checkpoint history is discontinuous.');
      if (existing) existing.after = old.before;
      else changes.set(key, { path: old.path, before: old.after, after: old.before });
    }
  }
  const review = [...changes.values()].filter(change => textDigest(change.before) !== textDigest(change.after));
  for (const change of review) await currentMatches(workspace, change);
  return review;
}
