import { describe, expect, it } from 'vitest';
import type { FleetPlan } from '../src/fleet-plan';
import { createLeadRun, leadAvailableMicros, reduceLeadRun, type LeadEvent, type LeadRun } from '../src/main/fleet/lead-reducer';

const plan = (): FleetPlan => ({
  goal: 'Improve the sample project', folder: '/sample', parallel: 2, turns: 8, minutes: 15,
  tasks: [
    { name: 'Update components', scope: 'src/views', after: [] },
    { name: 'Cover core behavior', scope: 'test', after: [] },
    { name: 'Record the example', scope: 'docs', after: [1, 2] },
  ],
});
const fresh = (input = plan(), budgetMicros = 100) =>
  createLeadRun({ job: 'sample-a', plan: input, now: 10, deadline: 500, budgetMicros })!;
type Data<E extends LeadEvent = LeadEvent> = E extends LeadEvent ? Omit<E, 'job' | 'now' | 'revision'> : never;
const send = (run: LeadRun, change: Data, revision = run.revision, now = run.now + 1, job = run.job) =>
  reduceLeadRun(run, { job, revision, now, ...change });
const approve = (run = fresh()) => send(run, { type: 'approve-plan' });
const begin = (run: LeadRun, task: number, attempt = 1, ceilingMicros = 25) =>
  send(run, { type: 'begin', task, attempt, ceilingMicros });
const settle = (run: LeadRun, task: number, ok: boolean, attempt = 1, chargedMicros: number | null = 10) =>
  send(run, { type: 'settle', task, attempt, ok, chargedMicros });
const review = (run: LeadRun, task: number, accepted = true, attempt = 1) =>
  send(run, { type: 'review', task, attempt, accepted });

