import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { saveCheckpoint } from '../src/main/checkpoints';
import { Workspace } from '../src/main/workspace';
import { applyChanges, prepareRestore, previewWrite, textDigest } from '../src/main/journal';

const task = '5b0c9a3e-1d2f-4e6a-8b7c-9d0e1f2a3b4c';
const first = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
const second = 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e';
let root: string | undefined;

async function setup() {
  root = await mkdtemp(path.join(tmpdir(), 'orbit-journal-edge-'));
  const directory = path.join(root, 'workspace');
  const profile = path.join(root, 'profile');
  await mkdir(directory);
  return { directory, profile, scope: await Workspace.open(directory) };
}
afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }); root = undefined; });

it('digests a missing file differently from empty text', () => {
  expect(textDigest(null)).toBe('missing');
  expect(textDigest('')).toMatch(/^[a-f0-9]{64}$/);
  expect(textDigest('a')).not.toBe(textDigest('b'));
});

it('refuses no-op, missing-target, NUL and oversized previews', async () => {
  const { scope, directory } = await setup();
  await writeFile(path.join(directory, 'same.txt'), 'same');
  await expect(previewWrite(scope, 'same.txt', 'same')).rejects.toThrow('as it is');
  await expect(previewWrite(scope, 'absent.txt', 'x', 'old')).rejects.toThrow('does not exist');
  await expect(previewWrite(scope, 'zero.txt', 'a\u0000b')).rejects.toThrow('writing limit');
  await expect(previewWrite(scope, 'big.txt', 'x'.repeat(262_145))).rejects.toThrow('writing limit');
  const created = await previewWrite(scope, 'new.txt', 'hello');
  expect(created).toEqual({ path: 'new.txt', before: null, after: 'hello' });
});

it('rejects checkpoint identities that are not UUID-shaped before touching files', async () => {
  const { scope, directory, profile } = await setup();
  await writeFile(path.join(directory, 'a.txt'), 'A');
  const change = await previewWrite(scope, 'a.txt', 'B');
  for (const [badTask, badStep] of [['..', first], [task, path.join('..', 'escape')], [task, ''], [task + 'x', first]]) {
    await expect(applyChanges(scope, profile, badTask, badStep, [change])).rejects.toThrow('checkpoint identity');
  }
  expect(await readFile(path.join(directory, 'a.txt'), 'utf8')).toBe('A');
  await expect(prepareRestore(scope, profile, task, ['not-a-step'])).rejects.toThrow('checkpoint identity');
});

it('creates and then restores away a new file, and refuses a reused step id', async () => {
  const { scope, directory, profile } = await setup();
  const created = await previewWrite(scope, 'fresh.txt', 'brand new');
  await applyChanges(scope, profile, task, first, [created]);
  expect(await readFile(path.join(directory, 'fresh.txt'), 'utf8')).toBe('brand new');
  await expect(applyChanges(scope, profile, task, first, [await previewWrite(scope, 'other.txt', 'x')])).rejects.toThrow();
  const restore = await prepareRestore(scope, profile, task, [first]);
  expect(restore).toEqual([{ path: 'fresh.txt', before: 'brand new', after: null }]);
  await applyChanges(scope, profile, task, second, restore);
  await expect(readFile(path.join(directory, 'fresh.txt'), 'utf8')).rejects.toThrow();
});

it('merges consecutive steps into one restore and drops files that end where they started', async () => {
  const { scope, directory, profile } = await setup();
  await writeFile(path.join(directory, 'a.txt'), 'v1');
  await writeFile(path.join(directory, 'b.txt'), 'keep');
  await applyChanges(scope, profile, task, first, [await previewWrite(scope, 'a.txt', 'v2'), await previewWrite(scope, 'b.txt', 'temp')]);
  await applyChanges(scope, profile, task, second, [await previewWrite(scope, 'a.txt', 'v3'), await previewWrite(scope, 'b.txt', 'keep')]);
  const restore = await prepareRestore(scope, profile, task, [first, second]);
  expect(restore).toEqual([{ path: 'a.txt', before: 'v3', after: 'v1' }]);
});

it('refuses a checkpoint from another workspace and an edited file at restore time', async () => {
  const { scope, directory, profile } = await setup();
  await writeFile(path.join(directory, 'a.txt'), 'one');
  await applyChanges(scope, profile, task, first, [await previewWrite(scope, 'a.txt', 'two')]);
  const receipt = path.join(profile, 'checkpoints', task, first, 'changes.json');
  const saved = JSON.parse(await readFile(receipt, 'utf8'));
  await writeFile(path.join(directory, 'a.txt'), 'edited elsewhere');
  await expect(prepareRestore(scope, profile, task, [first])).rejects.toThrow('changed since review');
  await writeFile(receipt, JSON.stringify({ ...saved, workspace: 'someone-else' }));
  await expect(prepareRestore(scope, profile, task, [first])).rejects.toThrow('different workspace');
});

