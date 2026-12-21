import { createHash, randomUUID } from 'node:crypto';
import { constants, lstatSync, realpathSync } from 'node:fs';
import { lstat, mkdtemp, open, rename, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { advanceLeadCoordinator, createLeadCoordinator, proposeLeadAttempt, recordLeadReceipt, type LeadCoordinator } from './lead-coordinator';
import { createLeadRun, reduceLeadRun } from './lead-reducer';
import type { CombineTask } from './goal-merge';
import { GoalReview, projectGit, type CheckedGoal } from './goal-review';

import { Workspace } from '../workspace';
import {
  assertFinalReviewRefs, captureConflict, fixtureExamples, fixtureGuide, inspectConflict, inspectFinalReview, prepareResolution,
  type Candidate, type FinalReviewSnapshot, type Resolution, type ResolutionPreview,
} from './lead-native-conflict';

const proofStages = ['fleet-lead-pass', 'fleet-lead-held', 'fleet-lead-crash', 'fleet-lead-reopen', 'fleet-lead-candidate'] as const;
type Mode = typeof proofStages[number];
export const nativeLeadStage = (value: string): value is Mode => (proofStages as readonly string[]).includes(value);
type Gate = Readonly<{ packaged: boolean; stage: string; entry?: string; root: string; profile: string }>;
type Intent = Extract<ReturnType<typeof proposeLeadAttempt>, { status: 'reserved' }>['intent'];
type Event = Readonly<{
  kind: 'approved' | 'intent' | 'fake-start' | 'fake-failed' | 'fake-reviewed' | 'fake-rejected' |
    'retry' | 'held' | 'pc-review' | 'candidate-intent' | 'candidate-ready' | 'conflict-found' | 'resolution-intent' | 'resolution-ready';
  task?: number; attempt?: number; reason?: string;
}>;
type Phase = 'running' | 'held' | 'pc-review' | 'error' | 'candidate-preparing' | 'candidate-ready' | 'conflict-review' | 'resolution-preparing' | 'resolution-ready';
type Checkpoint = Readonly<{
  version: 1; job: string; revision: number; binding: string; deadline: number;
  jobMicros: number; taskMicros: readonly number[];
  bookings: readonly { intent: Intent; reservedMicros: number; state: 'reserved' | 'uncertain' | 'settled' }[];
  phase: Phase; events: readonly Event[]; candidateBinding?: string; resolutionBinding?: string;
}>;
const maxSize = 16 * 1024;
const same = (a: string, b: string) => relative(a, b) === '';
const refused = () => new Error('lead native proof unavailable');
const fixedScopes = ['guide', 'examples'] as const;
const fixedText = [fixtureGuide, fixtureExamples] as const;
const candidateFile = 'lead-result.txt';
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
type Reviewed = Readonly<{ intent: Readonly<Intent>; path: string; text: string }>;
type CandidatePermit = Readonly<{ id: string; binding: string; until: number; reviewed: readonly Reviewed[] }>;
type ResolutionPermit = Readonly<{ id: string; binding: string; observed: number; until: number;
  elapsedDeadline: number; proposal: Resolution }>;
// Trusted test-side session identity, never a renderer-supplied value or a key written to disk.
type FinalReviewSession = Readonly<{ active: () => boolean }>;
type FinalReviewWindow = {
  until: number; elapsedUntil: number; latestWall: number; latestElapsed: number;
};
type FinalReviewPermit = Readonly<{
  id: string; owner: FinalReviewSession; window: Readonly<FinalReviewWindow>; observation: string;
}>;
type FinalReviewInput = { run: LeadCoordinator; checked: CheckedLeadProof; candidate: Candidate; resolved: ResolutionPreview };
type FinalReviewRecord = Readonly<{
  state: 'reviewed-snapshot'; targetRef: string; targetCommit: string; previewCommit: string;
}>;
type ProofPolicy = Readonly<{ jobMicros: number; taskMicros: readonly number[]; totalMinutes: number }>;
type CheckedLeadProof = CheckedGoal & { policy: ProofPolicy };
function proofPolicy(input: unknown, terms: unknown): ProofPolicy {
  const plan = input as { tasks?: unknown } | undefined;
  const policy = terms as ProofPolicy | undefined;
  const unsafe = () => new Error('lead proof terms unavailable');
  if (!policy || typeof policy !== 'object' || !Array.isArray(plan?.tasks) ||
      Object.keys(policy).length !== 3 || !['jobMicros', 'taskMicros', 'totalMinutes'].every(key => Object.hasOwn(policy, key))) throw unsafe();
  const micros = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= 100_000_000;
  if (!micros(policy.jobMicros) || !Array.isArray(policy.taskMicros) || policy.taskMicros.length !== plan.tasks.length ||
      !Array.from(policy.taskMicros).every(micros) || !Number.isInteger(policy.totalMinutes) ||
      policy.totalMinutes < 6 || policy.totalMinutes > 240) throw unsafe();
  return Object.freeze({ jobMicros: policy.jobMicros, taskMicros: Object.freeze([...policy.taskMicros]), totalMinutes: policy.totalMinutes });
}

/** All three conditions are required even by the separately bundled native proof. */
export function leadNativeGate(gate: Gate): Mode | undefined {
  const cache = resolve(gate.root, '.cache');
  if (gate.packaged || !nativeLeadStage(gate.stage) || !gate.entry ||
      !same(resolve(gate.entry), resolve(gate.root, 'scripts', 'continuity-app.cjs')) ||
      !same(dirname(gate.profile), cache) || !/^continuity-test-[a-zA-Z0-9]+$/.test(basename(gate.profile))) return;
  try {
    const profile = lstatSync(gate.profile);
    if (!profile.isDirectory() || profile.isSymbolicLink() ||
        !same(realpathSync(gate.profile), join(realpathSync(gate.root), '.cache', basename(gate.profile)))) return;
    return gate.stage;
  } catch { return; }
}

class CheckpointFile {
  readonly #path: string;
  #pending = Promise.resolve();
  constructor(profile: string) { this.#path = join(profile, 'fleet-lead-native-proof.json'); }

  // Status polling must not open the old file while the proof replaces it.
  // Keep validation and fsync/rename intact; a failed operation does not poison the queue.
  #serialize<T>(operation: () => Promise<T>) {
    const current = this.#pending.then(operation);
    this.#pending = current.then(() => undefined, () => undefined);
    return current;
  }

  read() { return this.#serialize(() => this.#read()); }

  async #read(): Promise<Checkpoint | undefined> {
    const file = await lstat(this.#path).catch(() => undefined);
    if (!file) return;
    if (!file.isFile() || file.nlink !== 1 || file.size > maxSize) throw refused();
    const handle = await open(this.#path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    let parsed: Checkpoint;
    try {
      const bound = await handle.stat();
      if (!bound.isFile() || bound.nlink !== 1 || bound.dev !== file.dev || bound.ino !== file.ino || bound.size !== file.size) throw refused();
      const buffer = Buffer.alloc(maxSize + 1);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      if (bytesRead !== bound.size) throw refused();
      parsed = JSON.parse(buffer.subarray(0, bytesRead).toString('utf8')) as Checkpoint;
    } finally { await handle.close(); }
    if (parsed?.version !== 1 || !/^[a-f0-9-]{36}$/.test(parsed.job) ||
        !['running', 'held', 'pc-review', 'error', 'candidate-preparing', 'candidate-ready', 'conflict-review',
          'resolution-preparing', 'resolution-ready'].includes(parsed.phase) ||
        !Array.isArray(parsed.events) || parsed.events.length > 32 ||
        !Array.isArray(parsed.bookings) || parsed.bookings.length > 4) throw refused();
    return parsed;
  }
  write(record: Checkpoint) { return this.#serialize(() => this.#write(record)); }

  async #write(record: Checkpoint) {
    const data = JSON.stringify(record);
    if (Buffer.byteLength(data) > maxSize) throw refused();
    const staged = this.#path + '.' + randomUUID() + '.tmp';
    const handle = await open(staged, 'wx', 0o600);
    try {
      try { await handle.writeFile(data); await handle.sync(); }
      finally { await handle.close(); }
      await rename(staged, this.#path);
    } finally { await unlink(staged).catch(() => undefined); }
  }
}

type FakeResult = Readonly<{ actualMicros: number; ok: boolean; output?: Readonly<{ attemptId: string; text: string }> }>;

/** In-process fixture only: no transport, tool definitions, workspace, model output, subprocess or file effects. */
class FakeWorkers {
  calls = 0;
  #initial = 0;
  #release?: () => void;
  readonly #firstWave = new Promise<void>(resolve => { this.#release = resolve; });
  constructor(private readonly mode: Mode) {}
  quote(task: number) { return task === 1 ? 3 : 4; }
  begin(intent: Intent): { settled: Promise<FakeResult> } {
    if (this.mode === 'fleet-lead-reopen' || this.calls >= 3) throw refused();
    this.calls++;
    if (this.mode === 'fleet-lead-crash') return { settled: new Promise(() => undefined) };
    if (intent.attempt === 1 && ++this.#initial === 2) this.#release?.();
    return { settled: this.#firstWave.then(() => {
      if (this.mode === 'fleet-lead-candidate') {
        const text = intent.task === 1 && intent.attempt === 1 ? 'Rejected fixture output.\n' : fixedText[intent.task - 1];
        return { actualMicros: 1, ok: true, output: { attemptId: intent.attemptId, text } };
      }
      return { actualMicros: 1, ok: intent.task !== 1 || intent.attempt === 2 };
    }) };
  }
}

export class LeadNativeProof {
  readonly model = 'orbit-lead-proof-local';
  #run?: LeadCoordinator;
  #phase: Phase = 'running';
  #binding = '';
  #events: Event[] = [];
  readonly #file: CheckpointFile;
  readonly #adapter: FakeWorkers;
  #checkRevision = 0;
  #candidatePlan?: CheckedLeadProof;
  #candidatePermit?: CandidatePermit;
  #candidateBinding?: string;
  #candidate?: Candidate;
  #candidateObserved = 0;
  #buildingCandidate = false;
  #checkingConflict = false;
  #resolving = false;
  #resolutionPermit?: ResolutionPermit;
  #resolutionBinding?: string;
  #resolved?: ResolutionPreview;
  #finalReviewJobElapsedUntil = NaN;
  #resolvedReviewFloor?: Readonly<{ wall: number; elapsed: number }>;
  #checkingFinalReview = false;
  #confirmingFinalReview = false;
  #finalReviewPermit?: FinalReviewPermit;
  #recordedFinalReview?: FinalReviewRecord;
  readonly #reviewed = new Map<number, Reviewed>();
  #receipt?: { id: string; review: GoalReview; claim: () => boolean; policy: ProofPolicy };
  constructor(private readonly mode: Mode, private readonly profile: string, private readonly now: () => number, private readonly elapsed: () => number) {
    this.#file = new CheckpointFile(profile);
    this.#adapter = new FakeWorkers(mode);
  }

  accepts(plan: unknown): boolean {
    const folder = (plan as { folder?: unknown } | undefined)?.folder;
    return typeof folder === 'string' && same(folder, join(this.profile, 'fleet-lead-proof-project'));
  }

  async check(owner: GoalReview, capacity: () => number, models: () => Promise<string[]>,
    plan: unknown, model: unknown, terms: unknown) {
    if (!this.accepts(plan) || model !== this.model || owner.selected === undefined || this.mode === 'fleet-lead-reopen') throw refused();
    if (this.mode === 'fleet-lead-candidate') {
      const folder = this.#candidateFolder();
      if (!same(folder, owner.selected)) throw refused();
    }
    const policy = proofPolicy(plan, terms);
    const revision = ++this.#checkRevision;
    this.#receipt = undefined;
    // Switching to a separate proof review retires the ordinary preview; no Lead receipt enters the manual slot.
    owner.cancel();
    const claim = owner.prepareDraftReopen();
    const review = new GoalReview(capacity, models, this.now);
    review.picked(owner.selected);
    const checked = await review.check(plan, model);
    if (revision !== this.#checkRevision) throw refused();
    this.#receipt = { id: checked.id, review, claim, policy };
    return { ...checked, policy };
  }

  async take(id: unknown): Promise<CheckedLeadProof> {
    const receipt = this.#receipt;
    if (!receipt || id !== receipt.id) throw refused();
    this.#receipt = undefined;
    const revision = ++this.#checkRevision;
    const checked = await receipt.review.take(id);
    if (revision !== this.#checkRevision || !receipt.claim()) throw refused();
    return { ...checked, policy: receipt.policy };
  }

  async start(checked: CheckedLeadProof) {
    if (this.mode === 'fleet-lead-reopen' || this.#run || checked.model !== this.model || !this.accepts(checked.plan) ||
        checked.plan.tasks.length !== 2 || checked.plan.parallel !== 2 || checked.plan.tasks.some(t => t.after.length)) throw refused();
    if (this.mode === 'fleet-lead-candidate') {
      if (checked.plan.tasks.some((task, index) => task.scope !== fixedScopes[index])) throw refused();
      if (!same(this.#candidateFolder(), checked.pin.folder)) throw refused();
      this.#candidatePlan = structuredClone(checked);
    }
    const now = this.now(), job = randomUUID();
    const run = createLeadRun({ job, plan: checked.plan, now, deadline: now + 60_000 * checked.policy.totalMinutes });
    if (!run) throw refused();
    if (this.mode === 'fleet-lead-candidate') {
      const elapsed = this.elapsed();
      if (Number.isFinite(elapsed) && elapsed >= 0) this.#finalReviewJobElapsedUntil = elapsed + (run.deadline - now);
    }
    const approved = reduceLeadRun(run, { type: 'approve-plan', job, revision: run.revision, now });
    this.#run = createLeadCoordinator(approved, checked.policy.jobMicros,
      checked.policy.taskMicros.map((capMicros, i) => ({ id: 'task-' + (i + 1), capMicros })));
    if (!this.#run) throw refused();
    // This digest is only an exact audit binding, not a durable approval or access credential.
    this.#binding = digest(checked);
    this.#events.push({ kind: 'approved' });
    await this.#write();
    void this.#drive().catch(async (error: unknown) => {
      if (error instanceof Error && 'code' in error && typeof error.code === 'string' && /^E[A-Z0-9]{2,20}$/.test(error.code)) {
        process.stderr.write('Lead proof checkpoint error: ' + error.code + '\n');
      }
      this.#phase = 'error';
      await this.#write().catch(() => undefined);
    });
    return job;
  }

  async #launch(task: number, attempt: number) {
    const state = this.#run!;
    const p = proposeLeadAttempt(state, {
      job: state.run.job, revision: state.run.revision, task, attempt, attemptId: randomUUID(),
      now: this.now(), quoteMicros: this.#adapter.quote(task),
    });
    this.#run = p.state;
    if (p.status === 'held') {
      this.#phase = 'held';
      this.#events.push({ kind: 'held', task, attempt, reason: p.reason });
      await this.#write();
      return;
    }
    this.#events.push({ kind: 'intent', task, attempt });
    await this.#write();
    // Verify the checkpoint on disk, not just in memory, before the in-process worker's first action.
    const saved = await this.#file.read();
    if (saved?.binding !== this.#binding || saved.job !== p.intent.job || saved.revision !== p.intent.revision ||
        saved.deadline !== p.state.run.deadline || saved.jobMicros !== p.state.budget.jobCapMicros ||
        !Array.isArray(saved.taskMicros) || saved.taskMicros.length !== p.state.taskIds.length ||
        p.state.taskIds.some((id, i) => saved.taskMicros[i] !== p.state.budget.taskCapsMicros.get(id)) ||
        !saved.bookings.some(row => row.intent.attemptId === p.intent.attemptId &&
          row.intent.job === p.intent.job && row.intent.revision === p.intent.revision && row.intent.task === task &&
          row.intent.attempt === attempt && row.state === 'reserved' && row.reservedMicros === this.#adapter.quote(task))) throw refused();
    const now = this.now();
    if (!Number.isSafeInteger(now) || now < p.state.run.now || now >= p.state.run.deadline) {
      // The intent was already durable. Keep its booking held; a restart must not replay it.
      this.#phase = 'held';
      this.#events.push({ kind: 'held', task, attempt, reason: 'deadline-before-start' });
      await this.#write();
      return;
    }
    const { settled } = this.#adapter.begin(p.intent);
    this.#events.push({ kind: 'fake-start', task, attempt });
    await this.#write();
    return { intent: p.intent, settled };
  }

  async #finish(intent: Intent, result: FakeResult) {
    const now = this.now();
    this.#run = recordLeadReceipt(this.#run!, { ...intent, processedAt: now, ...result });
    if (this.#run.run.tasks[intent.task - 1]?.phase === 'succeeded') {
      let accepted = true;
      if (this.mode === 'fleet-lead-candidate') {
        const output = result.output;
        accepted = !!output && output.attemptId === intent.attemptId && output.text === fixedText[intent.task - 1];
        if (accepted && output) this.#reviewed.set(intent.task, Object.freeze({
          intent: Object.freeze({ ...intent }), path: fixedScopes[intent.task - 1] + '/' + candidateFile, text: output.text,
        }));
      }
      this.#run = advanceLeadCoordinator(this.#run, { ...intent, type: 'review', now, accepted });
      this.#events.push({ kind: accepted ? 'fake-reviewed' : 'fake-rejected', task: intent.task, attempt: intent.attempt });
    } else if (this.#run.run.tasks[intent.task - 1]?.phase === 'failed') {
      this.#events.push({ kind: 'fake-failed', task: intent.task, attempt: intent.attempt });
    } else {
      this.#phase = 'held';
      this.#events.push({ kind: 'held', task: intent.task, attempt: intent.attempt, reason: 'receipt-unconfirmed' });
    }
    await this.#write();
  }

  async #drive() {
    const a = await this.#launch(1, 1);
    if (!a) return;
    const b = await this.#launch(2, 1);
    // With no second admitted first-wave worker, the fake provider has no completion to replay.
    if (!b) return;
    const results = await Promise.all([a.settled, b.settled]);
    await this.#finish(a.intent, results[0]);
    await this.#finish(b.intent, results[1]);
    if (this.#phase !== 'running') return;
    const current = this.#run!;
    const retry = advanceLeadCoordinator(current, { type: 'retry', job: current.run.job, revision: current.run.revision,
      task: 1, attempt: 1, now: this.now() });
    if (retry === current || retry.run.tasks[0].phase !== 'pending') throw refused();
    this.#run = retry;
    this.#events.push({ kind: 'retry', task: 1, attempt: 2,
      reason: this.mode === 'fleet-lead-candidate' ? 'fixture-output-rejected' : 'fake-worker-failed' });
    await this.#write();
    const next = await this.#launch(1, 2);
    if (!next) return;
    await this.#finish(next.intent, await next.settled);
    if (this.#run.run.phase === 'awaiting-final-review') {
      if (this.mode === 'fleet-lead-candidate') {
        const reviewed = [this.#reviewed.get(1), this.#reviewed.get(2)];
        if (!reviewed[0] || !reviewed[1]) throw refused();
        this.#candidateObserved = this.now();
        const until = Math.min(this.#candidateObserved + 120_000, this.#run.run.deadline);
        this.#candidatePermit = Object.freeze({ id: randomUUID(), until,
          binding: this.#candidateDigest(reviewed, until), reviewed: Object.freeze([reviewed[0], reviewed[1]]) });
      }
      this.#phase = 'pc-review';
      this.#events.push({ kind: 'pc-review' });
      await this.#write();
    }
  }

  #candidateDigest(reviewed: readonly (Reviewed | undefined)[], until: number) {
    const run = this.#run!;
    return digest({ plan: this.#binding, job: run.run.job, revision: run.run.revision, until,
      deadline: run.run.deadline, reviewed });
  }

  #candidateFolder() {
    const folder = join(this.profile, 'fleet-lead-proof-project');
    const cacheProfile = lstatSync(this.profile);
    const metadata = join(folder, '.git');
    if (!cacheProfile.isDirectory() || cacheProfile.isSymbolicLink() || !same(realpathSync(this.profile), this.profile) ||
        ![folder, metadata, join(metadata, 'objects')].every(path =>
          lstatSync(path).isDirectory() && !lstatSync(path).isSymbolicLink() && same(realpathSync(path), path))) throw refused();
    for (const name of ['commondir', 'objects/info/alternates', 'objects/info/http-alternates']) {
      if (lstatSync(join(metadata, name), { throwIfNoEntry: false })) throw refused();
    }
    return folder;
  }

  async #pinCandidate(checked: CheckedLeadProof) {
    const folder = this.#candidateFolder();
    if (!same(folder, checked.pin.folder)) throw refused();
    await Workspace.open(folder, checked.pin.workspaceId);
    const git = projectGit(folder);
    const base = checked.pin.commit;
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(base) ||
        (await git(['rev-parse', '--verify', base + '^{commit}'])).trim() !== base) throw refused();
    return git;
  }

  /** The proof accepts no commands, renderer paths, reviewed bytes or manual receipts. */
  async approveCandidate(id: unknown, focused: () => boolean) {
    const permit = this.#candidatePermit;
    const checked = this.#candidatePlan;
    const run = this.#run;
    if (this.mode !== 'fleet-lead-candidate' || !permit || !checked || !run || id !== permit.id ||
        this.#phase !== 'pc-review' || !focused()) throw refused();
    const guard = () => {
      const now = this.now();
      if (!Number.isSafeInteger(now) || now < this.#candidateObserved || now >= permit.until || now >= run.run.deadline) {
        this.#candidatePermit = undefined;
        throw refused();
      }
      this.#candidateObserved = now;
      if (!focused() || run !== this.#run || this.#candidateDigest(permit.reviewed, permit.until) !== permit.binding ||
          permit.reviewed.some((value, index) => {
            const intent = value.intent;
            const bound = run.bindings.get(intent.attemptId);
            return run.run.tasks[index]?.phase !== 'reviewed' || run.run.tasks[index].number !== intent.attempt ||
              !bound || bound.job !== run.run.job || intent.job !== bound.job || bound.revision !== run.run.revision ||
              intent.revision !== bound.revision || intent.task !== bound.task || intent.attempt !== bound.attempt ||
              intent.task !== index + 1 || value.path !== fixedScopes[index] + '/' + candidateFile || value.text !== fixedText[index];
          })) throw refused();
    };
    guard();
    this.#candidatePermit = undefined; // one-use even if the pin, focus or deadline changes underneath it
    this.#buildingCandidate = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), Math.max(0, permit.until - this.#candidateObserved));
    timeout.unref();
    const admit = () => { controller.signal.throwIfAborted(); guard(); };
    try { return await this.#prepareCandidate(checked, run, permit, admit, controller.signal); }
    finally { clearTimeout(timeout); this.#buildingCandidate = false; }
  }

  async #prepareCandidate(checked: CheckedLeadProof, run: LeadCoordinator, permit: CandidatePermit, guard: () => void, signal: AbortSignal) {
    const git = await this.#pinCandidate(checked);
    guard();
    this.#candidateBinding = permit.binding;
    this.#phase = 'candidate-preparing';
    this.#events.push({ kind: 'candidate-intent' });
    await this.#write();
    const saved = await this.#file.read();
    if (saved?.phase !== 'candidate-preparing' || saved.binding !== this.#binding ||
        saved.candidateBinding !== permit.binding || saved.job !== run.run.job || saved.revision !== run.run.revision ||
        saved.deadline !== run.run.deadline || saved.events.at(-1)?.kind !== 'candidate-intent') throw refused();
    const [{ materializePinnedScope }, { prepareGoal, goalBranch }] = await Promise.all([import('./goal-copy'), import('./goal-merge')]);
    await this.#pinCandidate(checked);
    guard(); // no copy, write or branch is attempted after a delayed or stale permit
    const base = await mkdtemp(join(this.profile, 'fleet-lead-candidate-'));
    const tasks: CombineTask[] = [];
    for (const reviewed of permit.reviewed) {
      const number = reviewed.intent.task;
      const part = checked.plan.tasks[number - 1];
      await this.#pinCandidate(checked);
      guard();
      const { root, workspace } = await materializePinnedScope(checked, number, base, signal);
      const { location, stat } = await workspace.resolve(candidateFile, true);
      if (stat) throw refused();
      guard();
      await writeFile(location, reviewed.text, { flag: 'wx', mode: 0o600 });
      const changes = await projectGit(root, true)(['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames']);
      if (changes !== '?? ' + reviewed.path + '\0' || await workspace.text(candidateFile, 256) !== reviewed.text) throw refused();
      tasks.push({ number, name: part.name, scope: part.scope, after: part.after, root, done: true });
    }
    await this.#pinCandidate(checked);
    guard(); // the checked base, not the current HEAD, is the only permitted parent
    const result = await prepareGoal({ id: run.run.job, folder: checked.pin.folder, commit: checked.pin.commit, tasks });
    if (!result.commit || result.branch !== goalBranch(run.run.job) || result.parts.length !== permit.reviewed.length ||
        result.parts.some((part, index) => part.number !== index + 1 || part.state !== 'combined' ||
          part.paths?.length !== 1 || part.paths[0] !== permit.reviewed[index].path)) throw refused();
    // Check each immutable intermediate commit, not only the reported list of paths.
    // Each commit must have one parent, add its single reviewed regular file and nothing else.
    let child = result.commit;
    for (const reviewed of [...permit.reviewed].reverse()) {
      const parents = (await git(['rev-list', '--parents', '-1', child])).trim().split(' ');
      if (parents.length !== 2 || parents[0] !== child) throw refused();
      const raw = await git(['diff-tree', '--no-renames', '--no-commit-id', '-r', '--raw', '--no-abbrev', '-z', parents[1], child]);
      const [entry, path, tail, ...extra] = raw.split('\0');
      if (!/^:000000 100644 0+ [a-f0-9]+ A$/.test(entry) || path !== reviewed.path || tail !== '' || extra.length ||
          await git(['show', child + ':' + reviewed.path]) !== reviewed.text) throw refused();
      child = parents[1];
    }
    if (child !== checked.pin.commit) throw refused();
    const ref = 'refs/orbit/candidates/' + run.run.job;
    await this.#pinCandidate(checked);
    guard(); // last admission check immediately before the only reachable ref write
    await git(['update-ref', '--no-deref', ref, result.commit, '']);
    this.#candidate = Object.freeze({ ref, commit: result.commit, reviewedCommit: checked.pin.commit });
    this.#phase = 'candidate-ready';
    this.#events.push({ kind: 'candidate-ready' });
    await this.#write();
    return this.#candidate; // candidate only; no owner-branch merge capability
  }

  /** New review only for the exact synthetic target divergence. The renderer supplies no path or result bytes. */
  async checkConflict(focused: () => boolean) {
    const candidate = this.#candidate, checked = this.#candidatePlan, run = this.#run;
    if (this.mode !== 'fleet-lead-candidate' || !candidate || !checked || !run ||
        this.#phase !== 'candidate-ready' || !focused() || this.#checkingConflict) throw refused();
    this.#checkingConflict = true;
    try {
      const git = await this.#pinCandidate(checked);
      const proposal = await captureConflict(git, candidate);
      const observed = this.now(), until = Math.min(observed + 120_000, run.run.deadline);
      if (!focused() || !Number.isSafeInteger(observed) || observed < this.#candidateObserved || until <= observed) throw refused();
      const elapsedDeadline = this.elapsed() + until - observed;
      if (!Number.isFinite(elapsedDeadline)) throw refused();
      const binding = digest({ proposal, binding: this.#binding, job: run.run.job,
        revision: run.run.revision, observed, until, elapsedDeadline });
      this.#phase = 'conflict-review';
      this.#events.push({ kind: 'conflict-found', reason: 'synthetic-add-add' });
      await this.#write();
      if (!focused() || this.elapsed() >= elapsedDeadline || this.now() >= until || this.now() < observed) throw refused();
      const id = randomUUID();
      this.#resolutionPermit = Object.freeze({ id, binding, observed, until, elapsedDeadline, proposal });
      return { id, until, ...structuredClone(proposal) };
    } finally { this.#checkingConflict = false; }
  }

  async approveResolution(id: unknown, focused: () => boolean) {
    const permit = this.#resolutionPermit, checked = this.#candidatePlan, run = this.#run;
    if (this.mode !== 'fleet-lead-candidate' || !permit || !checked || !run || id !== permit.id ||
        this.#phase !== 'conflict-review' || !focused()) throw refused();
    this.#resolutionPermit = undefined; // consume once, even if the approved target is stale
    const { proposal, binding, observed, until, elapsedDeadline } = permit;
    let observedNow = observed;
    const admit = () => {
      const now = this.now();
      if (!Number.isSafeInteger(now) || now < observedNow || now >= until || now >= run.run.deadline ||
          this.elapsed() >= elapsedDeadline || !focused() || this.#run !== run ||
          digest({ proposal, binding: this.#binding, job: run.run.job, revision: run.run.revision,
            observed, until, elapsedDeadline }) !== binding) throw refused();
      observedNow = now;
    };
    const verify = async (sampleLive: boolean) => {
      const git = await this.#pinCandidate(checked);
      const actual = sampleLive ? await captureConflict(git, proposal.candidate) :
        await inspectConflict(git, proposal.candidate, proposal.targetCommit);
      if (digest(actual) !== digest(proposal)) throw refused();
      admit();
      return git;
    };
    this.#resolving = true;
    try {
      admit();
      await verify(true); // reject a change already present at initial admission
      this.#phase = 'resolution-preparing';
      this.#resolutionBinding = binding;
      this.#events.push({ kind: 'resolution-intent' });
      await this.#write();
      const saved = await this.#file.read();
      if (saved?.phase !== 'resolution-preparing' || saved.binding !== this.#binding || saved.resolutionBinding !== binding ||
          saved.job !== run.run.job || saved.revision !== run.run.revision || saved.deadline !== run.run.deadline ||
          saved.events.at(-1)?.kind !== 'resolution-intent') throw refused();
      await verify(false);
      const commit = await prepareResolution(checked.pin.folder, this.profile, proposal, admit);
      const git = await verify(false); // history only; do not retarget this permit to a newer HEAD
      const ref = 'refs/orbit/resolutions/' + run.run.job;
      admit(); // fixed create-only ref; no command targets HEAD or either owner's branch
      await git(['update-ref', '--no-deref', ref, commit, '']);
      this.#resolved = Object.freeze({ ref, commit, reviewedCommit: checked.pin.commit,
        candidateCommit: proposal.candidate.commit, targetCommit: proposal.targetCommit });
      this.#resolvedReviewFloor = { wall: this.now(), elapsed: this.elapsed() };
      this.#phase = 'resolution-ready';
      this.#events.push({ kind: 'resolution-ready' });
      await this.#write();
      return this.#resolved;
    } finally { this.#resolving = false; }
  }

  #finalReviewInput(): FinalReviewInput {
    const run = this.#run, checked = this.#candidatePlan, candidate = this.#candidate, resolved = this.#resolved;
    if (this.mode !== 'fleet-lead-candidate' || this.#phase !== 'resolution-ready' ||
        !run || !checked || !candidate || !resolved || !this.#candidateBinding || !this.#resolutionBinding ||
        candidate.reviewedCommit !== checked.pin.commit || this.#events.at(-1)?.kind !== 'resolution-ready' ||
        this.#resolving || this.#recordedFinalReview) throw refused();
    return { run, checked, candidate, resolved };
  }

  #finalReviewGuard(input: FinalReviewInput, owner: FinalReviewSession, window: FinalReviewWindow) {
    const { run, checked, candidate, resolved } = this.#finalReviewInput();
    const wall = this.now(), elapsed = this.elapsed();
    if (!owner.active() || run !== input.run || checked !== input.checked || candidate !== input.candidate || resolved !== input.resolved ||
        !Number.isSafeInteger(wall) || wall < window.latestWall || wall >= window.until || wall >= run.run.deadline ||
        !Number.isFinite(elapsed) || elapsed < window.latestElapsed || elapsed >= window.elapsedUntil) throw refused();
    window.latestWall = wall;
    window.latestElapsed = elapsed;
  }

  async #observeFinalReview(input: FinalReviewInput, guard: () => void) {
    guard();
    const git = await this.#pinCandidate(input.checked);
    guard();
    const checkedGit = async (args: string[]) => {
      guard();
      const result = await git(args);
      guard();
      return result;
    };
    const expected = digest(this.#checkpoint(input.run));
    const checkDisk = async () => {
      guard();
      const saved = await this.#file.read();
      guard();
      if (!saved || digest(saved) !== expected) throw refused();
    };
    await checkDisk();
    const snapshot: FinalReviewSnapshot = await inspectFinalReview(checkedGit, input.candidate, input.resolved);
    await checkDisk();
    await assertFinalReviewRefs(checkedGit, snapshot);
    guard();
    return { snapshot, observation: digest({ checkpoint: expected, snapshot }) };
  }

  /** Sealed host test only. No IPC, changes to the repository, or authority to apply a preview. */
  async checkFinalReview(owner: FinalReviewSession) {
    const input = this.#finalReviewInput();
    if (this.#checkingFinalReview || this.#confirmingFinalReview || this.#finalReviewPermit || !owner.active()) throw refused();
    const wall = this.now(), elapsed = this.elapsed();
    const until = Math.min(wall + 120_000, input.run.run.deadline);
    const elapsedUntil = Math.min(this.#finalReviewJobElapsedUntil, elapsed + (until - wall));
    const floor = this.#resolvedReviewFloor;
    if (!floor || !Number.isSafeInteger(floor.wall) || !Number.isFinite(floor.elapsed) || floor.elapsed < 0 ||
        !Number.isSafeInteger(wall) || wall < Math.max(floor.wall, this.#candidateObserved) || !Number.isSafeInteger(until) || until <= wall ||
        !Number.isFinite(elapsed) || elapsed < floor.elapsed || !Number.isFinite(elapsedUntil) || elapsedUntil <= elapsed) throw refused();
    const window = { until, elapsedUntil, latestWall: wall, latestElapsed: elapsed };
    const guard = () => this.#finalReviewGuard(input, owner, window);
    this.#checkingFinalReview = true;
    try {
      const { snapshot, observation } = await this.#observeFinalReview(input, guard);
      guard();
      const id = randomUUID();
      this.#finalReviewPermit = Object.freeze({ id, owner, window: Object.freeze({ ...window }), observation });
      return { id, until, ...structuredClone(snapshot) };
    } finally { this.#checkingFinalReview = false; }
  }

  /** Consume the current session's receipt before awaits; even success just records a reviewed snapshot in memory. */
  async confirmFinalReview(id: unknown, owner: FinalReviewSession) {
    const permit = this.#finalReviewPermit;
    if (!permit || permit.id !== id || permit.owner !== owner || this.#confirmingFinalReview) throw refused();
    this.#finalReviewPermit = undefined;
    this.#confirmingFinalReview = true;
    try {
      const input = this.#finalReviewInput();
      const window = { ...permit.window };
      const guard = () => this.#finalReviewGuard(input, owner, window);
      const { snapshot, observation } = await this.#observeFinalReview(input, guard);
      guard();
      if (observation !== permit.observation) throw refused();
      // Re-sampling cannot lock or guarantee the current checkout. The receipt names only what was observed.
      const record: FinalReviewRecord = Object.freeze({ state: 'reviewed-snapshot', targetRef: snapshot.targetRef,
        targetCommit: snapshot.resolution.targetCommit, previewCommit: snapshot.resolution.commit });
      this.#recordedFinalReview = record;
      return record;
    } finally { this.#confirmingFinalReview = false; }
  }

  #checkpoint(run: LeadCoordinator): Checkpoint {
    const bookings = [...run.budget.attempts].map(([id, attempt]) => ({ intent: run.bindings.get(id)!,
      reservedMicros: attempt.reservedMicros, state: attempt.state }));
    return { version: 1, job: run.run.job, revision: run.run.revision, binding: this.#binding,
      deadline: run.run.deadline, jobMicros: run.budget.jobCapMicros,
      taskMicros: run.taskIds.map(id => run.budget.taskCapsMicros.get(id)!),
      phase: this.#phase, bookings, events: [...this.#events],
      ...(this.#candidateBinding ? { candidateBinding: this.#candidateBinding } : {}),
      ...(this.#resolutionBinding ? { resolutionBinding: this.#resolutionBinding } : {}) };
  }

  #write() { return this.#file.write(this.#checkpoint(this.#run!)); }

  async status() {
    const saved = await this.#file.read();
    if (!saved) return { state: 'empty' as const, fakeCalls: this.#adapter.calls };
    const permit = this.#candidatePermit;
    return { job: saved.job,
      state: (saved.phase === 'running' && !this.#run) || (saved.phase === 'candidate-preparing' && !this.#buildingCandidate) ||
        (saved.phase === 'resolution-preparing' && !this.#resolving)
        ? 'interrupted' as const : saved.phase,
      reservations: saved.bookings.filter(a => a.state !== 'settled').map(a => a.reservedMicros),
      events: saved.events, fakeCalls: this.#adapter.calls,
      ...(saved.phase === 'pc-review' && permit ? { candidatePermit: { id: permit.id, until: permit.until, base: this.#candidatePlan!.pin.commit,
        files: permit.reviewed.map(({ path, text }) => ({ path, text })) } } : {}),
      ...(saved.phase === 'candidate-ready' && this.#candidate ? { candidate: this.#candidate } : {}),
      ...(saved.phase === 'resolution-ready' && this.#resolved ? { resolution: this.#resolved } : {}) };
  }
}

export function openLeadNativeProof(gate: Gate, now = Date.now, elapsed = () => performance.now()) {
  const mode = leadNativeGate(gate);
  if (mode) return new LeadNativeProof(mode, gate.profile, now, elapsed);
}
