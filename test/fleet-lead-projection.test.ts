import { describe, expect, it } from 'vitest';
import { advanceLeadCoordinator, createLeadCoordinator, proposeLeadAttempt, recordLeadReceipt,
  type LeadCoordinator } from '../src/main/fleet/lead-coordinator';
import { projectLeadTimeline } from '../src/main/fleet/lead-projection';
import { createLeadRun, reduceLeadRun } from '../src/main/fleet/lead-reducer';
import type { LeadConversationView } from '../src/ui/fleet-lead-conversation';

const ctx = { job: 'private-job-marker', revision: 1 };
const first = { ...ctx, task: 1, attempt: 1, attemptId: 'private-attempt-marker' };
const second = { ...ctx, task: 2, attempt: 1, attemptId: 'private-second-marker' };
const plan = { goal: 'private-goal-marker', folder: '/private/folder-marker', parallel: 2, turns: 8, minutes: 15,
  tasks: [{ name: 'private-title-marker', scope: 'src/personal', after: [] },
    { name: 'private-second-title', scope: 'test/personal', after: [] }] };
function approved() {
  const draft = createLeadRun({ job: ctx.job, now: 1000, deadline: 2000, plan })!;
  const run = reduceLeadRun(draft, { ...ctx, now: 1001, type: 'approve-plan' });
  return createLeadCoordinator(run, 100, [{ id: 'private-scope-id', capMicros: 50 }, {
    id: 'private-testing-id', capMicros: 50,
  }])!;
}
function reserved(state = approved(), input = first, now = 1002) {
  const result = proposeLeadAttempt(state, { ...input, now, quoteMicros: 8 });
  if (result.status !== 'reserved') throw new Error('fixture reservation was not admitted');
  return result.state;
}

describe('Read-only Fleet lead projection', () => {
  it('keeps only fixed metadata from the actual coordinator and is assignable to the leaf DTO', () => {
    const state = reserved();
    const result: LeadConversationView = projectLeadTimeline(state);
    expect(result).toEqual({ state: 'ready', phase: 'running', decisions: [
      { seq: 1, at: 1001, decision: 'plan-approved' }, { seq: 2, at: 1002, decision: 'worker-started', worker: 1 },
    ], workers: [{ number: 1, state: 'working', attempt: 1 }, { number: 2, state: 'waiting', attempt: 0 }] });
    expect(JSON.stringify(result)).not.toMatch(/private|personal|paths|logs|budgetMicros|attemptId/);
    expect(Object.isFrozen(result)).toBe(true);
    if (result.state !== 'ready') throw new Error('expected ready');
    expect(Object.isFrozen(result.workers)).toBe(true);
    expect(Object.isFrozen(result.workers[0])).toBe(true);
    expect(result.decisions[0]).not.toBe(state.run.log[0]);
  });

  it('shows a retry only once a replacement attempt starts, not when it is requested', () => {
    let state = recordLeadReceipt(reserved(), { ...first, processedAt: 1003, actualMicros: 4, ok: false });
    state = advanceLeadCoordinator(state, { ...ctx, now: 1004, type: 'retry', task: 1, attempt: 1 });
    expect(projectLeadTimeline(state)).not.toMatchObject({
      decisions: expect.arrayContaining([expect.objectContaining({ decision: 'worker-retried' })]),
    });
    state = reserved(state, { ...first, attempt: 2, attemptId: 'private-retry-marker' }, 1005);
    expect(projectLeadTimeline(state)).toMatchObject({
      decisions: expect.arrayContaining([{ seq: 5, at: 1005, decision: 'worker-retried', worker: 1 }]),
    });
  });

  it('makes unresolved and over-quote budgets unavailable instead of asserting a false cap or progress', () => {
    const state = reserved();
    const unresolved = recordLeadReceipt(state, { ...first, processedAt: 1003, actualMicros: null, ok: true });
    const incident = recordLeadReceipt(state, { ...first, processedAt: 1003, actualMicros: 9, ok: true });
    expect(projectLeadTimeline(unresolved)).toEqual({ state: 'unavailable' });
    expect(projectLeadTimeline(incident)).toEqual({ state: 'unavailable' });
  });

  it('does not show unsettled attempts as working after Stop or expiry', () => {
    const state = reserved();
    const stopped = advanceLeadCoordinator(state, { ...ctx, now: 1006, type: 'stop' });
    const expired = advanceLeadCoordinator(state, { ...ctx, now: 2000, type: 'tick' });
    for (const terminal of [stopped, expired]) {
      expect(projectLeadTimeline(terminal)).toMatchObject({ state: 'ready', phase: 'stopped',
        workers: [{ number: 2, state: 'waiting', attempt: 0 }],
        decisions: expect.arrayContaining([expect.objectContaining({ decision: 'stopped' })]),
      });
    }
  });

  it('shows the real final review state only after both worker results are accepted', () => {
    let state = reserved(reserved(), second, 1003);
    for (const [task, receipt] of [first, second].entries()) {
      state = recordLeadReceipt(state, { ...receipt, processedAt: 1010 + task * 2, actualMicros: 3, ok: true });
      expect(projectLeadTimeline(state)).toMatchObject({ state: 'ready', phase: 'running' });
      state = advanceLeadCoordinator(state, { ...ctx, type: 'review', now: 1011 + task * 2,
        task: task + 1, attempt: 1, accepted: true });
    }
    expect(projectLeadTimeline(state)).toMatchObject({ state: 'ready', phase: 'ready-for-pc-review' });
  });

  it('fails closed for missing, invalid or oversized typed metadata', () => {
    const state = reserved();
    expect(projectLeadTimeline(undefined)).toEqual({ state: 'unavailable' });
    for (const run of [
      { ...state.run, phase: '__proto__' },
      { ...state.run, revision: -1 },
      { ...state.run, tasks: [{ phase: 'working', number: 'private-marker' }, state.run.tasks[1]] },
      { ...state.run, tasks: Array(7).fill(state.run.tasks[0]) },
      { ...state.run, log: Array(65).fill(state.run.log[0]) },
      { ...state.run, log: [...state.run.log].reverse() },
      { ...state.run, log: [{ ...state.run.log[0], reason: 'private unknown marker' }] },
      { ...state.run, log: [{ ...state.run.log[0], now: Number.POSITIVE_INFINITY }] },
      { ...state.run, log: [{ ...state.run.log[1], task: 55 }] },
    ]) {
      expect(projectLeadTimeline({ ...state, run } as LeadCoordinator)).toEqual({ state: 'unavailable' });
    }
  });
});