describe('Fleet lead decisions (no external effects)', () => {
  it('keeps approvals tied to one current plan and one job', () => {
    const draft = fresh();
    expect(begin(draft, 1)).toBe(draft);
    const replacement = plan();
    replacement.goal = 'Review the replacement';
    const revised = send(draft, { type: 'revise', plan: replacement });
    expect(revised.revision).toBe(2);
    expect(send(revised, { type: 'approve-plan' }, 1)).toBe(revised);
    expect(send(revised, { type: 'approve-plan' }, 2, 14, 'other-job')).toBe(revised);
    const approved = approve(revised);
    expect(approved.phase).toBe('running');
    const another = send(approved, { type: 'revise', plan: plan() });
    expect(another).toBe(approved);
    expect(begin(approved, 1).tasks[0].phase).toBe('running');
  });

  it('validates scopes/dependencies and takes its own copy of the draft', () => {
    const sample = plan();
    const draft = fresh(sample);
    sample.goal = 'Changed by the caller';
    sample.tasks[0].scope = 'src';
    sample.tasks[2].after.pop();
    expect(draft.plan.goal).toBe('Improve the sample project');
    expect(draft.plan.tasks[0].scope).toBe('src/views');
    expect(draft.plan.tasks[2].after).toEqual([1, 2]);
    sample.tasks[1].scope = 'SRC/subtree';
    expect(fresh(sample)).toBeUndefined();
    expect(send(draft, { type: 'revise', plan: sample })).toBe(draft);
    sample.tasks[1].scope = 'tests';
    sample.tasks[0].after.push(2);
    expect(fresh(sample)).toBeUndefined();
  });

  it('waits for reviewed dependencies, then stops at final PC review without an effect', () => {
    let state = approve();
    expect(begin(state, 3)).toBe(state);
    state = begin(begin(state, 1), 2);
    state = settle(settle(state, 1, true), 2, true);
    expect(begin(state, 3)).toBe(state);
    state = review(review(state, 1), 2);
    state = review(settle(begin(state, 3), 3, true), 3);
    expect(state.phase).toBe('awaiting-final-review');
    expect(state.tasks.map(task => task.phase)).toEqual(['reviewed', 'reviewed', 'reviewed']);
    expect(state.spentMicros).toBe(30);
    expect(send(state, { type: 'approve-plan' })).toBe(state);
    expect(state.log.map(item => item.seq)).toEqual(state.log.map((_, i) => i + 1));
    expect(JSON.stringify(state.log)).not.toContain('/sample');
  });

  it('holds the parallel limit even for unrelated tasks and rejects a duplicate begin', () => {
    const sample = plan();
    sample.parallel = 1;
    const state = begin(approve(fresh(sample)), 1);
    expect(begin(state, 1)).toBe(state);
    expect(begin(state, 2)).toBe(state);
    expect(begin(review(settle(state, 1, true), 1), 2).tasks[1].phase).toBe('running');
  });

  it('retries only the failed worker and drops stale or duplicate receipts', () => {
    let state = begin(begin(approve(), 1), 2);
    state = settle(state, 1, false);
    expect(state.tasks[1].phase).toBe('running');
    state = review(settle(state, 2, true), 2);
    state = send(state, { type: 'retry', task: 1, attempt: 1 });
    expect(begin(state, 1, 1)).toBe(state);
    state = begin(state, 1, 2);
    expect(settle(state, 1, true, 1)).toBe(state);
    expect(review(state, 1, true, 1)).toBe(state);
    state = settle(state, 1, false, 2);
    expect(settle(state, 1, false, 2)).toBe(state);
    expect(send(state, { type: 'retry', task: 1, attempt: 2 })).toBe(state);
    expect(state.tasks[1].phase).toBe('reviewed');
    expect(state.spentMicros).toBe(30);
  });

  it('requires another attempt if review rejects the result', () => {
    let state = review(settle(begin(approve(), 1), 1, true), 1, false);
    expect(state.tasks[0].phase).toBe('failed');
    expect(review(state, 1)).toBe(state);
    state = send(state, { type: 'retry', task: 1, attempt: 1 });
    expect(begin(state, 1, 2).tasks[0].number).toBe(2);
  });

  it('reserves exact worst-case costs without creating headroom from duplicate receipts', () => {
    let state = begin(approve(fresh(plan(), 60)), 1, 1, 45);
    expect(leadAvailableMicros(state)).toBe(15);
    const denied = begin(state, 2, 1, 16);
    expect(denied.log.at(-1)?.reason).toBe('budget-insufficient');
    expect(denied.tasks[1].phase).toBe('pending');
    state = begin(denied, 2, 1, 15);
    expect(leadAvailableMicros(state)).toBe(0);
    state = settle(state, 1, true, 1, 20);
    expect(leadAvailableMicros(state)).toBe(25);
    expect(settle(state, 1, true, 1, 20)).toBe(state);
    expect(state.spentMicros).toBe(20);
  });

  it('keeps unverified charges reserved, and does not resume automatically after a receipt', () => {
    let state = begin(approve(), 1, 1, 45);
    state = settle(state, 1, true, 1, null);
    expect(state.phase).toBe('paused-budget');
    expect(state.log.at(-1)?.reason).toBe('receipt-unverified');
    expect(leadAvailableMicros(state)).toBe(55);
    expect(begin(state, 2)).toBe(state);
    state = settle(state, 1, true, 1, 10);
    expect(state.phase).toBe('paused-budget');
    expect(leadAvailableMicros(state)).toBe(90);
    expect(begin(state, 2)).toBe(state);
  });

  it('records a charge beyond reservation and blocks new work', () => {
    const charged = settle(begin(approve(), 1, 1, 20), 1, true, 1, 21);
    expect(charged.phase).toBe('paused-budget');
    expect(charged.spentMicros).toBe(21);
    expect(charged.log.at(-1)?.reason).toBe('reservation-exceeded');
    expect(begin(charged, 2)).toBe(charged);
  });

  it('rejects noninteger costs and accepts an attested zero only within its approved quote', () => {
    const state = approve(fresh(plan(), 0));
    expect(begin(state, 1, 1, -1)).toBe(state);
    expect(begin(state, 1, 1, 0.1)).toBe(state);
    expect(begin(state, 1, 1, Number.NaN)).toBe(state);
    const zero = begin(state, 1, 1, 0);
    expect(settle(zero, 1, true, 1, 0).phase).toBe('running');
    expect(settle(zero, 1, true, 1, 1).phase).toBe('paused-budget');
  });

  it('rejects out-of-order clocks and holds after stop or the exact deadline', () => {
    const run = begin(approve(), 1);
    expect(send(run, { type: 'tick' }, 1, 9)).toBe(run);
    const before = send(run, { type: 'tick' }, 1, run.deadline - 1);
    expect(before.phase).toBe('running');
    const expired = send(before, { type: 'tick' }, 1, run.deadline);
    expect(expired.phase).toBe('expired');
    expect(settle(expired, 1, true)).toBe(expired);
    const stopped = send(run, { type: 'stop' });
    expect(stopped.phase).toBe('stopped');
    expect(begin(stopped, 2)).toBe(stopped);
    expect(settle(stopped, 1, true)).toBe(stopped);
  });

  it('caps the timeline without resetting its cursor', () => {
    let state = approve(fresh(plan(), 0));
    for (let i = 0; i < 80; i++) state = begin(state, 1);
    expect(state.log).toHaveLength(64);
    expect(state.log[0].seq).toBe(18);
    expect(state.log.at(-1)?.seq).toBe(81);
    expect(state.tasks[0].phase).toBe('pending');
  });
});
