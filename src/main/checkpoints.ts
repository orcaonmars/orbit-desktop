import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { WorkspaceChange } from '../shared';
import { relativeWorkspacePath, Workspace } from './workspace';

const maxFiles = 128;
/** Enough for the last hundred messages of a chat that changes files forty times for each. */
const maxSteps = 4096;
const receiptBytes = 8 * 1024 * 1024;
const tooLarge = () => new Error('Too much to undo at once. Choose a more recent checkpoint.');
const invalid = () => new Error('This checkpoint is incomplete or damaged. Choose another checkpoint.');

export function fileKey(file: string) {
  return process.platform === 'win32' ? file.toLowerCase() : file;
}

function location(task: string, step: string) {
  if (![task, step].every(id => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id))) {
    throw new Error('The checkpoint identity is invalid.');
  }
  return path.join('checkpoints', task, step);
}

function validText(value: unknown): value is string | null {
  return value === null || (typeof value === 'string' && !value.includes('\0') && Buffer.byteLength(value) <= 262_144
    && Buffer.from(value).toString() === value);
}

/** Pin just the reviewed values before the first await; never use mutable step state as a write plan. */
export function snapshot(workspace: Workspace, input: unknown): WorkspaceChange[] {
  if (!Array.isArray(input) || !input.length) throw invalid();
  if (input.length > maxFiles) throw tooLarge();
  const paths = new Set<string>();
  let bytes = 512; // Reserve space for the envelope and checksum of the new checkpoint.
  return input.map(change => {
    if (!change || typeof change.path !== 'string' || !validText(change.before) || !validText(change.after)
      || change.before === change.after) throw invalid();
    const local = relativeWorkspacePath(workspace.directory, change.path).split(path.sep).join('/');
    if (!local || local !== change.path || paths.has(fileKey(local))) throw invalid();
    paths.add(fileKey(local));
    const item = { path: local, before: change.before, after: change.after };
    bytes += Buffer.byteLength(JSON.stringify(item)) + 1;
    if (bytes > receiptBytes) throw tooLarge();
    return item;
  });
}

function receipt(workspace: Workspace, task: string, step: string, changes: WorkspaceChange[]) {
  const record = { version: 1, workspace: workspace.id, task, step, changes };
  const checksum = createHash('sha256').update(JSON.stringify(record)).digest('hex');
  return { ...record, checksum };
}

export async function saveCheckpoint(workspace: Workspace, directory: string, task: string, step: string, changes: WorkspaceChange[]) {
  const folder = location(task, step);
  const text = JSON.stringify(receipt(workspace, task, step, changes));
  if (Buffer.byteLength(text) > receiptBytes) throw tooLarge();
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const profile = await Workspace.open(directory);
  for (const name of ['checkpoints', path.dirname(folder)]) {
    const parent = await profile.resolve(name, true);
    if (!parent.stat) await mkdir(parent.location, { mode: 0o700 }).catch(error => {
      if (error.code !== 'EEXIST') throw error;
    });
  }
  // Reserve this step exactly once; a failed write must never replace a previous receipt.
  await mkdir((await profile.resolve(folder, true)).location, { mode: 0o700 });
  const target = await profile.resolve(path.join(folder, 'changes.json'), true);
  await writeFile(target.location, text, { flag: 'wx', mode: 0o600, flush: true });
}

export async function* newestFirst(workspace: Workspace, directory: string, task: string, steps: string[]) {
  if (steps.length > maxSteps) throw tooLarge();
  if (!steps.length) return;
  const ids = [...steps].reverse();
  if (new Set(ids.map(fileKey)).size !== ids.length) throw invalid();
  const files = ids.map(step => path.join(location(task, step), 'changes.json'));
  const profile = await Workspace.open(directory);
  // One is read at a time, so this bounds the time a restore takes, not its memory.
  let remaining = 256 * 1024 * 1024;
  for (const [index, file] of files.entries()) {
    const step = ids[index];
    const size = (await profile.resolve(file)).stat?.size;
    if (!size || size > BigInt(receiptBytes)) throw invalid();
    remaining -= Number(size);
    if (remaining < 0) throw tooLarge();
    let saved;
    try { saved = JSON.parse(await profile.text(file, Number(size))); }
    catch { throw invalid(); }
    if (!saved || typeof saved !== 'object') throw invalid();
    if (saved.workspace !== workspace.id) throw new Error('This checkpoint belongs to a different workspace.');
    const changes = snapshot(workspace, saved.changes);
    // Old receipts had exactly these two fields. A partial new record is never a legacy receipt.
    const legacy = Object.keys(saved).length === 2 && Object.hasOwn(saved, 'changes');
    if (!legacy && (saved.version !== 1 || saved.task !== task || saved.step !== step
      || saved.checksum !== receipt(workspace, task, step, changes).checksum)) throw invalid();
    yield changes;
  }
}
