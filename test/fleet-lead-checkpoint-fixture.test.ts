import { describe, expect, it, vi } from 'vitest';
import { remainingLeadBudget } from '../src/main/fleet/lead-budget';
import {
  createLeadCoordinator, advanceLeadCoordinator, proposeLeadAttempt, recordLeadReceipt, type LeadCoordinator,
} from '../src/main/fleet/lead-coordinator';
import { createLeadRun, reduceLeadRun } from '../src/main/fleet/lead-reducer';

type Proposal = Extract<ReturnType<typeof proposeLeadAttempt>, { status: 'reserved' }>;
type CellContents = { generation: number; state: LeadCoordinator; intent?: Proposal['intent'] };

function toWire({ generation, intent, state }: CellContents) {
  const { budget, bindings } = state;
  return {
    generation, intent,
    state: { ...state, bindings: [...bindings], budget: { ...budget, attempts: [...budget.attempts],
      taskCapsMicros: [...budget.taskCapsMicros] } },
  };
}

// Test-only JSON cell. No disk guarantees, recovery hook or executable dispatch exists here.
class FakeCell {
  constructor(private wire: string) {}
  copy() { return new FakeCell(this.wire); }
  read(): CellContents {
    const { generation, intent, state } = JSON.parse(this.wire) as ReturnType<typeof toWire>;
    const { budget, bindings } = state;
    return { generation, intent, state: { ...state, bindings: new Map(bindings), budget: {
      ...budget, attempts: new Map(budget.attempts), taskCapsMicros: new Map(budget.taskCapsMicros),
    } } };
  }
  commit(expected: number, state: LeadCoordinator, intent?: Proposal['intent']) {
    if (this.read().generation !== expected) return false;
    this.wire = JSON.stringify(toWire({ generation: expected + 1, state, intent }));
    return true;
  }
}

function observeCommitted(
  cell: FakeCell, before: CellContents, proposed: ReturnType<typeof proposeLeadAttempt>, observe: (intent: Proposal['intent']) => void,
) {
  if (proposed.status !== 'reserved' || !cell.commit(before.generation, proposed.state, proposed.intent)) return false;
  observe(proposed.intent);
  return true;
}

const job = { job: 'night-fixture', revision: 1 };
const prior = { ...job, task: 1, attempt: 1, attemptId: 'prior-id' };
const pending = { ...job, task: 2, attempt: 1, attemptId: 'pending-id' };
const fresh = { ...job, task: 3, attempt: 1, attemptId: 'fresh-id' };
const cost = (state: LeadCoordinator) => remainingLeadBudget(state.budget, 'readme')?.jobMicros;
function fixture() {
  const input = createLeadRun({
    ...job, now: 1, deadline: 100,
    plan: { goal: 'Update sample project', folder: '/sample', parallel: 2, turns: 8, minutes: 10, tasks: [
      { name: 'Read example', scope: 'src', after: [] },
      { name: 'Describe example', scope: 'docs', after: [] },
      { name: 'Check example', scope: 'test', after: [] },
    ] },
  });
  if (!input) throw new Error('fixture plan rejected');
  const run = reduceLeadRun(input, { ...job, now: 2, type: 'approve-plan' });
  const state = createLeadCoordinator(run, 100, [
    { id: 'source', capMicros: 60 }, { id: 'readme', capMicros: 60 }, { id: 'tests', capMicros: 60 },
  ]);
  if (!state) throw new Error('fixture coordinator rejected');
  const reserved = proposeLeadAttempt(state, { ...prior, now: 3, quoteMicros: 20 });
  if (reserved.status !== 'reserved') throw new Error('fixture prior reservation rejected');
  const settled = recordLeadReceipt(reserved.state, { ...prior, processedAt: 4, actualMicros: 20, ok: true });
  return new FakeCell(JSON.stringify(toWire({ generation: 1, state: settled })));
}

