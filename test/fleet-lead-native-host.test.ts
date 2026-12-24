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

// Every step runs real Git and saves files, so a busy runner can need more than the usual second.
vi.setConfig({ testTimeout: 30_000 });
const settles = <T>(ready: () => T | Promise<T>) => vi.waitFor(ready, { timeout: 15_000 });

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
  const result = await settles(async () => {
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
  await settles(async () => expect(await host.status()).toMatchObject({ state: 'held',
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
  await settles(async () => expect(await host.status()).toMatchObject({ state: 'held', fakeCalls: 0,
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
  await settles(async () => expect(await host.status()).toMatchObject({ state: 'error', fakeCalls: 0, reservations: [3] }));
});

it('shows interrupted durable intents as reserved after re-opening, without replay or durable access data', async () => {
  const owner = review(), active = (await openLeadNativeProof(gate('fleet-lead-crash')))!;
  const checked = await check(active, owner);
  const job = await active.start(await active.take(checked.id));
  await settles(async () => expect(await active.status()).toMatchObject({ state: 'running', job, fakeCalls: 2,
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
    await settles(async () => expect(await host.status()).toMatchObject({ state: 'pc-review', fakeCalls: 3 }));
    expect(overlapped, 'status must not inspect the previous inode during replacement').toBe(false);
    expect(snapshot).toMatchObject({ state: 'running', fakeCalls: 0, reservations: [3], events: [
      { kind: 'approved' }, { kind: 'intent', task: 1, attempt: 1 },
    ] });
  } finally {
    finish();
    vi.mocked(lstat).mockImplementation(actualLstat);
  }
});

async function checkedCandidate(now = () => 1000, elapsed = () => 0) {
  const owner = review(), host = openLeadNativeProof(gate('fleet-lead-candidate'), now, elapsed)!;
  const checked = await check(host, owner);
  const start = await host.take(checked.id);
  const checkpoint = join(profile, 'fleet-lead-native-proof.json');
  const original = vi.mocked(rename).getMockImplementation()!;
  let committed!: (phase: string) => void, failed!: (error: unknown) => void;
  const milestone = new Promise<string>((resolve, reject) => { committed = resolve; failed = reject; });
  // Worker setup is complete only after the real terminal checkpoint replacement, not after a polling interval.
  vi.mocked(rename).mockImplementation(async (from, to) => {
    if (to !== checkpoint) return original(from, to);
    try {
      const { phase } = JSON.parse(await readFile(from, 'utf8')) as { phase: string };
      await original(from, to);
      if (phase !== 'running') committed(phase);
    } catch (error) {
      failed(error);
      throw error;
    }
  });
  try {
    const [job, phase] = await Promise.all([host.start(start), milestone]);
    expect(phase).toBe('pc-review');
    const status = await host.status();
    expect(status).toMatchObject({ job, state: 'pc-review', candidatePermit: { id: expect.any(String) } });
    if (!('candidatePermit' in status) || !status.candidatePermit) throw new Error('No candidate proof permit');
    return { host, status, permit: status.candidatePermit, planReceipt: checked.id, job };
  } finally { vi.mocked(rename).mockImplementation(original); }
}
const branches = () => git('for-each-ref', '--format=%(refname)', 'refs/orbit/candidates/');

it('reviews exact worker bytes, retries one rejected result and creates only the separately approved candidate', async () => {
  const head = git('rev-parse', 'HEAD');
  await writeFile(join(project, 'owned.txt'), 'original unsaved draft');
  await writeFile(join(project, 'staged.txt'), 'original staged draft');
  git('add', 'staged.txt');
  const index = git('ls-files', '--stage'), dirty = git('status', '--porcelain');
  const { host, status, permit, planReceipt, job } = await checkedCandidate();
  expect(status).toMatchObject({ events: expect.arrayContaining([
    { kind: 'fake-rejected', task: 1, attempt: 1 }, { kind: 'fake-reviewed', task: 2, attempt: 1 },
    { kind: 'retry', task: 1, attempt: 2, reason: 'fixture-output-rejected' }, { kind: 'fake-reviewed', task: 1, attempt: 2 },
  ]), fakeCalls: 3, reservations: [] });
  expect(permit.base).toBe(head);
  expect(permit.files).toEqual([{ path: 'guide/lead-result.txt', text: 'Reviewed guide result.\n' },
    { path: 'examples/lead-result.txt', text: 'Reviewed examples result.\n' }]);
  const persisted = join(profile, 'fleet-lead-native-proof.json');
  expect(await readFile(persisted, 'utf8')).not.toContain(permit.id);
  await expect(host.approveCandidate(planReceipt, () => true)).rejects.toThrow();
  await expect(host.approveCandidate(job, () => true)).rejects.toThrow();
  await expect(host.approveCandidate(permit.id, () => false)).rejects.toThrow();
  expect(branches()).toBe('');
  expect(git('worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(1);
  // Attacker-controlled renderer copies of previews are not inputs to the host approval.
  permit.files[0].text = 'Edited renderer preview';
  const pending = host.approveCandidate(permit.id, () => true);
  await expect(host.approveCandidate(permit.id, () => true)).rejects.toThrow();
  const combined = await pending;
  expect(branches()).toBe(combined.ref);
  expect(git('rev-parse', combined.ref)).toBe(combined.commit);
  expect(git('diff', '--name-only', head, combined.ref).split(/\r?\n/)).toEqual(['examples/lead-result.txt', 'guide/lead-result.txt']);
  expect(git('show', combined.ref + ':guide/lead-result.txt')).toBe('Reviewed guide result.');
  expect(git('show', combined.ref + ':examples/lead-result.txt')).toBe('Reviewed examples result.');
  expect(git('rev-list', '--count', head + '..' + combined.ref)).toBe('2');
  expect(git('rev-parse', 'HEAD')).toBe(head);
  expect(git('branch', '--show-current')).toBe('main');
  expect(git('ls-files', '--stage')).toBe(index);
  expect(git('status', '--porcelain')).toBe(dirty);
  expect(await readFile(join(project, 'owned.txt'), 'utf8')).toBe('original unsaved draft');
  expect(await host.status()).toMatchObject({ state: 'candidate-ready', candidate: combined });
  expect(await readFile(persisted, 'utf8')).not.toMatch(/Reviewed guide|Reviewed examples|Rejected fixture|fleet-lead-candidate-/);
});

it('builds the candidate from the reviewed base after a switch, leaving the current checkout and both reflogs alone', async () => {
  const { host, permit } = await checkedCandidate();
  git('switch', '--quiet', '-c', 'owner-edits');
  await writeFile(join(project, 'another.txt'), 'later commit');
  git('add', 'another.txt');
  git('commit', '--quiet', '-m', 'Changed branch after review');
  await writeFile(join(project, 'another.txt'), 'not staged');
  await writeFile(join(project, 'staged.txt'), 'staged');
  git('add', 'staged.txt');
  const snapshot = async () => Promise.all(['HEAD', 'index', 'refs/heads/main', 'refs/heads/owner-edits',
    'logs/HEAD', 'logs/refs/heads/main', 'logs/refs/heads/owner-edits'].map(path => readFile(join(project, '.git', path))));
  const before = await snapshot();
  const result = await host.approveCandidate(permit.id, () => true);
  expect(result.reviewedCommit).toBe(permit.base);
  expect(result.ref).toMatch(/^refs\/orbit\/candidates\//);
  expect(git('rev-parse', result.ref + '~2')).toBe(permit.base);
  expect(git('ls-tree', '--name-only', result.ref, 'another.txt')).toBe('');
  expect(await snapshot()).toEqual(before);
  expect(await readFile(join(project, 'another.txt'), 'utf8')).toBe('not staged');
  expect(await readFile(join(project, 'staged.txt'), 'utf8')).toBe('staged');
  await expect(host.approveCandidate(permit.id, () => true)).rejects.toThrow();
});

it('never replaces an existing candidate ref or reuses the spent permit', async () => {
  const { host, permit, job } = await checkedCandidate();
  const ref = 'refs/orbit/candidates/' + job;
  git('update-ref', ref, permit.base);
  await expect(host.approveCandidate(permit.id, () => true)).rejects.toThrow();
  expect(git('rev-parse', ref)).toBe(permit.base);
  await expect(host.approveCandidate(permit.id, () => true)).rejects.toThrow();
});

it('leaves no candidate if PC focus is lost during ref-free preparation', async () => {
  const { host, permit } = await checkedCandidate();
  let focused = true;
  const merge = await import('../src/main/fleet/goal-merge');
  const original = merge.prepareGoal;
  const prepare = vi.spyOn(merge, 'prepareGoal').mockImplementationOnce(async input => {
    const result = await original(input);
    focused = false;
    return result;
  });
  try {
    await expect(host.approveCandidate(permit.id, () => focused)).rejects.toThrow();
    expect(prepare).toHaveBeenCalledOnce();
    expect(branches()).toBe('');
  } finally { prepare.mockRestore(); }
});

it('does not publish or replay if elapsed time expires during preparation despite an earlier wall clock', async () => {
  let now = 1000;
  const { host, permit } = await checkedCandidate(() => now);
  const merge = await import('../src/main/fleet/goal-merge');
  const original = merge.prepareGoal;
  // Advance only the elapsed-time timer. The independent wall clock remains within its deadline.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const prepare = vi.spyOn(merge, 'prepareGoal').mockImplementationOnce(async input => {
    const result = await original(input);
    now += 1;
    vi.advanceTimersByTime(permit.until - 1000);
    return result;
  });
  try {
    await expect(host.approveCandidate(permit.id, () => true)).rejects.toThrow();
    expect(prepare).toHaveBeenCalledOnce();
    expect(now).toBeLessThan(permit.until);
    expect(branches()).toBe('');
    expect(await host.status()).toMatchObject({ state: 'interrupted' });
    await expect(host.approveCandidate(permit.id, () => true)).rejects.toThrow();
    const restarted = openLeadNativeProof(gate('fleet-lead-reopen'), () => now)!;
    expect(await restarted.status()).toMatchObject({ state: 'interrupted', fakeCalls: 0 });
    await expect(restarted.approveCandidate(permit.id, () => true)).rejects.toThrow();
    expect(branches()).toBe('');
  } finally { prepare.mockRestore(); vi.useRealTimers(); }
});

it('refuses a partial combine when the second reviewed change conflicts with the first', async () => {
  const { host, permit } = await checkedCandidate();
  const merge = await import('../src/main/fleet/goal-merge');
  const original = merge.prepareGoal;
  const prepare = vi.spyOn(merge, 'prepareGoal').mockImplementationOnce(async input => {
    // Simulate two results for the same file at the real shared combiner boundary.
    const [first, second] = input.tasks;
    const result = await original({ ...input, tasks: [first, { ...second, root: first.root, scope: first.scope }] });
    expect(result.parts.map(part => part.state)).toEqual(['combined', 'conflict']);
    return result;
  });
  try {
    await expect(host.approveCandidate(permit.id, () => true)).rejects.toThrow();
    expect(prepare).toHaveBeenCalledOnce();
    expect(branches()).toBe('');
    await expect(host.approveCandidate(permit.id, () => true)).rejects.toThrow();
  } finally { prepare.mockRestore(); }
});

it('holds an unknown publication outcome without replay when its final checkpoint is lost', async () => {
  const { host, permit, job } = await checkedCandidate();
  const original = vi.mocked(rename).getMockImplementation()!;
  vi.mocked(rename).mockImplementationOnce(original).mockImplementationOnce(async () => { throw new Error('fixture lost ack'); });
  await expect(host.approveCandidate(permit.id, () => true)).rejects.toThrow();
  const ref = 'refs/orbit/candidates/' + job;
  expect(branches()).toBe(ref);
  const commit = git('rev-parse', ref);
  const restart = openLeadNativeProof(gate('fleet-lead-reopen'), () => 1000)!;
  expect(await restart.status()).toMatchObject({ state: 'interrupted', fakeCalls: 0 });
  await expect(restart.approveCandidate(permit.id, () => true)).rejects.toThrow();
  expect(git('rev-parse', ref)).toBe(commit);
});

it('fails closed without a candidate copy after the permit expires while its intent write is blocked', async () => {
  let now = 1000;
  const { host, permit } = await checkedCandidate(() => now);
  const renameOriginal = vi.mocked(rename).getMockImplementation()!;
  let entered!: () => void, resume!: () => void;
  const atIntentWrite = new Promise<void>(resolve => { entered = resolve; });
  const continueWriting = new Promise<void>(resolve => { resume = resolve; });
  vi.mocked(rename).mockImplementationOnce(async (from, to) => {
    entered();
    await continueWriting;
    return renameOriginal(from, to);
  });
  const pending = host.approveCandidate(permit.id, () => true);
  await atIntentWrite;
  now = permit.until;
  resume();
  await expect(pending).rejects.toThrow();
  now--;
  await expect(host.approveCandidate(permit.id, () => true)).rejects.toThrow();
  expect(branches()).toBe('');
  expect((await readdir(profile)).some(name => name.startsWith('fleet-lead-candidate-'))).toBe(false);
  const reopened = openLeadNativeProof(gate('fleet-lead-reopen'), () => now)!;
  expect(await reopened.status()).toMatchObject({ state: 'interrupted', fakeCalls: 0 });
  await expect(reopened.approveCandidate(permit.id, () => true)).rejects.toThrow();
});

it('refuses linked project metadata before checking the synthetic candidate plan', async () => {
  const host = openLeadNativeProof(gate('fleet-lead-candidate'))!;
  await writeFile(join(project, '.git', 'commondir'), '../../not-a-proof-project\n');
  await expect(check(host, review())).rejects.toThrow();
  expect(await host.status()).toMatchObject({ state: 'empty', fakeCalls: 0 });
});

it('queues status reads behind the candidate-ready marker and never reopens its permission', async () => {
  const { host, permit, job } = await checkedCandidate();
  const originalRename = vi.mocked(rename).getMockImplementation()!;
  const originalLstat = vi.mocked(lstat).getMockImplementation()!;
  const filename = join(profile, 'fleet-lead-native-proof.json');
  let enter!: () => void, resume!: () => void;
  const replacing = new Promise<void>(resolve => { enter = resolve; });
  const allowed = new Promise<void>(resolve => { resume = resolve; });
  let inReplace = false;
  let overlapped = false;
  vi.mocked(lstat).mockImplementation((...args) => {
    if (inReplace && args[0] === filename) overlapped = true;
    return originalLstat(...args);
  });
  vi.mocked(rename).mockImplementationOnce(originalRename).mockImplementationOnce(async (from, to) => {
    // The second write is candidate-ready, after the actual synthetic branch already exists.
    inReplace = true;
    enter();
    try {
      await allowed;
      return await originalRename(from, to);
    } finally { inReplace = false; }
  });
  try {
    const approval = host.approveCandidate(permit.id, () => true);
    const barrier = await Promise.race([replacing.then(() => 'replace'), approval.then(() => 'missing marker')]);
    expect(barrier).toBe('replace');
    const view = host.status();
    resume();
    const [candidate, snapshot] = await Promise.all([approval, view]);
    expect(overlapped).toBe(false);
    expect(snapshot).toMatchObject({ job, state: 'candidate-ready', candidate, fakeCalls: 3 });
    expect(await host.status()).toEqual(snapshot);
    const saved = await readFile(filename, 'utf8');
    expect(saved).not.toContain(permit.id);
    const reopened = openLeadNativeProof(gate('fleet-lead-reopen'), () => 1000)!;
    const restored = await reopened.status();
    expect(restored).toMatchObject({ job, state: 'candidate-ready', fakeCalls: 0 });
    expect(restored).not.toHaveProperty('candidatePermit');
    expect(restored).not.toHaveProperty('candidate');
    await expect(reopened.approveCandidate(permit.id, () => true)).rejects.toThrow();
    expect(await readFile(filename, 'utf8')).toBe(saved);
    expect(branches()).toBe(candidate.ref);
  } finally {
    resume();
    vi.mocked(lstat).mockImplementation(originalLstat);
  }
});

const resolvedRefs = () => git('for-each-ref', '--format=%(refname)', 'refs/orbit/resolutions/');
const guideConflictPath = 'guide/lead-result.txt';

async function openedConflict(elapsed = () => 0, now = () => 1000) {
  const { host, permit, job } = await checkedCandidate(now, elapsed);
  git('switch', '--quiet', '-c', 'owner-target');
  await writeFile(join(project, guideConflictPath), 'Current guide note.\n');
  git('add', '--', guideConflictPath);
  git('commit', '--quiet', '--no-gpg-sign', '--only', '-m', 'Owner added guide note', '--', guideConflictPath);
  const candidate = await host.approveCandidate(permit.id, () => true);
  await writeFile(join(project, 'not-staged.txt'), 'owner draft');
  await writeFile(join(project, 'staged.txt'), 'owner stage');
  git('add', 'staged.txt');
  return { host, permit, job, candidate, target: git('rev-parse', 'HEAD') };
}

it('recognizes an actual immutable add/add and builds only the separately reviewed resolution preview', async () => {
  const { host, permit, job, candidate, target } = await openedConflict();
  // Independent oracle only in the synthetic test repo. The proof runtime does not invoke a merge.
  let conflict: unknown;
  try { git('merge-tree', '--write-tree', candidate.commit, target); }
  catch (error) { conflict = error; }
  expect(conflict).toMatchObject({ status: 1, stdout: expect.stringContaining('CONFLICT (add/add)') });
  const snapshot = () => Promise.all(['HEAD', 'index', 'refs/heads/main', 'refs/heads/owner-target',
    'logs/HEAD', 'logs/refs/heads/main', 'logs/refs/heads/owner-target'].map(path => readFile(join(project, '.git', path))));
  const original = await snapshot();
  await expect(host.checkConflict(() => false)).rejects.toThrow();
  const review = await host.checkConflict(() => true);
  expect(review).toMatchObject({ candidate, targetCommit: target,
    conflict: { path: guideConflictPath, base: null, candidate: 'Reviewed guide result.\n', target: 'Current guide note.\n' },
    files: [{ path: guideConflictPath, text: 'Current guide note.\nReviewed guide result.\n' },
      { path: 'examples/lead-result.txt', text: 'Reviewed examples result.\n' }] });
  await expect(host.checkConflict(() => true)).rejects.toThrow();
  await expect(host.approveResolution(permit.id, () => true)).rejects.toThrow();
  await expect(host.approveResolution(review.id, () => false)).rejects.toThrow();
  expect(resolvedRefs()).toBe('');
  // Preview clones are not trusted by the approval or writer.
  (review.files[0] as { text: string }).text = 'fabricated';
  const pending = host.approveResolution(review.id, () => true);
  await expect(host.approveResolution(review.id, () => true)).rejects.toThrow();
  const result = await pending;
  expect(result).toMatchObject({ ref: 'refs/orbit/resolutions/' + job, reviewedCommit: permit.base, targetCommit: target });
  expect(git('rev-parse', result.ref + '^')).toBe(target);
  expect(git('rev-parse', candidate.ref)).toBe(candidate.commit);
  expect(git('diff', '--name-only', target, result.ref).split(/\r?\n/)).toEqual(['examples/lead-result.txt', guideConflictPath]);
  expect(git('show', result.ref + ':' + guideConflictPath)).toBe('Current guide note.\nReviewed guide result.');
  expect(git('show', result.ref + ':examples/lead-result.txt')).toBe('Reviewed examples result.');
  expect(await snapshot()).toEqual(original);
  expect(await readFile(join(project, 'not-staged.txt'), 'utf8')).toBe('owner draft');
  expect(await readFile(join(project, 'staged.txt'), 'utf8')).toBe('owner stage');
  const persisted = await readFile(join(profile, 'fleet-lead-native-proof.json'), 'utf8');
  expect(persisted).not.toMatch(/Current guide note|Reviewed guide result/);
  expect(persisted).not.toContain(review.id);
  const reopened = openLeadNativeProof(gate('fleet-lead-reopen'))!;
  expect(await reopened.status()).toMatchObject({ state: 'resolution-ready', fakeCalls: 0 });
  expect(await reopened.status()).not.toHaveProperty('resolution');
  await expect(reopened.approveResolution(review.id, () => true)).rejects.toThrow();
});

it.each(['target', 'candidate'] as const)('refuses a changed %s while a conflict review is open', async which => {
  const { host, candidate } = await openedConflict();
  const review = await host.checkConflict(() => true);
  if (which === 'target') git('commit', '--quiet', '--allow-empty', '--only', '-m', 'Owner moved again');
  else git('update-ref', candidate.ref, candidate.reviewedCommit);
  const before = git('for-each-ref', '--format=%(refname) %(objectname)');
  await expect(host.approveResolution(review.id, () => true)).rejects.toThrow();
  await expect(host.approveResolution(review.id, () => true)).rejects.toThrow();
  expect(git('for-each-ref', '--format=%(refname) %(objectname)')).toBe(before);
  expect(resolvedRefs()).toBe('');
});

it('keeps the reviewed immutable parent when the checkout moves during the final object inspection', async () => {
  const { host, candidate, target } = await openedConflict();
  const review = await host.checkConflict(() => true);
  const conflict = await import('../src/main/fleet/lead-native-conflict');
  const inspect = conflict.inspectConflict;
  let inspections = 0, moved = false, afterSwitch: Buffer[] | undefined;
  const snapshot = () => Promise.all(['HEAD', 'index', 'refs/heads/main', 'refs/heads/owner-target', 'refs/heads/owner-next',
    'logs/HEAD', 'logs/refs/heads/main', 'logs/refs/heads/owner-target', 'logs/refs/heads/owner-next'].map(path =>
    readFile(join(project, '.git', path))));
  const fixture = vi.spyOn(conflict, 'inspectConflict').mockImplementation(async (execute, ...args) => {
    if (++inspections !== 2) return inspect(execute, ...args);
    return inspect(async commands => {
      const output = await execute(commands);
      if (!moved && commands[0] === 'rev-list') {
        git('switch', '--quiet', '-c', 'owner-next');
        git('commit', '--quiet', '--allow-empty', '--only', '-m', 'Owner moved during final object inspection');
        afterSwitch = await snapshot();
        moved = true;
      }
      return output;
    }, ...args);
  });
  try {
    const result = await host.approveResolution(review.id, () => true);
    expect(moved).toBe(true);
    expect(result.targetCommit).toBe(target);
    expect(result.candidateCommit).toBe(candidate.commit);
    expect(git('rev-parse', result.ref + '^')).toBe(target);
    expect(git('rev-parse', 'HEAD')).not.toBe(target);
    expect(await snapshot()).toEqual(afterSwitch);
    expect(await readFile(join(project, 'not-staged.txt'), 'utf8')).toBe('owner draft');
    expect(await readFile(join(project, 'staged.txt'), 'utf8')).toBe('owner stage');
    await expect(host.approveResolution(review.id, () => true)).rejects.toThrow();
  } finally { fixture.mockRestore(); }
});

it.each(['elapsed', 'focus'] as const)('blocks late %s loss after preparing the resolution objects', async condition => {
  let elapsed = 0, focused = true;
  const { host } = await openedConflict(() => elapsed);
  const review = await host.checkConflict(() => true);
  const conflict = await import('../src/main/fleet/lead-native-conflict');
  const prepare = conflict.prepareResolution;
  const fixture = vi.spyOn(conflict, 'prepareResolution').mockImplementationOnce(async (...args) => {
    const result = await prepare(...args);
    if (condition === 'elapsed') elapsed = review.until - 1000;
    else focused = false;
    return result;
  });
  try {
    await expect(host.approveResolution(review.id, () => focused)).rejects.toThrow();
    expect(fixture).toHaveBeenCalledOnce();
    expect(resolvedRefs()).toBe('');
    expect(await host.status()).toMatchObject({ state: 'interrupted' });
    focused = true;
    await expect(host.approveResolution(review.id, () => focused)).rejects.toThrow();
  } finally { fixture.mockRestore(); }
});

it('never replaces a resolution ref and never replays after an unknown publication outcome', async () => {
  const { host, job, target } = await openedConflict();
  const review = await host.checkConflict(() => true);
  const original = vi.mocked(rename).getMockImplementation()!;
  vi.mocked(rename).mockImplementationOnce(original).mockImplementationOnce(async () => { throw new Error('fixture lost resolution acknowledgement'); });
  await expect(host.approveResolution(review.id, () => true)).rejects.toThrow();
  const ref = 'refs/orbit/resolutions/' + job;
  expect(resolvedRefs()).toBe(ref);
  const commit = git('rev-parse', ref);
  expect(git('rev-parse', ref + '^')).toBe(target);
  const recovered = openLeadNativeProof(gate('fleet-lead-reopen'))!;
  expect(await recovered.status()).toMatchObject({ state: 'interrupted', fakeCalls: 0 });
  await expect(recovered.approveResolution(review.id, () => true)).rejects.toThrow();
  expect(git('rev-parse', ref)).toBe(commit);
});

it('does not replace an existing isolated resolution ref', async () => {
  const { host, job, target } = await openedConflict();
  const review = await host.checkConflict(() => true);
  const ref = 'refs/orbit/resolutions/' + job;
  git('update-ref', ref, target);
  await expect(host.approveResolution(review.id, () => true)).rejects.toThrow();
  expect(git('rev-parse', ref)).toBe(target);
  await expect(host.approveResolution(review.id, () => true)).rejects.toThrow();
});


const finalCheckpoint = () => join(profile, 'fleet-lead-native-proof.json');
async function finalReviewBytes() {
  const read = (...args: string[]) => execFileSync('git', ['--no-optional-locks', '-C', project, ...args], { encoding: 'utf8' });
  return {
    refs: read('for-each-ref', '--format=%(refname)%00%(objectname)%00%(symref)'),
    status: read('status', '--porcelain=v1'),
    objects: read('count-objects', '-v'),
    checkpoint: await readFile(finalCheckpoint()),
    checkout: await Promise.all(['.git/HEAD', '.git/index', '.git/logs/HEAD', '.git/logs/refs/heads/main',
      '.git/logs/refs/heads/owner-target', 'not-staged.txt', 'staged.txt'].map(path => readFile(join(project, path)))),
  };
}

async function reviewedResolution(now = () => 1000, elapsed = () => 0) {
  const opened = await openedConflict(elapsed, now);
  const proposal = await opened.host.checkConflict(() => true);
  const resolution = await opened.host.approveResolution(proposal.id, () => true);
  return { ...opened, proposal, resolution };
}

it('records only an exact final review in memory and never accepts other or restarted receipts', async () => {
  const { host, candidate, permit, proposal, resolution, target } = await reviewedResolution();
  const owner = { active: () => true };
  const before = await finalReviewBytes();
  await expect(host.checkFinalReview({ active: () => false })).rejects.toThrow();
  const review = await host.checkFinalReview(owner);
  expect(review).toMatchObject({ id: expect.any(String), until: 121_000, targetRef: 'refs/heads/owner-target',
    candidate, resolution, tree: git('rev-parse', resolution.commit + '^{tree}'),
    files: [
      { path: guideConflictPath, mode: '100644', blob: git('rev-parse', resolution.commit + ':' + guideConflictPath),
        text: 'Current guide note.\nReviewed guide result.\n' },
      { path: 'examples/lead-result.txt', mode: '100644', blob: git('rev-parse', resolution.commit + ':examples/lead-result.txt'),
        text: 'Reviewed examples result.\n' },
    ] });
  await expect(host.checkFinalReview(owner)).rejects.toThrow();
  for (const id of [permit.id, proposal.id, candidate.ref, resolution.ref, { id: review.id, target }]) {
    await expect(host.confirmFinalReview(id, owner)).rejects.toThrow();
  }
  await expect(host.confirmFinalReview(review.id, { active: () => true })).rejects.toThrow();
  const reopened = openLeadNativeProof(gate('fleet-lead-candidate'), () => 1000, () => 0)!;
  await expect(reopened.checkFinalReview(owner)).rejects.toThrow();
  await expect(reopened.confirmFinalReview(review.id, owner)).rejects.toThrow();
  expect(await reopened.status()).toMatchObject({ state: 'resolution-ready', fakeCalls: 0 });
  expect(await reopened.status()).not.toHaveProperty('resolution');

  (review.files[0] as { text: string }).text = 'not the approved preview';
  const pending = host.confirmFinalReview(review.id, owner);
  await expect(host.confirmFinalReview(review.id, owner)).rejects.toThrow();
  expect(await pending).toEqual({ state: 'reviewed-snapshot', targetRef: 'refs/heads/owner-target',
    targetCommit: target, previewCommit: resolution.commit });
  await expect(host.checkFinalReview(owner)).rejects.toThrow();
  const after = openLeadNativeProof(gate('fleet-lead-candidate'), () => 1000, () => 0)!;
  await expect(after.checkFinalReview(owner)).rejects.toThrow();
  await expect(after.confirmFinalReview(review.id, owner)).rejects.toThrow();
  expect(await after.status()).toMatchObject({ state: 'resolution-ready', fakeCalls: 0 });
  expect(await host.status()).toMatchObject({ state: 'resolution-ready', fakeCalls: 3 });
  expect(await finalReviewBytes()).toEqual(before);
});

it.each(['same-commit-branch', 'advanced-target', 'detached', 'candidate-ref', 'resolution-ref', 'checkpoint'] as const)(
  'refuses a stale final review after %s changed', async which => {
    const { host, candidate, resolution, target } = await reviewedResolution();
    const owner = { active: () => true };
    const review = await host.checkFinalReview(owner);
    if (which === 'same-commit-branch') {
      git('switch', '--quiet', '-c', 'owner-same-commit');
      expect(git('rev-parse', 'HEAD')).toBe(target);
    } else if (which === 'advanced-target') {
      git('commit', '--quiet', '--allow-empty', '--only', '-m', 'Owner moved before recording review');
    } else if (which === 'detached') {
      git('switch', '--quiet', '--detach', target);
    } else if (which === 'candidate-ref') {
      git('update-ref', candidate.ref, candidate.reviewedCommit);
    } else if (which === 'resolution-ref') {
      git('update-ref', resolution.ref, target);
    } else {
      const saved = JSON.parse(await readFile(finalCheckpoint(), 'utf8'));
      await writeFile(finalCheckpoint(), JSON.stringify({ ...saved, revision: saved.revision + 1 }));
    }
    const before = await finalReviewBytes();
    await expect(host.confirmFinalReview(review.id, owner)).rejects.toThrow();
    await expect(host.confirmFinalReview(review.id, owner)).rejects.toThrow();
    expect(await finalReviewBytes()).toEqual(before);
  });

it('rejects the final review after the job elapsed deadline even if the wall clock never advanced', async () => {
  let elapsed = 0;
  const { host } = await reviewedResolution(() => 1000, () => elapsed);
  const before = await finalReviewBytes();
  elapsed = policy.totalMinutes * 60_000;
  await expect(host.checkFinalReview({ active: () => true })).rejects.toThrow();
  expect(await finalReviewBytes()).toEqual(before);
});

it.each(['focus', 'wall', 'wall-regressed', 'elapsed', 'elapsed-regressed', 'invalid-elapsed', 'same-commit-branch'] as const)(
  'fails closed when %s changes during the final observation', async which => {
    let wall = 1000, elapsed = 10, focused = true, observed = false;
    const { host, target } = await reviewedResolution(() => wall, () => elapsed);
    const owner = { active: () => focused };
    const review = await host.checkFinalReview(owner);
    let before = await finalReviewBytes();
    const conflict = await import('../src/main/fleet/lead-native-conflict');
    const checkRefs = conflict.assertFinalReviewRefs;
    const fixture = vi.spyOn(conflict, 'assertFinalReviewRefs').mockImplementationOnce(async (execute, snapshot) =>
      checkRefs(async args => {
        const result = await execute(args);
        if (!observed && args[0] === 'for-each-ref') {
          observed = true;
          if (which === 'focus') focused = false;
          else if (which === 'wall') wall = review.until;
          else if (which === 'wall-regressed') wall--;
          else if (which === 'elapsed') elapsed = 10 + review.until - wall;
          else if (which === 'elapsed-regressed') elapsed--;
          else if (which === 'invalid-elapsed') elapsed = NaN;
          else {
            git('switch', '--quiet', '-c', 'owner-moved-during-check');
            expect(git('rev-parse', 'HEAD')).toBe(target);
            before = await finalReviewBytes();
          }
        }
        return result;
      }, snapshot));
    try {
      await expect(host.confirmFinalReview(review.id, owner)).rejects.toThrow();
      expect(observed).toBe(true);
      expect(fixture).toHaveBeenCalledOnce();
      wall = 1000; elapsed = 10; focused = true;
      await expect(host.confirmFinalReview(review.id, owner)).rejects.toThrow();
      expect(await finalReviewBytes()).toEqual(before);
    } finally { fixture.mockRestore(); }
  });
