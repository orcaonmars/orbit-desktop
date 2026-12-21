import { execFileSync } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { proposePlan } from '../src/fleet-plan';
import { GoalReview } from '../src/main/fleet/goal-review';
import { LeadDrafts } from '../src/main/fleet/lead-drafts';

vi.mock('node:fs/promises', async importOriginal => {
  const real = await importOriginal<typeof import('node:fs/promises')>();
  return { ...real, lstat: vi.fn(real.lstat) };
});

let directory: string;
let project: string;
let profile: string;
let file: string;
const model = 'local/synthetic-model';
const git = (...args: string[]) => execFileSync('git', args, { cwd: project, encoding: 'utf8' }).trim();
const plan = () => proposePlan('Explain the new receipt column', project, 2);
const host = (focused = vi.fn(() => true)) => {
  const models = vi.fn(async () => [model]);
  const now = vi.fn(() => 1000);
  const review = new GoalReview(() => 2, models, now);
  return { now, models, review, drafts: new LeadDrafts(profile, focused, () => review) };
};

async function holdDraftRead() {
  const stat = await lstat(file);
  let release = () => {};
  const diskRead = new Promise<typeof stat>(resolve => { release = () => resolve(stat); });
  vi.mocked(lstat).mockImplementationOnce(() => diskRead);
  return release;
}

beforeEach(async () => {
  directory = await realpath(await mkdtemp(join(tmpdir(), 'orbit-lead-drafts-')));
  profile = join(directory, 'profile');
  project = join(directory, 'scratch-project');
  file = join(profile, 'fleet-lead-draft.json');
  await mkdir(profile);
  await mkdir(project);
  git('init', '--quiet', '--initial-branch=main', '--template=');
  git('config', 'user.name', 'Orcaonmars');
  git('config', 'user.email', '338427511+orcaonmars@users.noreply.github.com');
  for (const { scope } of plan().tasks) {
    await mkdir(join(project, scope));
    await writeFile(join(project, scope, 'notes.md'), 'synthetic data');
  }
  git('add', '-A');
  git('commit', '--no-gpg-sign', '--no-verify', '--quiet', '-m', 'Synthetic starting point');
});
afterEach(async () => { await rm(directory, { recursive: true, force: true, maxRetries: 5 }); });

it('starts disabled; checking a plan and toggling the setting do not write a draft', async () => {
  const { review, drafts, models } = host();
  review.picked(project);
  const receipt = await review.check(plan(), model);
  expect(await readdir(profile)).toEqual([]);
  for (const action of ['save', 'open', 'remove']) await expect(drafts.handle(action, receipt.displayRevision)).rejects.toThrow();
  await drafts.handle('enable');
  expect(await drafts.handle('open')).toBeUndefined();
  await drafts.handle('disable');
  await expect(drafts.handle('save', receipt.displayRevision)).rejects.toThrow();
  expect(await readdir(profile)).toEqual([]);
  expect(models).toHaveBeenCalledTimes(1);
});

