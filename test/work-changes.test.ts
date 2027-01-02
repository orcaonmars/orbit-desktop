import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyChanges, currentMatches } from '../src/main/journal';
import { Workspace } from '../src/main/workspace';
import type { ToolStep } from '../src/shared';
import { mergeChanges, undoChoice, undoneChanges, workSteps } from '../src/work-changes';

vi.mock('electron', () => ({ safeStorage: {} }));
const step = (id: string, turn: string, file: string, before: string | null, after: string | null, more: Partial<ToolStep> = {}): ToolStep =>
  ({ id, name: 'edit_file', params: {}, status: 'approved', checkpoint: true, turn, changes: [{ path: file, before, after }], ...more });
const long = Array.from({ length: 20 }, (_, index) => 'line ' + index + '\n').join('');
const twice = long.replace('line 2\n', 'two\n').replace('line 15\n', 'fifteen\nmore\n');

describe('the work of the last turn', () => {
  const steps = [step('a', 'one', 'a.md', '1', '2'), step('b', 'two', 'a.md', '2', '3'), step('c', 'two', 'b.md', null, 'x')];

  it('starts at its first edit, and everything is there in the other view', () => {
    expect(mergeChanges(workSteps(steps, 'turn', 'two'))).toEqual([{ path: 'a.md', before: '2', after: '3' }, { path: 'b.md', before: null, after: 'x' }]);
    expect(mergeChanges(workSteps(steps, 'all', 'two'))[0]).toEqual({ path: 'a.md', before: '1', after: '3' });
    expect(workSteps(steps, 'turn', 'three')).toEqual([]);
  });

  it('reads right after the turn that followed it was rewound', () => {
    const rewound = [...steps, step('r', 'one', 'a.md', '3', '2', { name: 'restore' }), step('s', 'one', 'b.md', 'x', null, { name: 'restore' })];
    expect(mergeChanges(workSteps(rewound, 'turn', 'one'))).toEqual([{ path: 'a.md', before: '1', after: '2' }]);
  });

  it('leaves out a step that never changed its files', () => {
    expect(workSteps([step('x', 'one', 'a.md', '1', '2', { checkpoint: undefined, status: 'rejected' })], 'all')).toEqual([]);
  });
});

describe('undoing chosen changes', () => {
  const steps = [step('a', 'one', 'guide.md', long, twice), step('b', 'one', 'new.md', null, 'hi')];
  const undo = (files: { path: string; hunks?: number[] }[], last = 'b') => undoneChanges(steps, 'one', { scope: 'turn', last, files });

  it('takes out one change and keeps the others', () => {
    expect(undo([{ path: 'guide.md', hunks: [1] }])).toEqual([{ path: 'guide.md', before: twice, after: long.replace('line 2\n', 'two\n') }]);
    expect(undo([{ path: 'guide.md', hunks: [0, 1] }])[0]!.after).toBe(long);
  });

  it('puts a whole file back, and removes one that is new', () => {
    expect(undo([{ path: 'guide.md' }, { path: 'new.md' }]).map(change => change.after)).toEqual([long, null]);
  });

  it('refuses what the person did not see', () => {
    for (const files of [[{ path: 'other.md' }], [{ path: 'guide.md', hunks: [2] }], [{ path: 'guide.md', hunks: [] }], [{ path: 'new.md' }, { path: 'new.md' }]]) expect(() => undo(files)).toThrow('Look at the changes again');
    expect(() => undo([{ path: 'new.md' }], 'a')).toThrow('Look at the changes again');
  });

  it('takes only paths and positions from the window', () => {
    expect(undoChoice({ scope: 'all', last: 'b', files: [{ path: 'a', hunks: [0], after: 'planted' }] })).toEqual({ scope: 'all', last: 'b', files: [{ path: 'a', hunks: [0] }] });
    for (const bad of [undefined, {}, { scope: 'all', last: 'b', files: [] }, { scope: 'all', last: 'b', files: [{ path: 'a', hunks: ['0'] }] }, { scope: 'mine', last: 'b', files: [{ path: 'a' }] }]) expect(() => undoChoice(bad)).toThrow('Choose the changes again.');
  });
});

describe('the files on disk', () => {
  let fixture: string | undefined;
  afterEach(async () => { if (fixture) await rm(fixture, { recursive: true, force: true }); fixture = undefined; });

  it('change only when they are still as Pagoda left them', async () => {
    await mkdir(path.resolve('.cache/tests'), { recursive: true });
    fixture = await mkdtemp(path.resolve('.cache/tests/orbit-undo-'));
    const folder = path.join(fixture, 'workspace');
    await mkdir(folder);
    await writeFile(path.join(folder, 'guide.md'), twice);
    const scope = await Workspace.open(folder);
    const changes = undoneChanges([step('a', 'one', 'guide.md', long, twice)], 'one', { scope: 'all', last: 'a', files: [{ path: 'guide.md', hunks: [0] }] });
    await currentMatches(scope, changes[0]!);
    await applyChanges(scope, path.join(fixture, 'private'), '22cc5fdf-8018-428e-abac-fd59b6f5221a', '8e7ac0e7-c333-432c-97f0-e736677e8221', changes);
    expect(await readFile(path.join(folder, 'guide.md'), 'utf8')).toBe(long.replace('line 15\n', 'fifteen\nmore\n'));
    await expect(currentMatches(scope, changes[0]!)).rejects.toThrow('changed since review');
  });
});
