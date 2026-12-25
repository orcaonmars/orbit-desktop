import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { projectHunks, reviewHunks } from '../src/hunks';
import { partialReview } from '../src/main/hunk-review';
import { applyChanges, prepareRestore } from '../src/main/journal';
import { Workspace } from '../src/main/workspace';
import type { Thread, ToolStep } from '../src/shared';
import { ApprovalActions } from '../src/ui/approval-actions';
import { HunkChoices, reviewSelection } from '../src/ui/hunk-review';

const file = { path: 'notes.txt', before: 'a\r\nb\r\nc\r\nd\r\ne', after: 'A\r\nb\r\nC\r\nd\r\nE\r\n' };
const changes = [file, { path: 'new.txt', before: null, after: '' }, { path: 'gone.txt', before: 'old', after: null }];
const hunks = reviewHunks(changes);
const makeReview = async () => {
  const step: ToolStep = { id: randomUUID(), name: 'restore', params: {}, status: 'pending', changes: structuredClone(changes) };
  const thread: Thread = { id: randomUUID(), title: 'Review', steps: [step], mode: 'act', messages: [], updated: 1 };
  const selected = projectHunks(changes, hunks, [0, 2]);
  const selection = await reviewSelection(thread.id, step.id, changes, [0, 2], selected);
  return { thread, step, selected, selection };
};

it('keeps replacement pairs together and preserves exact endings and untouched lines', () => {
  expect(hunks.map(hunk => hunk.line)).toEqual([1, 3, 5, 1, 1]);
  expect(projectHunks(changes, hunks, [0, 2])).toEqual([{ ...file, after: 'A\r\nb\r\nc\r\nd\r\nE\r\n' }]);
  expect(projectHunks(changes, hunks, [1, 3, 4])).toEqual([{ ...file, after: 'a\r\nb\r\nC\r\nd\r\ne' }, ...changes.slice(1)]);
  expect(projectHunks(changes, hunks, [0, 1, 2, 3, 4])).toEqual(changes);
  expect(projectHunks(changes, hunks, [])).toEqual([]);
});

it('separates insertions and deletions by unchanged context without shifting offsets', () => {
  const files = [{ path: 'list', before: 'one\ntwo\nthree\n', after: 'zero\none\nthree\nfour' }];
  const blocks = reviewHunks(files);
  expect(projectHunks(files, blocks, [0, 2])[0].after).toBe('zero\none\ntwo\nthree\nfour');
  expect(projectHunks(files, blocks, [1])[0].after).toBe('one\nthree\n');
  expect(reviewHunks(Array(129).fill(file))).toEqual([]);
  expect(reviewHunks([{ ...file, before: 'a\n'.repeat(3_000), after: 'b\n'.repeat(3_000) }])).toEqual([]);
});

it('binds a partial approval to a single pending step, folder task, selected indices and exact preview', async () => {
  const { thread, step, selection, selected } = await makeReview();
  expect(partialReview(thread, step, true, selection)).toEqual({ changes: selected, selectedHunks: { accepted: 2, total: 5 } });
  expect(() => partialReview(thread, step, false, selection)).toThrow();
  for (const indices of [[], [0, 0], [1], [2, 0], [-1], [0.5], [1, 5], ['0'], [0, 1, 2, 3, 4]]) {
    expect(() => partialReview(thread, step, true, { ...selection, indices })).toThrow();
  }
  for (const threadPatch of [{ id: randomUUID() }, { mode: 'plan' as const }, { steps: [step, { ...step }] }]) {
    expect(() => partialReview({ ...thread, ...threadPatch }, step, true, selection)).toThrow();
  }
  for (const patch of [{ id: randomUUID() }, { name: 'run_command' as const }, { status: 'interrupted' as const },
    { changes: [{ ...file, after: 'new' }, ...changes.slice(1)] }]) {
    const next = { ...step, ...patch };
    expect(() => partialReview({ ...thread, steps: [next] }, next, true, selection)).toThrow();
  }
  expect(step.status).toBe('pending');
  expect(step.changes).toEqual(changes);
});

it('applies only the exact approved subset, checkpoints it and refuses stale file text', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'orbit-selected-'));
  try {
    const folder = path.join(root, 'task'), data = path.join(root, 'data');
    await mkdir(folder);
    const scope = await Workspace.open(folder);
    await writeFile(path.join(folder, file.path), file.before);
    const { thread, step, selection, selected } = await makeReview();
    const review = partialReview(thread, step, true, selection);
    expect(await scope.text(file.path)).toBe(file.before);
    await applyChanges(scope, data, thread.id, step.id, review.changes);
    expect(await scope.text(file.path)).toBe(selected[0].after);
    expect(await prepareRestore(scope, data, thread.id, [step.id])).toEqual([{ path: file.path, before: selected[0].after, after: file.before }]);
    await expect(applyChanges(scope, data, thread.id, randomUUID(), review.changes)).rejects.toThrow('changed since review');
  } finally { await rm(root, { recursive: true, force: true }); }
});

it('labels individual hunks and blocks an empty approval while keeping Reject available', () => {
  const html = renderToStaticMarkup(<HunkChoices changes={changes} hunks={hunks} indices={[1, 3]} toggle={vi.fn()}/>);
  expect(html).toContain('2 of 5 selected');
  expect(html).toContain('notes.txt, line 3');
  expect(html.match(/checked=""/g)).toHaveLength(2);
  expect(html).toContain('gone.txt, remove file');
  const buttons = renderToStaticMarkup(<ApprovalActions noSelection approvalLabel="Apply 0 of 5" rejectLabel="Don’t edit"
    requiresConfirmation={false} setFeedback={vi.fn()} confirming={false} setConfirming={vi.fn()} decide={vi.fn()}/>);
  expect(buttons).toMatch(/class="primary" disabled=""[^>]*><span>Apply 0 of 5</);
  expect(buttons).toMatch(/class="secondary" aria-keyshortcuts="3"><span>Don’t edit</);
});
