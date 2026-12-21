import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, open, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { plannerPrompt, readPlannerReply } from '../../src/main/fleet/goal-planner';
import { newLeadBudget, reserveLeadOverhead, settleLeadOverheadCost, type LeadBudget } from '../../src/main/fleet/lead-budget';

// Only the fixed in-process adapter knows this authoritative fixture quote. No provider, model lookup or fetch.
const folders = ['guide', 'examples'];
const request = JSON.stringify({ model: 'fixture-planner', messages: plannerPrompt('Update the sample guide', folders) });
const requestBinding = createHash('sha256').update(request).digest('hex');
const response = '{"tasks":[{"name":"Review guide","folder":"guide"},{"name":"Check examples","folder":"examples"}]}';

type Time = Readonly<{ wall: number; elapsed: number }>;
type PlanningGrant = Readonly<{
  job: string; epoch: string; jobCapMicros: number; planningCapMicros: number; requestBinding: string;
  issued: Time; until: Time;
}>;
type Reservation = Readonly<{
  job: string; epoch: string; attemptId: string; requestBinding: string; jobCapMicros: number; planningCapMicros: number;
  quotedMicros: number; state: 'reserved';
}>;
const held = (reason: 'approval' | 'job-cap' | 'planning-cap' | 'unsettled-cost' | 'storage') =>
  ({ state: 'held' as const, reason });

async function writeAndRead(path: string, bytes: string) {
  const handle = await open(path, 'wx', 0o600);
  try {
    await handle.writeFile(bytes, 'utf8');
    await handle.sync();
  } finally { await handle.close(); }
  if (await readFile(path, 'utf8') !== bytes) throw new Error('Fixture write mismatch');
}

async function optionalBytes(path: string) {
  try { return await readFile(path, 'utf8'); }
  catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return undefined;
    throw error;
  }
}

class FakePlanner {
  calls = 0;
  observedReservation?: string;

  constructor(private readonly reservationPath: string) {}

  quote(boundRequest: string) { return boundRequest === requestBinding ? 3 : undefined; }

  begin(body: string, reservation: Reservation) {
    this.calls++; // Count every entry, including an incorrectly admitted call.
    const observed = readFileSync(this.reservationPath, 'utf8');
    if (body !== request || reservation.requestBinding !== requestBinding ||
        reservation.quotedMicros !== this.quote(requestBinding) || observed !== JSON.stringify(reservation)) {
      throw new Error('Fixture planner intent mismatch');
    }
    this.observedReservation = observed;
    return { job: reservation.job, epoch: reservation.epoch, attemptId: reservation.attemptId,
      requestBinding, actualMicros: 2, text: response };
  }
}

/** Sealed test integration only; no production entry point, provider, workspace, or worker approval. */
export class PrePlanBudgetFixture {
  readonly #job = randomUUID();
  readonly #epoch = randomUUID();
  readonly #reservePath: string;
  readonly #settledPath: string;
  #budget?: LeadBudget;
  #grant?: PlanningGrant;
  readonly #planner: FakePlanner;

  private constructor(private readonly folder: string, private readonly clock: () => Time) {
    this.#reservePath = join(folder, 'reservation.json');
    this.#settledPath = join(folder, 'settlement.json');
    this.#planner = new FakePlanner(this.#reservePath);
  }

  static async create(clock: () => Time) {
    return new PrePlanBudgetFixture(await mkdtemp(join(tmpdir(), 'orbit-fleet-preplan-')), clock);
  }

  authorizePlanning(jobCapMicros: number, planningCapMicros: number, ttlMs: number) {
    if (this.#budget || !Number.isSafeInteger(planningCapMicros) || planningCapMicros < 0 ||
        planningCapMicros > jobCapMicros || !Number.isSafeInteger(ttlMs) || ttlMs <= 0) throw new Error('Fixture terms refused');
    const issued = Object.freeze({ ...this.clock() });
    const until = Object.freeze({ wall: issued.wall + ttlMs, elapsed: issued.elapsed + ttlMs });
    if (![issued.wall, issued.elapsed, until.wall, until.elapsed].every(Number.isSafeInteger)) throw new Error('Fixture clock refused');
    // No worker task budgets before plan approval; the exact job allowance already covers planning.
    this.#budget = newLeadBudget(jobCapMicros, new Map());
    this.#grant = Object.freeze({ job: this.#job, epoch: this.#epoch, jobCapMicros, planningCapMicros,
      requestBinding, issued, until });
    return this.#grant;
  }

  #live(grant: PlanningGrant) {
    const now = this.clock();
    return Number.isSafeInteger(now.wall) && Number.isSafeInteger(now.elapsed) &&
      now.wall >= grant.issued.wall && now.wall < grant.until.wall &&
      now.elapsed >= grant.issued.elapsed && now.elapsed < grant.until.elapsed;
  }

  async draft(grant?: PlanningGrant) {
    if (!grant || grant !== this.#grant || !this.#budget || !this.#live(grant)) return held('approval');
    this.#grant = undefined; // Consume the exact live planning grant; disk bytes cannot issue another one.
    const quoteMicros = this.#planner.quote(grant.requestBinding);
    if (quoteMicros === undefined) return held('unsettled-cost');
    const attemptId = randomUUID();
    const proposal = reserveLeadOverhead(this.#budget, attemptId, quoteMicros);
    if (proposal.status !== 'reserved') return held(proposal.reason === 'job-cap' ? 'job-cap' : 'unsettled-cost');
    if (quoteMicros > grant.planningCapMicros) return held('planning-cap');

    const reservation: Reservation = { job: grant.job, epoch: grant.epoch, attemptId, requestBinding: grant.requestBinding,
      jobCapMicros: grant.jobCapMicros, planningCapMicros: grant.planningCapMicros, quotedMicros: quoteMicros, state: 'reserved' };
    const bytes = JSON.stringify(reservation);
    try { await writeAndRead(this.#reservePath, bytes); }
    catch { return held('storage'); }
    this.#budget = proposal.budget;
    if (!this.#live(grant)) return held('approval');

    // Last read occurs at the fake effect's entry. No asynchronous boundary after admission before invocation.
    let observed: string | undefined;
    try { observed = await optionalBytes(this.#reservePath); }
    catch { return held('storage'); }
    if (observed !== bytes) return held('storage');
    if (!this.#live(grant)) return held('approval');
    const receipt = this.#planner.begin(request, reservation);
    if (receipt.job !== grant.job || receipt.epoch !== grant.epoch || receipt.attemptId !== attemptId ||
        receipt.requestBinding !== grant.requestBinding) return held('unsettled-cost');
    const settlement = settleLeadOverheadCost(this.#budget, attemptId, receipt.actualMicros);
    if (settlement.status !== 'settled') return held('unsettled-cost');
    try {
      await writeAndRead(this.#settledPath, JSON.stringify({ ...reservation, state: 'settled', actualMicros: receipt.actualMicros }));
    } catch { return held('storage'); }
    this.#budget = settlement.budget;
    return { state: 'draft' as const, tasks: readPlannerReply(receipt.text, folders) };
  }

  async evidence() {
    return { fakeCalls: this.#planner.calls, observedReservation: this.#planner.observedReservation,
      reservation: await optionalBytes(this.#reservePath), settlement: await optionalBytes(this.#settledPath) };
  }

  async occupyReservation() {
    await writeAndRead(this.#reservePath, 'prior fixture reservation');
  }

  async close() { await rm(this.folder, { recursive: true, force: true }); }
}
