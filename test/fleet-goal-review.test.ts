import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { proposePlan } from '../src/fleet-plan';
import { checkedPlanDisplayDeadline } from '../src/fleet-types';
import { GoalReview } from '../src/main/fleet/goal-review';
import { FleetService } from '../src/main/fleet/service';
import { FleetStore } from '../src/main/fleet/store';
import { executeApproval, runStep } from '../src/main/fleet/steps';

vi.mock('electron', () => ({ safeStorage: {} }));
import { makeGoalCopy } from '../src/main/fleet/goal-copy';

let directory: string;
let root: string;
const model = 'local/reader-7b';
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const plan = () => proposePlan('Explain the new receipt column', root, 2);
const owner = () => {
  const models = vi.fn(async () => [model]);
  const free = vi.fn(() => 2);
  const now = vi.fn(() => 1);
  const review = new GoalReview(free, models, now);
  review.picked(root);
  return { review, models, free, now };
};

beforeEach(async () => {
  // Windows TEMP can use a short-name alias. Match the canonical path from a folder picker.
  directory = await realpath(await mkdtemp(join(tmpdir(), 'orbit-goal-check-')));
  root = join(directory, 'Receipts');
  await mkdir(root);
  git('init', '--quiet', '--initial-branch=main');
  git('config', 'user.name', 'Orcaonmars');
  git('config', 'user.email', '338427511+orcaonmars@users.noreply.github.com');
  git('config', 'core.autocrlf', 'false');
  for (const { scope } of plan().tasks) {
    await mkdir(join(root, scope));
    await writeFile(join(root, scope, 'notes.md'), 'first line\n');
  }
  git('add', '-A');
  git('commit', '--quiet', '-m', 'First column');
});
afterEach(async () => { await rm(directory, { recursive: true, force: true, maxRetries: 5 }); });

