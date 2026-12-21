import { execFileSync } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readFile, realpath, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { leadNativeGate, openLeadNativeProof, type LeadNativeProof } from '../src/main/fleet/lead-native-host';

vi.mock('node:fs/promises', async importOriginal => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return { ...actual, lstat: vi.fn(actual.lstat), rename: vi.fn(actual.rename) };
});
import { GoalReview } from '../src/main/fleet/goal-review';

const model = 'orbit-lead-proof-local';
const policy = { jobMicros: 9, taskMicros: [6, 5], totalMinutes: 12 };
let root: string;
let profile: string;
let project: string;
const git = (...args: string[]) => execFileSync('git', ['-C', project, '-c', 'user.name=Orbit Fixture',
  '-c', 'user.email=fixture@orbit.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
const gate = (stage = 'fleet-lead-pass') => ({ packaged: false, stage, root, profile, entry: join(root, 'scripts', 'continuity-app.cjs') });
const plan = () => ({ goal: 'Synthetic proof only', folder: project, parallel: 2, turns: 1, minutes: 6,
  tasks: ['guide', 'examples'].map(scope => ({ name: 'Read ' + scope, scope, after: [] })) });
const check = (host: LeadNativeProof, owner: GoalReview, terms: unknown = policy) =>
  host.check(owner, () => 2, async () => [model], plan(), model, terms);
const review = () => {
  const owner = new GoalReview(() => 2, async () => [model]);
  owner.picked(project);
  return owner;
};

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'orbit-lead-native-gate-')));
  profile = join(root, '.cache', 'continuity-test-lead0');
  project = join(profile, 'fleet-lead-proof-project');
  for (const scope of ['guide', 'examples']) {
    await mkdir(join(project, scope), { recursive: true });
    await writeFile(join(project, scope, 'notes.txt'), 'fixture only\n');
  }
  git('init', '--quiet', '--initial-branch=main', '--template=');
  git('add', '.');
  git('commit', '--quiet', '--no-gpg-sign', '-m', 'Synthetic checkpoint');
});
afterEach(async () => { await rm(root, { recursive: true, force: true, maxRetries: 5 }); });

it('never creates the native host in packaged mode, even with an otherwise valid exact fixture gate', async () => {
  expect(await leadNativeGate(gate())).toBe('fleet-lead-pass');
  expect(await openLeadNativeProof({ ...gate(), packaged: true })).toBeUndefined();
  expect(await openLeadNativeProof({ ...gate(), entry: join(root, 'scripts', 'another-app.cjs') })).toBeUndefined();
  expect(await openLeadNativeProof({ ...gate(), stage: 'goal-combine' })).toBeUndefined();
  expect(await openLeadNativeProof({ ...gate(), profile: root })).toBeUndefined();
  expect(await openLeadNativeProof({ ...gate(), profile: join(root, '.cache', 'wrong-profile') })).toBeUndefined();
  expect(await readdir(profile)).toEqual(['fleet-lead-proof-project']);
});

it('binds exact valid plan limits to one receipt that cannot cross into the manual start path', async () => {
  const owner = review();
  const host = openLeadNativeProof(gate())!;
  const manual = await owner.check(plan(), model);
  await expect(host.take(manual.id)).rejects.toThrow();
  expect(owner.checkedPlanPreview()?.displayRevision).toBe(manual.displayRevision);
  const chosen = { ...policy, taskMicros: [...policy.taskMicros] };
  const lead = await check(host, owner, chosen);
  chosen.taskMicros[0] = 8;
  expect(owner.checkedPlanPreview()).toBeUndefined();
  expect(owner.checkedDraft(lead.displayRevision)).toBeUndefined();
  await expect(owner.take(lead.id)).rejects.toThrow();
  expect((await host.take(lead.id)).policy).toEqual(policy);
  await expect(host.take(lead.id)).rejects.toThrow();
  owner.picked(project);
  const secondManual = await owner.check(plan(), model);
  await expect(host.take(secondManual.id)).rejects.toThrow();
  expect(await owner.take(secondManual.id)).toMatchObject({ plan: plan() });
});

