import { describe, expect, it } from 'vitest';
import { remainingLeadBudget } from '../src/main/fleet/lead-budget';
import { createLeadRun, reduceLeadRun } from '../src/main/fleet/lead-reducer';
import { advanceLeadCoordinator, createLeadCoordinator, proposeLeadAttempt, recordLeadReceipt } from '../src/main/fleet/lead-coordinator';

const ctx = { job: 'synthetic-job', revision: 1 };
const scope = [
  { name: 'Update demo', scope: 'src', after: [] },
  { name: 'Check tests', scope: 'test', after: [] },
];
const draft = () => createLeadRun({ job: ctx.job, now: 10, deadline: 100,
  plan: { goal: 'Update a sample project', folder: '/demo', tasks: scope, parallel: 2, turns: 8, minutes: 15 },
})!;
const caps = [{ id: 'part-one', capMicros: 60 }, { id: 'part-two', capMicros: 80 }];
const coordinator = () => createLeadCoordinator(reduceLeadRun(draft(), { ...ctx, type: 'approve-plan', now: 11 }), 100, caps)!;
const first = { ...ctx, task: 1, attempt: 1, attemptId: 'opaque-a' };
const other = { ...ctx, task: 2, attempt: 1, attemptId: 'opaque-b' };
const fixture = () => {
  const initial = coordinator();
  const booked = proposeLeadAttempt(initial, { ...first, now: 12, quoteMicros: 60 });
  if (booked.status !== 'reserved') throw new Error('Fixture reservation did not pass');
  return { initial, booked };
};