it('previews only the task-owned receipt and refuses a later edit without writing', async () => {
  const { scope, directory, profile } = await setup();
  const other = '12345678-1234-4567-8123-123456789abc';
  const a = { path: 'alpha.txt', before: 'alpha original', after: 'alpha reviewed' };
  const b = { path: 'beta.txt', before: 'beta original', after: 'beta reviewed' };
  // Seed inert text and receipts in the fixture only. Neither forward nor restore applies run.
  for (const change of [a, b]) await writeFile(path.join(directory, change.path), change.after);
  await saveCheckpoint(scope, profile, task, first, [a]);
  await saveCheckpoint(scope, profile, other, first, [b]);

  await expect(prepareRestore(scope, profile, task, [first])).resolves.toEqual([
    { path: a.path, before: a.after, after: a.before },
  ]);
  await expect(prepareRestore(scope, profile, other, [first])).resolves.toEqual([
    { path: b.path, before: b.after, after: b.before },
  ]);
  expect(await scope.text(a.path)).toBe(a.after);
  expect(await scope.text(b.path)).toBe(b.after);

  await writeFile(path.join(directory, a.path), 'newer fixture text');
  await expect(prepareRestore(scope, profile, task, [first])).rejects.toThrow('changed since review');
  expect(await scope.text(a.path)).toBe('newer fixture text');
  expect(await scope.text(b.path)).toBe(b.after);
});

it('refuses discontinuous history between two receipts', async () => {
  const { scope, directory, profile } = await setup();
  await writeFile(path.join(directory, 'a.txt'), 'one');
  await applyChanges(scope, profile, task, first, [await previewWrite(scope, 'a.txt', 'two')]);
  await writeFile(path.join(directory, 'a.txt'), 'three');
  await applyChanges(scope, profile, task, second, [await previewWrite(scope, 'a.txt', 'four')]);
  await expect(prepareRestore(scope, profile, task, [first, second])).rejects.toThrow('discontinuous');
});

it('pins the reviewed bytes, refuses a simultaneous edit and releases the file for reviewed undo and redo', async () => {
  const { scope, directory, profile } = await setup();
  await writeFile(path.join(directory, 'draft.txt'), 'original');
  const proposal = await previewWrite(scope, 'draft.txt', 'reviewed');
  const pending = applyChanges(scope, profile, task, first, [proposal]);
  proposal.after = 'later text';
  await expect(applyChanges(scope, profile, task, second, [proposal])).rejects.toThrow('Another task');
  await pending;
  const saved = JSON.parse(await readFile(path.join(profile, 'checkpoints', task, first, 'changes.json'), 'utf8'));
  expect(saved).toMatchObject({ version: 1, task, step: first, changes: [{ after: 'reviewed' }] });
  const undo = await prepareRestore(scope, profile, task, [first]);
  expect(await scope.text('draft.txt')).toBe('reviewed');
  await applyChanges(scope, profile, task, second, undo);
  expect(await scope.text('draft.txt')).toBe('original');
  const redo = await prepareRestore(scope, profile, task, [second]);
  expect(redo).toEqual([{ path: 'draft.txt', before: 'original', after: 'reviewed' }]);
  expect(await prepareRestore(scope, profile, task, [first, second])).toEqual([]);
});

it('accepts legacy checkpoints, but stops on a damaged, misplaced or unknown version', async () => {
  const { scope, directory, profile } = await setup();
  await writeFile(path.join(directory, 'draft.txt'), 'one');
  await applyChanges(scope, profile, task, first, [await previewWrite(scope, 'draft.txt', 'two')]);
  const file = path.join(profile, 'checkpoints', task, first, 'changes.json');
  const saved = JSON.parse(await readFile(file, 'utf8'));
  for (const patch of [{ version: 9 }, { version: undefined }, { step: second }, { task: second },
    { changes: [{ ...saved.changes[0], before: 'other' }] }, { changes: [] }]) {
    await writeFile(file, JSON.stringify({ ...saved, ...patch }));
    await expect(prepareRestore(scope, profile, task, [first])).rejects.toThrow('damaged');
  }
  await writeFile(file, JSON.stringify({ workspace: saved.workspace, changes: saved.changes }));
  expect(await prepareRestore(scope, profile, task, [first])).toEqual([{ path: 'draft.txt', before: 'two', after: 'one' }]);
  expect(await scope.text('draft.txt')).toBe('two');
});

it('goes back over hundreds of steps in one restore', async () => {
  const { scope, directory, profile } = await setup();
  await writeFile(path.join(directory, 'long.txt'), 'start');
  const steps = Array.from({ length: 300 }, (_, index) => 'a1b2c3d4-e5f6-4a7b-8c9d-' + index.toString(16).padStart(12, '0'));
  for (const [index, step] of steps.entries()) await applyChanges(scope, profile, task, step, [await previewWrite(scope, 'long.txt', 'edit ' + index)]);
  expect(await prepareRestore(scope, profile, task, steps)).toEqual([{ path: 'long.txt', before: 'edit 299', after: 'start' }]);
}, 180_000);

it('bounds undo before reading receipts and rejects duplicate or ambiguous writes as one unit', async () => {
  const { scope, directory, profile } = await setup();
  await expect(prepareRestore(scope, profile, task, Array(4097).fill(first))).rejects.toThrow('more recent');
  await expect(prepareRestore(scope, profile, task, [first, first])).rejects.toThrow('damaged');
  const file = await previewWrite(scope, 'new.txt', 'new');
  for (const other of [file, { ...file, path: './new.txt' }, { ...file, path: 'b.txt', after: '\ud800' }]) {
    await expect(applyChanges(scope, profile, task, first, [file, other])).rejects.toThrow('damaged');
  }
  await expect(applyChanges(scope, profile, task, first, Array(129).fill(file))).rejects.toThrow('more recent');
  await expect(readFile(path.join(directory, 'new.txt'))).rejects.toMatchObject({ code: 'ENOENT' });
});