it('rejects an invalid limit, and revokes the lead receipt if the selected project changes', async () => {
  const owner = review(), host = openLeadNativeProof(gate())!;
  for (const limits of [{ ...policy, jobMicros: -1 }, { ...policy, taskMicros: [1] },
    { ...policy, totalMinutes: Infinity }, { ...policy, unexpected: true }]) {
    await expect(check(host, owner, limits)).rejects.toThrow();
  }
  const lead = await check(host, owner);
  owner.picked(profile);
  await expect(host.take(lead.id)).rejects.toThrow();
});

it('admits two bounded fake workers, retries only the failed scope and stops at final PC review', async () => {
  const head = git('rev-parse', 'HEAD');
  const owner = review(), host = (await openLeadNativeProof(gate()))!;
  expect(host.accepts({ ...plan(), folder: root })).toBe(false);
  const checked = await check(host, owner);
  const job = await host.start(await host.take(checked.id));
  const result = await vi.waitFor(async () => {
    const view = await host.status();
    expect(view).toMatchObject({ state: 'pc-review', job, fakeCalls: 3, reservations: [] });
    return view;
  });
  expect(result).toMatchObject({ events: [
    { kind: 'approved' }, { kind: 'intent', task: 1, attempt: 1 }, { kind: 'fake-start', task: 1, attempt: 1 },
    { kind: 'intent', task: 2, attempt: 1 }, { kind: 'fake-start', task: 2, attempt: 1 },
    { kind: 'fake-failed', task: 1, attempt: 1 }, { kind: 'fake-reviewed', task: 2, attempt: 1 },
    { kind: 'retry', task: 1, attempt: 2, reason: 'fake-worker-failed' }, { kind: 'intent', task: 1, attempt: 2 },
    { kind: 'fake-start', task: 1, attempt: 2 }, { kind: 'fake-reviewed', task: 1, attempt: 2 }, { kind: 'pc-review' },
  ] });
  expect(git('rev-parse', 'HEAD')).toBe(head);
  expect(git('worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(1);
  expect(git('status', '--porcelain')).toBe('');
});

it('holds an exact approved job cap before any fake worker launch', async () => {
  const owner = review(), host = (await openLeadNativeProof(gate('fleet-lead-held')))!;
  const checked = await check(host, owner, { ...policy, jobMicros: 2 });
  await host.start(await host.take(checked.id));
  await vi.waitFor(async () => expect(await host.status()).toMatchObject({ state: 'held',
    fakeCalls: 0, reservations: [], events: [{ kind: 'approved' }, { kind: 'held', reason: 'job-cap' }] }));
});

it('holds a durable reservation if its deadline expires while checkpointing before fake launch', async () => {
  let now = 1000;
  const owner = review(), host = openLeadNativeProof(gate(), () => now)!;
  const checked = await check(host, owner);
  const deadline = now + policy.totalMinutes * 60_000;
  const renameOriginal = vi.mocked(rename).getMockImplementation()!;
  let entered!: () => void, resume!: () => void;
  const atIntentWrite = new Promise<void>(resolve => { entered = resolve; });
  const continueWriting = new Promise<void>(resolve => { resume = resolve; });
  vi.mocked(rename).mockImplementationOnce(renameOriginal).mockImplementationOnce(async (from, to) => {
    entered();
    await continueWriting;
    return renameOriginal(from, to);
  });
  await host.start(await host.take(checked.id));
  await atIntentWrite;
  now = deadline;
  resume();
  await vi.waitFor(async () => expect(await host.status()).toMatchObject({ state: 'held', fakeCalls: 0,
    reservations: [3], events: [{ kind: 'approved' }, { kind: 'intent', task: 1 },
      { kind: 'held', task: 1, reason: 'deadline-before-start' }] }));
  const reopening = openLeadNativeProof(gate('fleet-lead-reopen'), () => now)!;
  expect(await reopening.status()).toMatchObject({ state: 'held', fakeCalls: 0, reservations: [3] });
});

it('does not trust a different durable deadline even if the proof binding and booking are unchanged', async () => {
  const owner = review(), host = openLeadNativeProof(gate(), () => 1000)!;
  const checked = await check(host, owner);
  const renameOriginal = vi.mocked(rename).getMockImplementation()!;
  vi.mocked(rename).mockImplementationOnce(renameOriginal).mockImplementationOnce(async (from, to) => {
    const proof = JSON.parse(await readFile(from, 'utf8'));
    proof.deadline += 60000;
    await writeFile(from, JSON.stringify(proof));
    await renameOriginal(from, to);
  });
  await host.start(await host.take(checked.id));
  await vi.waitFor(async () => expect(await host.status()).toMatchObject({ state: 'error', fakeCalls: 0, reservations: [3] }));
});

it('shows interrupted durable intents as reserved after re-opening, without replay or durable access data', async () => {
  const owner = review(), active = (await openLeadNativeProof(gate('fleet-lead-crash')))!;
  const checked = await check(active, owner);
  const job = await active.start(await active.take(checked.id));
  await vi.waitFor(async () => expect(await active.status()).toMatchObject({ state: 'running', job, fakeCalls: 2,
    reservations: [3, 4], events: [{ kind: 'approved' }, { kind: 'intent' }, { kind: 'fake-start' },
      { kind: 'intent' }, { kind: 'fake-start' }] }));
  const filename = join(profile, 'fleet-lead-native-proof.json');
  const bytes = await readFile(filename, 'utf8');
  for (const privateInput of [project, plan().goal, checked.id, checked.displayRevision, model]) expect(bytes).not.toContain(privateInput);
  const resumed = (await openLeadNativeProof(gate('fleet-lead-reopen')))!;
  expect(await resumed.status()).toMatchObject({ state: 'interrupted', job, fakeCalls: 0, reservations: [3, 4] });
  owner.picked(project);
  await expect(check(resumed, owner)).rejects.toThrow();
  await expect(resumed.take(checked.id)).rejects.toThrow();
  expect(await readFile(filename, 'utf8')).toBe(bytes);
});

it('serializes status inspection with a pending atomic checkpoint replacement', async () => {
  const owner = review(), host = openLeadNativeProof(gate())!;
  const checked = await check(host, owner);
  const filename = join(profile, 'fleet-lead-native-proof.json');
  const actualRename = vi.mocked(rename).getMockImplementation()!;
  const actualLstat = vi.mocked(lstat).getMockImplementation()!;
  let reached!: () => void, finish!: () => void;
  const pending = new Promise<void>(resolve => { reached = resolve; });
  const allowed = new Promise<void>(resolve => { finish = resolve; });
  let replacing = false;
  let overlapped = false;
  vi.mocked(lstat).mockImplementation((...args) => {
    if (replacing && args[0] === filename) overlapped = true;
    return actualLstat(...args);
  });
  vi.mocked(rename).mockImplementationOnce(actualRename).mockImplementationOnce(async (from, to) => {
    // This is the first intent after the approved checkpoint, not a fake timer or sleep.
    replacing = true;
    reached();
    try {
      await allowed;
      return await actualRename(from, to);
    } finally { replacing = false; }
  });
  try {
    await host.start(await host.take(checked.id));
    await pending;
    const observe = host.status();
    finish();
    const snapshot = await observe;
    await vi.waitFor(async () => expect(await host.status()).toMatchObject({ state: 'pc-review', fakeCalls: 3 }));
    expect(overlapped, 'status must not inspect the previous inode during replacement').toBe(false);
    expect(snapshot).toMatchObject({ state: 'running', fakeCalls: 0, reservations: [3], events: [
      { kind: 'approved' }, { kind: 'intent', task: 1, attempt: 1 },
    ] });
  } finally {
    finish();
    vi.mocked(lstat).mockImplementation(actualLstat);
  }
});