it('checks only the chosen local project, retains the approved plan and consumes its receipt once', async () => {
  const { review, models } = owner();
  const draft = plan();
  await writeFile(join(root, 'src', 'notes.md'), 'owner draft');
  const receipt = await review.check(draft, model);
  expect(receipt.commit).toBe(git('rev-parse', 'HEAD'));
  expect(Object.keys(receipt).sort()).toEqual(['commit', 'displayRevision', 'id']);
  draft.tasks[0].scope = 'other';
  const first = review.take(receipt.id);
  await expect(review.take(receipt.id)).rejects.toThrow(/changed/);
  expect(await first).toMatchObject({ plan: plan(), model, waves: [[1, 2], [3]] });
  expect(models).toHaveBeenCalledTimes(2);
  expect(git('worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(1);
  expect(await readFile(join(root, 'src', 'notes.md'), 'utf8')).toBe('owner draft');
});

it('projects only the current checked display revision and never treats it as a receipt', async () => {
  const { review, now } = owner();
  expect(review.checkedPlanPreview()).toBeUndefined();
  const first = await review.check(plan(), model);
  expect(first.displayRevision).not.toBe(first.id);
  expect(review.checkedPlanPreview()).toEqual({
    displayRevision: first.displayRevision, taskCount: 3, parallel: 2, validUntil: 120_001,
  });

  const changed = { ...plan(), goal: 'Review only the examples', parallel: 1 };
  const replacing = review.check(changed, model);
  expect(review.checkedPlanPreview()).toBeUndefined();
  const second = await replacing;
  expect(second.displayRevision).not.toBe(first.displayRevision);
  expect(review.checkedPlanPreview()).toEqual({
    displayRevision: second.displayRevision, taskCount: 3, parallel: 1, validUntil: 120_001,
  });
  await expect(review.take(second.displayRevision)).rejects.toThrow(/changed/);
  expect(review.checkedPlanPreview()).toBeUndefined();

  await review.check(plan(), model);
  review.cancel();
  expect(review.checkedPlanPreview()).toBeUndefined();
  await review.check(plan(), model);
  review.picked(root);
  expect(review.checkedPlanPreview()).toBeUndefined();
  await review.check(plan(), model);
  now.mockReturnValue(120_001);
  expect(review.checkedPlanPreview()).toBeUndefined();

  const fresh = await review.check(plan(), model);
  const taking = review.take(fresh.id);
  expect(review.checkedPlanPreview()).toBeUndefined();
  expect(await taking).toMatchObject({ plan: plan(), model });
  expect(git('worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(1);
});

it('bounds a display observation by the earlier check expiry or snapshot age, and refuses invalid clocks', async () => {
  expect(checkedPlanDisplayDeadline(1000, 2000)).toBe(2000);
  expect(checkedPlanDisplayDeadline(1000, 121_000)).toBe(5500);
  for (const invalid of [Infinity, -Infinity, NaN, -1, 0, -0, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    expect(checkedPlanDisplayDeadline(invalid, 2000)).toBeUndefined();
    expect(checkedPlanDisplayDeadline(1000, invalid)).toBeUndefined();
  }
  expect(checkedPlanDisplayDeadline(1000, 1000)).toBeUndefined();
  expect(checkedPlanDisplayDeadline(1000, 121_001)).toBeUndefined();
  const { review, now } = owner();
  await review.check(plan(), model);
  now.mockReturnValue(Infinity);
  expect(review.checkedPlanPreview()).toBeUndefined();
  review.cancel();
  await review.check(plan(), model);
  now.mockReturnValue(1);
  expect(review.checkedPlanPreview()).toBeUndefined();
});

it('refuses an unpicked path, unknown operations, extra task fields, and unsuitable scopes before model discovery', async () => {
  const { review, models } = owner();
  await expect(review.check({ ...plan(), folder: directory }, model)).rejects.toThrow(/changed/);
  await expect(review.check({ ...plan(), run: true }, model)).rejects.toThrow(/changed/);
  const missing = plan();
  missing.tasks[1].after = Array(1);
  await expect(review.check(missing, model)).rejects.toThrow(/earlier tasks/);
  const extra = plan();
  Object.assign(extra.tasks[1], { autonomy: 'auto' });
  await expect(review.check(extra, model)).rejects.toThrow(/changed/);
  await mkdir(join(root, 'local'));
  for (const path of ['local', 'src/notes.md', 'missing', 'credentials']) {
    const draft = plan();
    draft.tasks[0].scope = path;
    await expect(review.check(draft, model)).rejects.toThrow(/task 1/);
  }
  review.picked(join(root, 'src'));
  await expect(review.check({ ...plan(), folder: join(root, 'src') }, model)).rejects.toThrow(/root/);
  expect(models).not.toHaveBeenCalled();
});

it('refuses an alias to the same project rather than silently switching the reviewed path', async () => {
  const { review, models } = owner();
  const alias = join(directory, 'another-name');
  await symlink(root, alias, process.platform === 'win32' ? 'junction' : 'dir');
  review.picked(alias);
  await expect(review.check({ ...plan(), folder: alias }, model)).rejects.toThrow(/root/);
  expect(models).not.toHaveBeenCalled();
});

it('rejects remote model names, stale selections, missing models, capacity changes and expired reviews', async () => {
  const { review, models, free, now } = owner();
  for (const name of ['', 'https://example.invalid/model', 'example:cloud', 'example-cloud', 'a/../b']) {
    await expect(review.check(plan(), name)).rejects.toThrow(/local model/);
  }
  expect(models).not.toHaveBeenCalled();
  const first = await review.check(plan(), model);
  review.picked(root);
  await expect(review.take(first.id)).rejects.toThrow();
  const second = await review.check(plan(), model);
  models.mockResolvedValueOnce([]);
  await expect(review.take(second.id)).rejects.toThrow();
  const third = await review.check(plan(), model);
  free.mockReturnValue(1);
  await expect(review.take(third.id)).rejects.toThrow();
  free.mockReturnValue(2);
  const fourth = await review.check(plan(), model);
  now.mockReturnValue(120_001);
  await expect(review.take(fourth.id)).rejects.toThrow();
});

it('refuses a moved branch and a different folder even when its commit matches', async () => {
  const { review } = owner();
  const first = await review.check(plan(), model);
  git('commit', '--allow-empty', '--quiet', '-m', 'Another change');
  await expect(review.take(first.id)).rejects.toThrow(/changed/);
  const second = await review.check(plan(), model);
  const saved = join(directory, 'saved');
  await rename(root, saved);
  await mkdir(root);
  await rename(join(saved, '.git'), join(root, '.git'));
  await expect(review.take(second.id)).rejects.toThrow(/changed/);
});

it('makes separate, confined worktrees at the reviewed commit without private, binary or uncommitted files', async () => {
  await writeFile(join(root, 'src', '.private'), 'not for tasks');
  await writeFile(join(root, 'src', 'image.bin'), Buffer.from([1, 0, 2]));
  git('add', '-A');
  git('commit', '--quiet', '-m', 'Add samples');
  await writeFile(join(root, 'src', 'notes.md'), 'local work');
  const { review } = owner();
  const checked = await review.take((await review.check(plan(), model)).id);
  const signal = new AbortController().signal;
  const first = await makeGoalCopy(checked, 1, directory, signal);
  const second = await makeGoalCopy(checked, 2, directory, signal);
  expect(first.root).not.toBe(second.root);
  expect(await first.workspace.text('notes.md')).toBe('first line\n');
  await expect(first.workspace.text('../test/notes.md')).rejects.toThrow();
  await expect(readFile(join(first.root, 'test', 'notes.md'))).rejects.toThrow();
  await expect(readFile(join(first.root, 'src', '.private'))).rejects.toThrow();
  await expect(readFile(join(first.root, 'src', 'image.bin'))).rejects.toThrow();
  expect(git('-C', first.root, 'status', '--porcelain')).toBe('');
  expect(git('-C', first.root, 'rev-parse', 'HEAD')).toBe(checked.pin.commit);
  expect(git('-C', first.root, 'branch', '--show-current')).toBe('');
  await writeFile(join(first.workspace.directory, 'notes.md'), 'copy edit');
  expect(await second.workspace.text('notes.md')).toBe('first line\n');
  expect(await readFile(join(root, 'src', 'notes.md'), 'utf8')).toBe('local work');
  expect(git('branch', '--list')).toBe('* main');
}, 15_000);

function localRunner(reply: (request: string) => { name: string; args: object }) {
  const requests: { url: string; packet: string; auth: boolean }[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url === 'http://127.0.0.1:1234/v1/models') return Response.json({ data: [{ id: model }] });
    const packet = String(init.body);
    requests.push({ url, packet, auth: new Headers(init.headers).has('authorization') });
    const { name, args } = reply(packet);
    const call = { name, arguments: JSON.stringify(args) };
    const frame = { choices: [{ delta: { tool_calls: [{ index: 0, id: 'step', function: call }] } }] };
    return new Response('data: ' + JSON.stringify(frame) + '\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
  });
  const secrets = { read: vi.fn(), store: vi.fn(), forget: vi.fn() };
  const service = new FleetService({ directory, userData: directory, secrets });
  service.setConcurrency(2);
  service.goalReview.picked(root);
  return { service, secrets, requests };
}

it('runs approved waves only through one local service, never sends credentials, and cannot replay after restart', async () => {
  const { service, secrets, requests } = localRunner(() => ({ name: 'finish', args: { summary: 'Checked this area.' } }));
  const store = new FleetStore(directory);
  try {
    await service.start();
    const noFocus = await service.goalReview.check(plan(), model);
    await expect(service.startGoal(noFocus.id, () => false)).rejects.toThrow(/PC/);
    expect(requests).toHaveLength(0);
    const receipt = await service.goalReview.check(plan(), model);
    expect(service.snapshot().tasks).toHaveLength(0);
    const id = await service.startGoal(receipt.id, () => true);
    await vi.waitFor(() => expect(service.snapshot().goalRun).toMatchObject({ id, state: 'complete', completed: 3 }),
      { timeout: 14_000 });
    expect(requests).toHaveLength(3);
    expect(requests[2].packet).toContain('Write a worked example');
    for (const { url, packet, auth } of requests) {
      expect(url).toBe('http://127.0.0.1:1234/v1/chat/completions');
      expect(auth).toBe(false);
      expect(packet).not.toContain('run_command');
      expect(packet).not.toContain('browse_page');
      expect(packet).not.toContain(directory);
    }
    expect(secrets.read).not.toHaveBeenCalled();
    expect(secrets.store).not.toHaveBeenCalled();
    expect(new Set(service.snapshot().tasks.map(task => task.workspace)).size).toBe(3);
    expect(await store.loadTasks()).toEqual([]);
    expect(await store.interruptedGoal()).toBeUndefined();
  } finally { await service.dispose(); vi.unstubAllGlobals(); }
  const interrupted = '00000000-0000-4000-8000-000000000001';
  await store.markGoal(interrupted);
  const resumed = new FleetService({ directory, userData: directory, secrets });
  try {
    await resumed.start();
    expect(resumed.snapshot().goalRun).toEqual({ state: 'interrupted', copies: join(directory, 'fleet-plan-' + interrupted) });
    expect(resumed.snapshot().tasks).toEqual([]);
    expect(await readFile(join(directory, 'fleet', 'active-goal'), 'utf8')).toBe(interrupted);
  } finally { await resumed.dispose(); }
}, 25_000);

it('reports only approved copy edits, never the task’s claims or a later change to the disk', async () => {
  let count = 0;
  const { service, requests } = localRunner(() => ++count <= 2
    ? { name: 'edit_file', args: { path: 'notes.md', find: 'first', replace: 'approved' } }
    : { name: 'finish', args: { summary: 'Edited hidden.md' } });
  try {
    await service.start();
    const receipt = await service.goalReview.check(plan(), model);
    await service.startGoal(receipt.id, () => true);
    await vi.waitFor(() => expect(service.snapshot().tasks.filter(t => t.approval)).toHaveLength(2), { timeout: 14_000 });
    const tasks = service.snapshot().tasks;
    const first = tasks.find(task => task.group?.number === 1)!;
    const other = tasks.find(task => task.group?.number === 2)!;
    expect(service.snapshot().goalRun?.edits).toBeUndefined();
    expect(() => service.goalEdit('anything')).toThrow(/finish/);
    service.approve(first.id, first.approval!.id, true);
    service.approve(other.id, other.approval!.id, false);
    await vi.waitFor(() => expect(service.snapshot().goalRun?.state).toBe('complete'), { timeout: 15_000 });
    const report = service.snapshot().goalRun!;
    expect(report.edits).toEqual([{ id: expect.any(String), path: 'src/notes.md', created: false, preview: true, taskId: first.id }]);
    expect(JSON.stringify(report)).not.toContain('approved line');
    const edit = report.edits![0];
    const copy = join(first.workspace!, 'notes.md');
    expect(await readFile(copy, 'utf8')).toBe('approved line\n');
    await writeFile(copy, 'later work');
    expect(service.goalEdit(edit.id)).toEqual({ path: edit.path, before: 'first line\n', after: 'approved line\n' });
    expect(await readFile(copy, 'utf8')).toBe('later work');
    expect(await readFile(join(root, edit.path), 'utf8')).toBe('first line\n');
    expect(await new FleetStore(directory).loadTasks()).toEqual([]);
    await service.control(first.id, 'remove');
    expect(service.snapshot().goalRun?.edits).toEqual([]);
    expect(() => service.goalEdit(edit.id)).toThrow(/unavailable/);
    expect(requests).toHaveLength(5);
  } finally { await service.dispose(); vi.unstubAllGlobals(); }
}, 35_000);

it('requires review, prevents command approvals and stops pending work and late approvals as one plan', async () => {
  const { service, requests } = localRunner(() => ({ name: 'edit_file', args: { path: 'notes.md', find: 'first', replace: 'next' } }));
  try {
    await service.start();
    const receipt = await service.goalReview.check(plan(), model);
    await service.startGoal(receipt.id, () => true);
    await vi.waitFor(() => expect(service.snapshot().tasks.filter(task => task.approval)).toHaveLength(2), { timeout: 10_000 });
    const task = service.snapshot().tasks[0];
    expect(task.autonomy).toBe('review');
    expect(service.hasPlanReview(task.id)).toBe(true);
    expect(service.hasPlanReview('other')).toBe(false);
    expect(task.approval?.kind).toBe('edit_file');
    const signal = new AbortController().signal;
    const command = { name: 'run_command', arguments: JSON.stringify({ command: 'git status' }) };
    const reply = await runStep({ task, calls: [{ ...command, id: 'unused' }], text: '', userData: directory, signal });
    expect(reply.approval).toBeUndefined();
    await expect(executeApproval(task, { ...task.approval!, kind: 'run_command' }, directory, signal)).rejects.toThrow(/not in this plan/);
    await expect(executeApproval(task, { ...task.approval!, kind: 'browse_page' }, directory, signal)).rejects.toThrow(/not in this plan/);
    expect(await readFile(join(task.workspace!, 'notes.md'), 'utf8')).toBe('first line\n');
    service.control(task.id, 'stop');
    expect(() => service.approve(task.id, task.approval!.id, true)).toThrow();
    await vi.waitFor(() => expect(service.snapshot().goalRun?.state).toBe('stopped'));
    expect(service.snapshot().tasks.map(item => item.status)).toEqual(['stopped', 'stopped']);
    expect(service.snapshot().goalRun?.edits).toEqual([]);
    expect(task.workspace).toContain(service.snapshot().goalRun!.copies);
    expect(() => service.control(task.id, 'resume')).toThrow(/new plan/);
    expect(() => service.approve(task.id, task.approval!.id, true)).toThrow();
    expect(requests).toHaveLength(2);
    expect(await readFile(join(root, 'src', 'notes.md'), 'utf8')).toBe('first line\n');
  } finally { await service.dispose(); vi.unstubAllGlobals(); }
}, 20_000);

it('honors Stop before any worktree or model request and does not accept a discarded review', async () => {
  const { service, requests } = localRunner(() => ({ name: 'finish', args: { summary: 'Ready.' } }));
  try {
    await service.start();
    const discard = await service.goalReview.check(plan(), model);
    service.goalReview.cancel();
    await expect(service.startGoal(discard.id, () => true)).rejects.toThrow(/changed/);
    const receipt = await service.goalReview.check(plan(), model);
    const id = await service.startGoal(receipt.id, () => true);
    service.stopGoal(id);
    await vi.waitFor(() => expect(service.snapshot().goalRun?.state).toBe('stopped'));
    expect(service.snapshot().tasks).toEqual([]);
    expect(git('worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(1);
    expect(requests).toHaveLength(0);
  } finally { await service.dispose(); vi.unstubAllGlobals(); }
});

it('does not run a dependent step after an unfinished task uses its last turn', async () => {
  const { service, requests } = localRunner(() => ({ name: 'list_files', args: {} }));
  try {
    await service.start();
    const receipt = await service.goalReview.check({ ...plan(), parallel: 1, turns: 1 }, model);
    await service.startGoal(receipt.id, () => true);
    await vi.waitFor(() => expect(service.snapshot().goalRun?.state).toBe('failed'), { timeout: 8000 });
    expect(requests).toHaveLength(1);
    expect(service.snapshot().tasks).toHaveLength(1);
    const task = service.snapshot().tasks[0];
    expect(task.turns).toHaveLength(1);
    expect(() => service.control(task.id, 'resume')).toThrow(/new plan/);
  } finally { await service.dispose(); vi.unstubAllGlobals(); }
}, 15_000);

it('ends a plan if a paused final-turn edit can no longer resume', async () => {
  const { service, requests } = localRunner(() => ({ name: 'edit_file', args: { path: 'notes.md', find: 'first', replace: 'last' } }));
  try {
    await service.start();
    const receipt = await service.goalReview.check({ ...plan(), parallel: 1, turns: 1 }, model);
    await service.startGoal(receipt.id, () => true);
    await vi.waitFor(() => expect(service.snapshot().tasks[0]?.approval?.kind).toBe('edit_file'), { timeout: 12_000 });
    const task = service.snapshot().tasks[0];
    service.approve(task.id, task.approval!.id, true);
    service.control(task.id, 'pause');
    await vi.waitFor(() => expect(service.snapshot().goalRun?.state).toBe('failed'));
    expect(requests).toHaveLength(1);
    expect(service.snapshot().tasks[0].status).toBe('stopped');
    expect(await readFile(join(task.workspace!, 'notes.md'), 'utf8')).toBe('first line\n');
  } finally { await service.dispose(); vi.unstubAllGlobals(); }
}, 20_000);
