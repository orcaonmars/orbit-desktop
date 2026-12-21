import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GoalReview } from '../src/main/fleet/goal-review';
import { leadNativeGate, openLeadNativeProof } from '../src/main/fleet/lead-native-host';

const model = 'orbit-lead-proof-local';
const policy = { jobMicros: 9, taskMicros: [6, 5], totalMinutes: 12 };
const scopes = ['guide', 'examples'];
let root: string;
let profile: string;
let project: string;
let checkpoint: string;

const git = (...args: string[]) => execFileSync('git', ['-C', project, '-c', 'user.name=Orbit Fixture',
  '-c', 'user.email=fixture@orbit.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
const refs = () => git('for-each-ref', '--format=%(refname) %(objectname)', 'refs/orbit/candidates/');

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'orbit-candidate-restart-')));
  profile = join(root, '.cache', 'continuity-test-restart');
  project = join(profile, 'fleet-lead-proof-project');
  checkpoint = join(profile, 'fleet-lead-native-proof.json');
  for (const scope of scopes) {
    await mkdir(join(project, scope), { recursive: true });
    await writeFile(join(project, scope, 'notes.txt'), 'Synthetic restart fixture.\n');
  }
  git('init', '--quiet', '--initial-branch=main', '--template=');
  git('add', '.');
  git('commit', '--quiet', '--no-gpg-sign', '-m', 'Synthetic restart base');
});

afterEach(async () => { await rm(root, { recursive: true, force: true, maxRetries: 5 }); });

function openCandidateHost() {
  const gate = { packaged: false, stage: 'fleet-lead-candidate', root, profile,
    entry: join(root, 'scripts', 'continuity-app.cjs') };
  expect(leadNativeGate(gate)).toBe('fleet-lead-candidate');
  const host = openLeadNativeProof(gate, () => 1000);
  if (!host) throw new Error('Expected the candidate-capable proof host');
  return host;
}

async function prepareReview() {
  const host = openCandidateHost();
  const models = async () => [model];
  const owner = new GoalReview(() => 2, models);
  owner.picked(project);
  const plan = { goal: 'Synthetic candidate restart', folder: project, parallel: 2, turns: 1, minutes: 6,
    tasks: scopes.map(scope => ({ name: 'Read ' + scope, scope, after: [] })) };
  const manual = await owner.check(plan, model);
  const checked = await host.check(owner, () => 2, models, plan, model, policy);
  const job = await host.start(await host.take(checked.id));
  const permit = await vi.waitFor(async () => {
    const status = await host.status();
    expect(status).toMatchObject({ job, state: 'pc-review', fakeCalls: 3, reservations: [] });
    if (!('candidatePermit' in status) || !status.candidatePermit) throw new Error('Missing live candidate approval');
    return status.candidatePermit;
  }, { timeout: 10_000 });
  return { host, job, permit, manualId: manual.id, planId: checked.id };
}

async function rejectOldReceipts(host: ReturnType<typeof openCandidateHost>, run: Awaited<ReturnType<typeof prepareReview>>,
  saved: Buffer) {
  for (const id of [run.manualId, run.planId, run.permit.id]) {
    expect(saved.toString('utf8')).not.toContain(id);
    await expect(host.take(id)).rejects.toThrow('lead native proof unavailable');
    await expect(host.approveCandidate(id, () => true)).rejects.toThrow('lead native proof unavailable');
  }
}

it('reopens the PC review checkpoint without reviving its live candidate approval', async () => {
  const run = await prepareReview();
  const saved = await readFile(checkpoint);
  const active = await run.host.status();
  if (active.state !== 'pc-review') throw new Error('Expected the live PC review checkpoint');
  expect(active).toMatchObject({ candidatePermit: { id: run.permit.id } });
  expect(refs()).toBe('');

  const reopened = openCandidateHost();
  expect(reopened).not.toBe(run.host);
  const history = await reopened.status();
  expect(history).toMatchObject({ job: run.job, state: 'pc-review', fakeCalls: 0, reservations: [],
    events: active.events });
  expect(history).not.toHaveProperty('candidatePermit');
  expect(history).not.toHaveProperty('candidate');
  await rejectOldReceipts(reopened, run, saved);
  expect(await reopened.status()).toEqual(history);
  expect(await readFile(checkpoint)).toEqual(saved);
  expect(refs()).toBe('');
});

it('reopens a completed candidate as history only, without replacing the ref or restoring approval', async () => {
  const run = await prepareReview();
  const reviewedCommit = git('rev-parse', 'HEAD');
  const candidate = await run.host.approveCandidate(run.permit.id, () => true);
  const saved = await readFile(checkpoint);
  const active = await run.host.status();
  const ref = 'refs/orbit/candidates/' + run.job;
  expect(candidate).toEqual({ ref, commit: git('rev-parse', ref), reviewedCommit });
  if (active.state !== 'candidate-ready') throw new Error('Expected the live candidate result');
  expect(active).toMatchObject({ candidate, fakeCalls: 3 });
  expect(active.events.at(-1)).toEqual({ kind: 'candidate-ready' });
  expect(refs()).toBe(ref + ' ' + candidate.commit);

  const reopened = openCandidateHost();
  expect(reopened).not.toBe(run.host);
  const history = await reopened.status();
  expect(history).toMatchObject({ job: run.job, state: 'candidate-ready', fakeCalls: 0, reservations: [],
    events: active.events });
  expect(history).not.toHaveProperty('candidatePermit');
  expect(history).not.toHaveProperty('candidate');
  await rejectOldReceipts(reopened, run, saved);
  expect(await reopened.status()).toEqual(history);
  expect(await readFile(checkpoint)).toEqual(saved);
  expect(refs()).toBe(ref + ' ' + candidate.commit);
  expect(git('rev-parse', 'HEAD')).toBe(reviewedCommit);
});
