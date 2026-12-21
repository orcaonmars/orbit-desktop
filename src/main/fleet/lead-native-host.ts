import { createHash, randomUUID } from 'node:crypto';
import { constants, lstatSync, realpathSync } from 'node:fs';
import { lstat, open, rename, unlink } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { advanceLeadCoordinator, createLeadCoordinator, proposeLeadAttempt, recordLeadReceipt, type LeadCoordinator } from './lead-coordinator';
import { createLeadRun, reduceLeadRun } from './lead-reducer';
import { GoalReview, type CheckedGoal } from './goal-review';

export const nativeLeadStage = (value: string) =>
  value === 'fleet-lead-pass' || value === 'fleet-lead-held' || value === 'fleet-lead-crash' || value === 'fleet-lead-reopen';
type Mode = 'fleet-lead-pass' | 'fleet-lead-held' | 'fleet-lead-crash' | 'fleet-lead-reopen';
type Gate = Readonly<{ packaged: boolean; stage: string; entry?: string; root: string; profile: string }>;
type Intent = Extract<ReturnType<typeof proposeLeadAttempt>, { status: 'reserved' }>['intent'];
type Event = Readonly<{
  kind: 'approved' | 'intent' | 'fake-start' | 'fake-failed' | 'fake-reviewed' | 'retry' | 'held' | 'pc-review';
  task?: number; attempt?: number; reason?: string;
}>;
type Phase = 'running' | 'held' | 'pc-review' | 'error';
type Checkpoint = Readonly<{
  version: 1; job: string; revision: number; binding: string; deadline: number;
  jobMicros: number; taskMicros: readonly number[];
  bookings: readonly { intent: Intent; reservedMicros: number; state: 'reserved' | 'uncertain' | 'settled' }[];
  phase: Phase; events: readonly Event[];
}>;
const maxSize = 16 * 1024;
const same = (a: string, b: string) => relative(a, b) === '';
const refused = () => new Error('lead native proof unavailable');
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
    return gate.stage as Mode;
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
        !['running', 'held', 'pc-review', 'error'].includes(parsed.phase) ||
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

type FakeResult = Readonly<{ actualMicros: number; ok: boolean }>;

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
    return { settled: this.#firstWave.then(() => ({ actualMicros: 1, ok: intent.task !== 1 || intent.attempt === 2 })) };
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
  #receipt?: { id: string; review: GoalReview; claim: () => boolean; policy: ProofPolicy };
  constructor(private readonly mode: Mode, private readonly profile: string, private readonly now: () => number) {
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
    const now = this.now(), job = randomUUID();
    const run = createLeadRun({ job, plan: checked.plan, now, deadline: now + 60_000 * checked.policy.totalMinutes });
    if (!run) throw refused();
    const approved = reduceLeadRun(run, { type: 'approve-plan', job, revision: run.revision, now });
    this.#run = createLeadCoordinator(approved, checked.policy.jobMicros,
      checked.policy.taskMicros.map((capMicros, i) => ({ id: 'task-' + (i + 1), capMicros })));
    if (!this.#run) throw refused();
    // This digest is only an exact audit binding, not a durable approval or access credential.
    this.#binding = createHash('sha256').update(JSON.stringify(checked)).digest('hex');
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
      this.#run = advanceLeadCoordinator(this.#run, { ...intent, type: 'review', now, accepted: true });
      this.#events.push({ kind: 'fake-reviewed', task: intent.task, attempt: intent.attempt });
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
    this.#events.push({ kind: 'retry', task: 1, attempt: 2, reason: 'fake-worker-failed' });
    await this.#write();
    const next = await this.#launch(1, 2);
    if (!next) return;
    await this.#finish(next.intent, await next.settled);
    if (this.#run.run.phase === 'awaiting-final-review') {
      this.#phase = 'pc-review';
      this.#events.push({ kind: 'pc-review' });
      await this.#write();
    }
  }

  #write() {
    const run = this.#run!;
    const bookings = [...run.budget.attempts].map(([id, attempt]) => ({ intent: run.bindings.get(id)!,
      reservedMicros: attempt.reservedMicros, state: attempt.state }));
    return this.#file.write({ version: 1, job: run.run.job, revision: run.run.revision, binding: this.#binding,
      deadline: run.run.deadline, jobMicros: run.budget.jobCapMicros,
      taskMicros: run.taskIds.map(id => run.budget.taskCapsMicros.get(id)!),
      phase: this.#phase, bookings, events: [...this.#events] });
  }

  async status() {
    const saved = await this.#file.read();
    if (!saved) return { state: 'empty' as const, fakeCalls: this.#adapter.calls };
    return { job: saved.job, state: saved.phase === 'running' && !this.#run ? 'interrupted' as const : saved.phase,
      reservations: saved.bookings.filter(a => a.state !== 'settled').map(a => a.reservedMicros),
      events: saved.events, fakeCalls: this.#adapter.calls };
  }
}

export function openLeadNativeProof(gate: Gate, now = Date.now) {
  const mode = leadNativeGate(gate);
  if (mode) return new LeadNativeProof(mode, gate.profile, now);
}