describe('Fleet lead budget coordination (proposal only)', () => {
  it('needs an approved plan and unique task identities for every row', () => {
    expect(createLeadCoordinator(draft(), 100, caps)).toBeUndefined();
    const approved = reduceLeadRun(draft(), { ...ctx, type: 'approve-plan', now: 11 });
    expect(createLeadCoordinator(approved, 100, [caps[0]])).toBeUndefined();
    expect(createLeadCoordinator(approved, 100, [caps[0], caps[0]])).toBeUndefined();
    expect(createLeadCoordinator(approved, 100, caps)?.taskIds).toEqual(['part-one', 'part-two']);
  });

  it('produces one inert intent and ledger reservation together without changing the prior state', () => {
    const { initial, booked } = fixture();
    expect(booked.intent).toEqual(first);
    expect(booked.state.run.tasks[0].phase).toBe('running');
    expect(booked.state.budget.attempts.get(first.attemptId)).toMatchObject({ taskId: caps[0].id, reservedMicros: 60 });
    expect(initial.run.tasks[0].phase).toBe('pending');
    expect(initial.budget.attempts.size).toBe(0);
    expect(initial.bindings.size).toBe(0);
    // A fake host that never persisted the proposal has no dispatchable intent.
    expect(initial.bindings.has(first.attemptId)).toBe(false);
    // A restarted host with the committed proposal cannot acquire it again.
    expect(proposeLeadAttempt(booked.state, { ...first, now: 12, quoteMicros: 60 })).toMatchObject({ status: 'held' });
  });

  it('does not expose its stored attribution through caller-held intents', () => {
    const { booked } = fixture();
    const binding = booked.state.bindings.get(first.attemptId);
    expect(binding).toEqual(first);
    expect(binding).not.toBe(booked.intent);
    expect(Reflect.set(booked.intent, 'task', 2)).toBe(true);
    expect(Reflect.set(booked.intent, 'attemptId', 'rewritten')).toBe(true);
    expect(Reflect.set(binding!, 'revision', 2)).toBe(false);
    expect(binding).toEqual(first);
    expect(recordLeadReceipt(booked.state, { ...booked.intent, processedAt: 13, actualMicros: 4, ok: true })).toBe(booked.state);
    const accepted = recordLeadReceipt(booked.state, { ...first, processedAt: 13, actualMicros: 4, ok: true });
    expect(accepted.run.tasks[0].phase).toBe('succeeded');
    expect(accepted.run.tasks[1].phase).toBe('pending');
  });

  it('settles an out-of-order host receipt without applying older progress', () => {
    const { booked } = fixture();
    const current = advanceLeadCoordinator(booked.state, { ...ctx, type: 'tick', now: 20 });
    const delayed = recordLeadReceipt(current, { ...first, processedAt: 19, actualMicros: 11, ok: true });
    expect(delayed.run).toBe(current.run);
    expect(delayed.run.now).toBe(20);
    expect(delayed.run.tasks[0].phase).toBe('running');
    expect(delayed.budget.attempts.get(first.attemptId)).toMatchObject({ state: 'settled', actualMicros: 11 });
    const duplicate = recordLeadReceipt(delayed, { ...first, processedAt: 20, actualMicros: 11, ok: true });
    expect(duplicate).toBe(delayed);
  });

  it('leaves an invalid, unknown-price or over-budget attempt undispatched', () => {
    const { initial, booked } = fixture();
    const wrongRevision = proposeLeadAttempt(initial, { ...first, revision: 2, now: 12, quoteMicros: 0 });
    expect(wrongRevision).toMatchObject({ status: 'held', reason: 'ineligible' });
    expect(wrongRevision.state).toBe(initial);
    expect(proposeLeadAttempt(initial, { ...first, attempt: 2, now: 12, quoteMicros: 0 })).toMatchObject({
      status: 'held', reason: 'ineligible',
    });
    expect(proposeLeadAttempt(initial, { ...first, now: 12, quoteMicros: null })).toMatchObject({
      status: 'held', reason: 'unknown-price',
    });
    expect(proposeLeadAttempt(initial, { ...first, now: 12, quoteMicros: 61 })).toMatchObject({
      status: 'held', reason: 'task-cap',
    });
    const denied = proposeLeadAttempt(booked.state, { ...other, now: 13, quoteMicros: 41 });
    expect(denied).toMatchObject({ status: 'held', reason: 'job-cap' });
    expect(denied.state.run.tasks[1].phase).toBe('pending');
    expect(denied.state.budget.attempts.size).toBe(1);
  });

  it('holds unknown spend and gives no second attempt until a matched receipt arrives', () => {
    const { booked } = fixture();
    const uncertain = recordLeadReceipt(booked.state, { ...first, processedAt: 13, actualMicros: null, ok: true });
    expect(uncertain.run.tasks[0].phase).toBe('running');
    expect(remainingLeadBudget(uncertain.budget, caps[0].id)).toEqual({ jobMicros: 40, taskMicros: 0 });
    const held = proposeLeadAttempt(uncertain, { ...other, now: 14, quoteMicros: 0 });
    expect(held).toMatchObject({ status: 'held', reason: 'unsettled-cost' });
    const settled = recordLeadReceipt(held.state, { ...first, processedAt: 15, actualMicros: 18, ok: true });
    expect(settled.run.tasks[0].phase).toBe('succeeded');
    expect(remainingLeadBudget(settled.budget, caps[0].id)).toEqual({ jobMicros: 82, taskMicros: 42 });
    expect(recordLeadReceipt(settled, { ...first, processedAt: 15, actualMicros: 18, ok: false })).toBe(settled);
    const conflict = recordLeadReceipt(settled, { ...first, processedAt: 16, actualMicros: 19, ok: true });
    expect(conflict.budget.incident?.reason).toBe('receipt-conflict');
    expect(conflict.run.tasks[0].phase).toBe('succeeded');
    expect(proposeLeadAttempt(conflict, { ...other, now: 17, quoteMicros: 0 })).toMatchObject({
      status: 'held', reason: 'receipt-conflict',
    });
  });

  it('blocks new admissions and never projects a result for an over-quote incident', () => {
    const { booked } = fixture();
    const incident = recordLeadReceipt(booked.state, { ...first, processedAt: 13, actualMicros: 61, ok: true });
    expect(incident.budget.incident?.reason).toBe('over-quote');
    expect(incident.run.tasks[0].phase).toBe('running');
    const inconsistent = recordLeadReceipt(incident, { ...first, processedAt: 14, actualMicros: 60, ok: true });
    expect(inconsistent.run.tasks[0].phase).toBe('running');
    expect(proposeLeadAttempt(inconsistent, { ...other, now: 15, quoteMicros: 0 })).toMatchObject({
      status: 'held', reason: 'over-quote',
    });
  });

  it('never projects success for a second unresolved receipt anomaly', () => {
    const plan = { ...draft().plan, tasks: [...scope, { name: 'Check notes', scope: 'docs', after: [] }], parallel: 3 };
    const fresh = createLeadRun({ job: ctx.job, now: 10, deadline: 100, plan })!;
    const unaffected = { ...ctx, task: 3, attempt: 1, attemptId: 'opaque-c' };
    const approved = reduceLeadRun(fresh, { ...ctx, type: 'approve-plan', now: 11 });
    const initial = createLeadCoordinator(approved, 100, [...caps, { id: 'part-three', capMicros: 30 }])!;
    const a = proposeLeadAttempt(initial, { ...first, now: 12, quoteMicros: 40 });
    const b = proposeLeadAttempt(a.state, { ...other, now: 13, quoteMicros: 30 });
    const c = proposeLeadAttempt(b.state, { ...unaffected, now: 14, quoteMicros: 20 });
    expect([a.status, b.status, c.status]).toEqual(['reserved', 'reserved', 'reserved']);

    let state = recordLeadReceipt(c.state, { ...first, processedAt: 15, actualMicros: 20, ok: true });
    state = recordLeadReceipt(state, { ...first, processedAt: 16, actualMicros: 21, ok: true });
    const firstIncident = state.budget.incident;
    expect(firstIncident).toEqual({ attemptId: first.attemptId, reason: 'receipt-conflict', reportedMicros: 21 });
    expect(state.budget.attempts.get(first.attemptId)).toMatchObject({ state: 'settled', actualMicros: 20, incident: firstIncident });
    state = recordLeadReceipt(state, { ...other, processedAt: 17, actualMicros: 31, ok: true });
    expect(state.budget.incident).toBe(firstIncident);
    const secondAttempt = state.budget.attempts.get(other.attemptId);
    expect(secondAttempt).toMatchObject({ state: 'reserved', reservedMicros: 30, incident: {
      attemptId: other.attemptId, reason: 'over-quote', reportedMicros: 31,
    } });
    expect(state.run.tasks[1].phase).toBe('running');

    const unaffectedReceipt = { ...unaffected, processedAt: 18, actualMicros: 12, ok: true };
    state = recordLeadReceipt(state, unaffectedReceipt);
    expect(state.budget.attempts.get(unaffected.attemptId)).toMatchObject({ state: 'settled', actualMicros: 12 });
    expect(recordLeadReceipt(state, unaffectedReceipt)).toBe(state);

    const inconsistent = recordLeadReceipt(state, { ...other, processedAt: 19, actualMicros: 25, ok: true });
    expect(inconsistent.run.tasks[1].phase).not.toBe('succeeded');
    expect(inconsistent.budget.attempts.get(other.attemptId)).toBe(secondAttempt);
    expect(inconsistent.budget.incident).toBe(firstIncident);
    expect(remainingLeadBudget(inconsistent.budget, caps[1].id)).toEqual({ jobMicros: 0, taskMicros: 0 });
  });

  it('checks job, revision, row and attempt before recording any receipt', () => {
    const { booked } = fixture();
    for (const wrong of [{ job: 'other-job' }, { revision: 2 }, { task: 2 }, { attempt: 2 }, { attemptId: 'wrong' }]) {
      expect(recordLeadReceipt(booked.state, { ...first, ...wrong, processedAt: 13, actualMicros: 10, ok: true })).toBe(booked.state);
    }
    expect(proposeLeadAttempt(booked.state, { ...other, attemptId: first.attemptId, now: 13, quoteMicros: 0 })).toMatchObject({
      status: 'held', reason: 'duplicate-attempt',
    });
  });

  it.each(['stop', 'deadline'] as const)('accounts for a late receipt after %s without restoring progress', reason => {
    const { booked } = fixture();
    const stopped = reason === 'stop'
      ? advanceLeadCoordinator(booked.state, { ...ctx, type: 'stop', now: 20 })
      : booked.state;
    const settled = recordLeadReceipt(stopped, { ...first, processedAt: 100, actualMicros: 22, ok: true });
    expect(settled.run.phase).toBe(reason === 'stop' ? 'stopped' : 'expired');
    expect(settled.run.tasks[0].phase).toBe('running');
    expect(settled.budget.attempts.get(first.attemptId)).toMatchObject({ state: 'settled', actualMicros: 22 });
    expect(recordLeadReceipt(settled, { ...first, processedAt: 100, actualMicros: 22, ok: true })).toBe(settled);
    expect(proposeLeadAttempt(settled, { ...other, now: 101, quoteMicros: 0 })).toMatchObject({
      status: 'held', reason: 'ineligible',
    });
  });

  it('does not reuse a receipt after retry and charges successful sibling work once', () => {
    const { booked } = fixture();
    const sibling = proposeLeadAttempt(booked.state, { ...other, now: 13, quoteMicros: 35 });
    if (sibling.status !== 'reserved') throw new Error('Fixture second reservation did not pass');
    let state = recordLeadReceipt(sibling.state, { ...first, processedAt: 14, actualMicros: 9, ok: false });
    state = recordLeadReceipt(state, { ...other, processedAt: 15, actualMicros: 12, ok: true });
    state = advanceLeadCoordinator(state, { ...ctx, now: 16, type: 'retry', task: 1, attempt: 1 });
    const retry = proposeLeadAttempt(state, { ...first, attempt: 2, attemptId: 'opaque-a2', quoteMicros: 40, now: 17 });
    if (retry.status !== 'reserved') throw new Error('Fixture retry reservation did not pass');
    expect(recordLeadReceipt(retry.state, { ...first, processedAt: 17, actualMicros: 9, ok: true })).toBe(retry.state);
    expect(retry.state.run.tasks[0]).toMatchObject({ phase: 'running', number: 2 });
    expect(retry.state.run.tasks[1]).toMatchObject({ phase: 'succeeded', number: 1 });
    expect(remainingLeadBudget(retry.state.budget, caps[0].id)).toEqual({ jobMicros: 39, taskMicros: 11 });
  });
});