it('saves the exact checked outline and opens only editable text after restarting the host', async () => {
  const first = host();
  first.review.picked(project);
  const checked = await first.review.check(plan(), model);
  const { goal, tasks, parallel, turns, minutes } = plan();
  const expected = { goal, tasks, parallel, turns, minutes };
  const head = git('rev-parse', 'HEAD');
  await first.drafts.handle('enable');
  await first.drafts.handle('save', checked.displayRevision);
  const stored = await readFile(file, 'utf8');
  expect(JSON.parse(stored)).toEqual({ version: 1, draft: expected });
  for (const privateFact of [project, model, checked.id, checked.commit, checked.displayRevision]) expect(stored).not.toContain(privateFact);
  expect(first.review.checkedPlanPreview()?.displayRevision).toBe(checked.displayRevision);
  expect(first.models).toHaveBeenCalledTimes(1);

  const resumed = host();
  await expect(resumed.drafts.handle('open')).rejects.toThrow();
  expect(resumed.models).not.toHaveBeenCalled();
  resumed.review.picked(project);
  const another = await resumed.review.check(plan(), model);
  resumed.models.mockClear();
  await resumed.drafts.handle('enable');
  const reopened = await resumed.drafts.handle('open');
  expect(reopened).toEqual(expected);
  expect(resumed.review.selected).toBeUndefined();
  expect(resumed.review.checkedPlanPreview()).toBeUndefined();
  await expect(resumed.review.take(another.id)).rejects.toThrow();
  await expect(resumed.review.take(checked.id)).rejects.toThrow();
  await expect(resumed.review.check({ ...reopened, folder: project }, model)).rejects.toThrow();
  expect(resumed.models).not.toHaveBeenCalled();

  resumed.review.picked(project);
  const fresh = await resumed.review.check({ ...reopened, folder: project }, model);
  expect(fresh.id).not.toBe(checked.id);
  expect(resumed.models).toHaveBeenCalledTimes(1);
  expect(git('rev-parse', 'HEAD')).toBe(head);
  expect(git('worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(1);
  expect(git('status', '--porcelain')).toBe('');
});

it('rejects unmatched, replaced, expired or unfocused save requests', async () => {
  const focused = vi.fn(() => true);
  const { review, drafts, now, models } = host(focused);
  review.picked(project);
  const first = await review.check(plan(), model);
  await drafts.handle('enable');
  await expect(drafts.handle('save', first.id)).rejects.toThrow();
  const latest = await review.check({ ...plan(), goal: 'Check only the examples' }, model);
  await expect(drafts.handle('save', first.displayRevision)).rejects.toThrow();
  focused.mockReturnValue(false);
  await expect(drafts.handle('save', latest.displayRevision)).rejects.toThrow();
  await expect(drafts.handle('open')).rejects.toThrow();
  focused.mockReturnValue(true);
  now.mockReturnValue(121000);
  await expect(drafts.handle('save', latest.displayRevision)).rejects.toThrow();
  expect(await readdir(profile)).toEqual([]);
  expect(models).toHaveBeenCalledTimes(2);
});

it('keeps the last good draft when the window loses focus before replacement', async () => {
  const focused = vi.fn(() => true);
  const { review, drafts } = host(focused);
  review.picked(project);
  const first = await review.check(plan(), model);
  await drafts.handle('enable');
  await drafts.handle('save', first.displayRevision);
  const saved = await readFile(file, 'utf8');
  const latest = await review.check({ ...plan(), goal: 'Check only the examples' }, model);
  focused.mockReturnValueOnce(true).mockReturnValueOnce(true).mockReturnValueOnce(true).mockReturnValueOnce(false);
  await expect(drafts.handle('save', latest.displayRevision)).rejects.toThrow();
  expect(await readdir(profile)).toEqual(['fleet-lead-draft.json']);
  expect(await readFile(file, 'utf8')).toBe(saved);
});

it('ignores an abandoned temporary checkpoint and rejects corrupt or out-of-scope data', async () => {
  const { review, drafts, models } = host();
  await drafts.handle('enable');
  await writeFile(file + '.interrupted.tmp', '{');
  expect(await drafts.handle('open')).toBeUndefined();
  const { goal, tasks, parallel, turns, minutes } = plan();
  const draft = { goal, tasks, parallel, turns, minutes };
  for (const raw of ['{', ' '.repeat(17 * 1024), JSON.stringify({ version: 99, draft }),
    JSON.stringify({ version: 1, draft: { ...draft, folder: project } }),
    JSON.stringify({ version: 1, draft: { ...draft, tasks: [{ ...tasks[0], scope: project }, ...tasks.slice(1)] } })]) {
    await writeFile(file, raw);
    await expect(drafts.handle('open')).rejects.toThrow();
    expect(review.checkedPlanPreview()).toBeUndefined();
  }
  expect(models).not.toHaveBeenCalled();
});

it('cannot clear a selection or exact approval made while reading an older saved draft', async () => {
  const { review, drafts, models } = host();
  review.picked(project);
  const earlier = await review.check(plan(), model);
  await drafts.handle('enable');
  await drafts.handle('save', earlier.displayRevision);

  const release = await holdDraftRead();
  const staleOpen = expect(drafts.handle('open')).rejects.toThrow('lead-draft-unavailable');
  review.picked(project);
  const later = await review.check({ ...plan(), goal: 'Keep this newer check' }, model);
  release();
  await staleOpen;

  expect(review.selected).toBe(project);
  expect(review.checkedPlanPreview()?.displayRevision).toBe(later.displayRevision);
  await expect(review.take(later.id)).resolves.toMatchObject({ plan: { goal: 'Keep this newer check' } });
  expect(models).toHaveBeenCalledTimes(3);
});

it('rejects an interrupted open when an already-pending check publishes a newer receipt', async () => {
  const { review, drafts, models } = host();
  review.picked(project);
  const earlier = await review.check(plan(), model);
  await drafts.handle('enable');
  await drafts.handle('save', earlier.displayRevision);

  let arrived = () => {};
  let releaseModels = () => {};
  const reachedModels = new Promise<void>(resolve => { arrived = resolve; });
  models.mockImplementationOnce(() => new Promise(resolve => {
    releaseModels = () => resolve([model]);
    arrived();
  }));
  const checking = review.check({ ...plan(), goal: 'A check already in progress' }, model);
  await reachedModels;
  const releaseDisk = await holdDraftRead();
  const staleOpen = expect(drafts.handle('open')).rejects.toThrow('lead-draft-unavailable');
  releaseModels();
  const later = await checking;
  releaseDisk();
  await staleOpen;
  expect(review.checkedPlanPreview()?.displayRevision).toBe(later.displayRevision);
});

it('deletes a valid draft left by a crash without sweeping other profile files', async () => {
  const before = host();
  before.review.picked(project);
  const checked = await before.review.check(plan(), model);
  await before.drafts.handle('enable');
  await before.drafts.handle('save', checked.displayRevision);
  const outline = await readFile(file);
  const abandoned = file + '.12345678-abcd-4123-8abc-0123456789af.tmp';
  const other = file + '.old-cache.tmp';
  const subdirectory = file + '.12345678-abcd-4123-9abc-0123456789af.tmp';
  await writeFile(abandoned, outline);
  await writeFile(other, 'not created by the draft writer');
  await mkdir(subdirectory);
  await writeFile(join(profile, 'unrelated.json'), 'profile preference');

  const after = host();
  expect(await readFile(abandoned)).toEqual(outline);
  await after.drafts.handle('enable');
  await after.drafts.handle('remove');
  await expect(readFile(abandoned)).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(readFile(file)).rejects.toMatchObject({ code: 'ENOENT' });
  expect((await readdir(profile)).sort()).toEqual([
    'fleet-lead-draft.json.12345678-abcd-4123-9abc-0123456789af.tmp',
    'fleet-lead-draft.json.old-cache.tmp',
    'unrelated.json',
  ]);
  expect(await readFile(other, 'utf8')).toBe('not created by the draft writer');
  expect(await readFile(join(profile, 'unrelated.json'), 'utf8')).toBe('profile preference');
  expect(after.models).not.toHaveBeenCalled();
});

it.skipIf(process.platform === 'win32')('refuses to open a link and deletes only the profile entry', async () => {
  const { drafts } = host();
  const target = join(project, 'src', 'notes.md');
  const { goal, tasks, parallel, turns, minutes } = plan();
  const content = JSON.stringify({ version: 1, draft: { goal, tasks, parallel, turns, minutes } });
  await writeFile(target, content);
  await symlink(target, file);
  await drafts.handle('enable');
  await expect(drafts.handle('open')).rejects.toThrow('lead-draft-unavailable');
  await drafts.handle('remove');
  expect(await readdir(profile)).toEqual([]);
  expect(await readFile(target, 'utf8')).toBe(content);
});

it('removes only the saved app-profile outline and preserves the checked project', async () => {
  const { review, drafts, models } = host();
  review.picked(project);
  const receipt = await review.check(plan(), model);
  await drafts.handle('enable');
  await drafts.handle('save', receipt.displayRevision);
  await drafts.handle('remove');
  await drafts.handle('remove');
  expect(await readdir(profile)).toEqual([]);
  expect(review.checkedPlanPreview()?.displayRevision).toBe(receipt.displayRevision);
  expect(await readFile(join(project, 'src', 'notes.md'), 'utf8')).toBe('synthetic data');
  expect(git('status', '--porcelain')).toBe('');
  expect(models).toHaveBeenCalledTimes(1);
});