describe('Fleet lead checkpoint protocol (fake memory, no runtime dispatch)', () => {
  it('a losing CAS cannot observe a competing proposal; the winner sees its booked identity', () => {
    const cell = fixture(), old = cell.read();
    const first = proposeLeadAttempt(old.state, { ...pending, now: 5, quoteMicros: 25 });
    const rival = proposeLeadAttempt(old.state, { ...pending, attemptId: 'rival-id', now: 5, quoteMicros: 26 });
    expect(first.status).toBe('reserved');
    expect(rival.status).toBe('reserved');
    expect(cost(cell.read().state)).toBe(80);
    const seen = vi.fn((intent: Proposal['intent']) => {
      const committed = cell.read();
      expect(committed.intent).toEqual(intent);
      expect(committed.state.bindings.get(intent.attemptId)).toEqual(intent);
      expect(committed.state.budget.attempts.get(intent.attemptId)?.reservedMicros).toBe(25);
      expect(cost(committed.state)).toBe(55);
    });
    expect(observeCommitted(cell, old, first, seen)).toBe(true);
    expect(observeCommitted(cell, old, rival, seen)).toBe(false);
    expect(seen).toHaveBeenCalledExactlyOnceWith(pending);
    expect(cell.read().state.budget.attempts.has('rival-id')).toBe(false);
  });

  it('a prepared but uncommitted proposal does not survive a restart', () => {
    const cell = fixture(), before = cell.read();
    const proposed = proposeLeadAttempt(before.state, { ...pending, now: 5, quoteMicros: 25 });
    expect(proposed.status).toBe('reserved');
    const read = cell.copy().read();
    expect(read.generation).toBe(before.generation);
    expect(read.intent).toBeUndefined();
    expect(read.state.bindings.has(pending.attemptId)).toBe(false);
    expect(cost(read.state)).toBe(80);
  });

  it.each([false, true])('does not replay a committed unknown intent after restart (previously observed: %s)', previous => {
    const cell = fixture(), before = cell.read(), priorSpy = vi.fn();
    const proposed = proposeLeadAttempt(before.state, { ...pending, now: 5, quoteMicros: 25 });
    if (proposed.status !== 'reserved') throw new Error('fixture proposal rejected');
    if (previous) expect(observeCommitted(cell, before, proposed, priorSpy)).toBe(true);
    else expect(cell.commit(before.generation, proposed.state, proposed.intent)).toBe(true);

    const restarted = cell.copy(), loaded = restarted.read(), afterSpy = vi.fn();
    expect(loaded.intent).toEqual(pending);
    expect(loaded.state.budget.attempts.get(pending.attemptId)?.reservedMicros).toBe(25);
    expect(cost(loaded.state)).toBe(55);
    const stale = proposeLeadAttempt(loaded.state, { ...pending, quoteMicros: 25, now: 6 });
    expect(stale).toMatchObject({ status: 'held', reason: 'ineligible' });
    expect(observeCommitted(restarted, loaded, stale, afterSpy)).toBe(false);
    expect(priorSpy).toHaveBeenCalledTimes(Number(previous));
    expect(afterSpy).not.toHaveBeenCalled();

    // Real coordinator marks an explicitly unresolved receipt uncertain and holds fresh admissions.
    const uncertain = recordLeadReceipt(loaded.state, { ...pending, processedAt: 7, actualMicros: null, ok: false });
    expect(restarted.commit(loaded.generation, uncertain, loaded.intent)).toBe(true);
    const unknown = restarted.copy().read();
    expect(cost(unknown.state)).toBe(55);
    expect(proposeLeadAttempt(unknown.state, { ...fresh, quoteMicros: 0, now: 8 })).toMatchObject({
      status: 'held', reason: 'unsettled-cost',
    });
  });

  it('keeps both receipt incidents across a fake restart without replaying the clean sibling', () => {
    const cell = fixture(), observed = vi.fn();
    for (const [intent, now, quoteMicros] of [[pending, 5, 30], [fresh, 6, 20]] as const) {
      const before = cell.read();
      const proposal = proposeLeadAttempt(before.state, { ...intent, now, quoteMicros });
      expect(observeCommitted(cell, before, proposal, observed)).toBe(true);
    }
    expect(observed.mock.calls).toEqual([[pending], [fresh]]);

    const before = cell.read();
    const conflict = recordLeadReceipt(before.state, { ...prior, processedAt: 7, actualMicros: 21, ok: true });
    const both = recordLeadReceipt(conflict, { ...pending, processedAt: 8, actualMicros: 31, ok: true });
    expect(cell.commit(before.generation, both, before.intent)).toBe(true);

    const restarted = cell.copy(), loaded = restarted.read(), replayed = vi.fn();
    const firstIncident = { reason: 'receipt-conflict', attemptId: prior.attemptId, reportedMicros: 21 };
    const secondIncident = { reason: 'over-quote', attemptId: pending.attemptId, reportedMicros: 31 };
    const affected = { state: 'reserved', reservedMicros: 30, incident: secondIncident };
    expect(loaded.state.budget.incident).toEqual(firstIncident);
    expect(loaded.state.budget.attempts.get(prior.attemptId)).toMatchObject({
      state: 'settled', actualMicros: 20, incident: firstIncident,
    });
    expect(loaded.state.budget.attempts.get(pending.attemptId)).toMatchObject(affected);
    expect(loaded.intent).toEqual(fresh);
    expect(loaded.state.bindings.get(fresh.attemptId)).toEqual(fresh);
    if (!loaded.intent) throw new Error('fixture lost its pending intent');
    const stale = proposeLeadAttempt(loaded.state, { ...loaded.intent, now: 9, quoteMicros: 20 });
    expect(stale).toMatchObject({ status: 'held', reason: 'ineligible' });
    expect(observeCommitted(restarted, loaded, stale, replayed)).toBe(false);
    expect(restarted.read().generation).toBe(loaded.generation);
    expect(replayed).not.toHaveBeenCalled();

    const results = (state: LeadCoordinator, task: number) => state.run.log.filter(entry =>
      entry.task === task && (entry.reason === 'attempt-succeeded' || entry.reason === 'attempt-failed'));
    const held = recordLeadReceipt(loaded.state, { ...pending, processedAt: 10, actualMicros: 25, ok: true });
    expect(held.budget.attempts.get(pending.attemptId)).toMatchObject(affected);
    expect(held.run.tasks[1]).toEqual(loaded.state.run.tasks[1]);
    expect(results(held, 2)).toHaveLength(0);
    expect(results(held, 1)).toHaveLength(1); // the result earned before the conflict

    const receipt = { ...fresh, processedAt: 11, actualMicros: 12, ok: true };
    const settled = recordLeadReceipt(held, receipt);
    expect(settled.budget.incident).toEqual(firstIncident);
    expect(settled.budget.attempts.get(fresh.attemptId)).toMatchObject({ state: 'settled', actualMicros: 12 });
    expect(results(settled, 3)).toMatchObject([{ reason: 'attempt-succeeded', attempt: 1 }]);
    expect(restarted.commit(loaded.generation, settled)).toBe(true);

    const saved = restarted.copy().read();
    expect(saved.intent).toBeUndefined();
    expect(saved.state.budget.attempts.get(fresh.attemptId)).toMatchObject({ state: 'settled', actualMicros: 12 });
    expect(recordLeadReceipt(saved.state, receipt)).toBe(saved.state);
  });

  it.each(['running', 'stopped', 'expired'] as const)('an attested receipt settles cost once without revival (%s)', status => {
    const cell = fixture(), before = cell.read();
    const proposed = proposeLeadAttempt(before.state, { ...pending, now: 5, quoteMicros: 25 });
    if (proposed.status !== 'reserved') throw new Error('fixture proposal rejected');
    expect(cell.commit(before.generation, proposed.state, proposed.intent)).toBe(true);

    const checkpoint = cell.copy(), saved = checkpoint.read();
    const ready = status === 'stopped'
      ? advanceLeadCoordinator(saved.state, { ...job, now: 9, type: 'stop' })
      : saved.state;
    const processedAt = status === 'expired' ? 100 : 10;
    expect(recordLeadReceipt(ready, { ...pending, revision: 2, processedAt, actualMicros: 18, ok: true })).toBe(ready);
    const settled = recordLeadReceipt(ready, { ...pending, processedAt, actualMicros: 18, ok: true });
    expect(settled.run.phase).toBe(status);
    expect(settled.run.tasks[1].phase).toBe(status === 'running' ? 'succeeded' : 'running');
    expect(cost(settled)).toBe(62);
    expect(checkpoint.commit(saved.generation, settled)).toBe(true);

    const reload = checkpoint.copy().read();
    expect(recordLeadReceipt(reload.state, { ...pending, processedAt, actualMicros: 18, ok: true })).toBe(reload.state);
    expect(cost(reload.state)).toBe(62);
    expect(reload.intent).toBeUndefined();
  });
});
