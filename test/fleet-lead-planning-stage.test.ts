import { describe, expect, it } from 'vitest';
import { newLeadBudget, reserveLeadCost, reserveLeadOverhead, settleLeadOverheadCost } from '../src/main/fleet/lead-budget';
import { stageLeadPlanningBudget } from '../src/main/fleet/lead-planning-stage';

const terms = () => ({
  job: 'job-one', epoch: 'epoch-one', source: { folder: '/fixture', workspaceId: 'workspace-one', commit: 'a'.repeat(40) },
  attemptId: 'planner-attempt', startedAt: 10, deadline: 100, jobCapMicros: 7, planningCapMicros: 3,
});
const initial = () => newLeadBudget(7, new Map());
const booked = () => reserveLeadOverhead(initial(), 'planner-attempt', 3).budget;
const stage = (budget = booked()) => stageLeadPlanningBudget({ terms: terms(), ledger: budget }, terms(), 12);

describe('Lead planning accounting paused before review', () => {
  it('keeps the original job ceiling and exact settled planner debit without creating worker authority', () => {
    const budget = settleLeadOverheadCost(booked(), 'planner-attempt', 2).budget;
    const original = terms(), current = terms();
    const paused = stageLeadPlanningBudget({ terms: original, ledger: budget }, current, 12);
    expect(paused).toEqual({
      state: 'paused-before-plan-approval', terms: original,
      accounting: { state: 'settled', reservedMicros: 3, actualMicros: 2, remainingJobMicros: 5 },
    });
    expect(stage(budget)).toEqual(paused); // observation never rebooks the charge
    expect(budget.taskCapsMicros.size).toBe(0);
    expect(budget.attempts.size).toBe(0);
    expect(reserveLeadCost(budget, 'worker-one', 'worker-attempt', 5)).toMatchObject({ status: 'paused', reason: 'unknown-task' });
    original.source.folder = '/changed';
    current.epoch = 'changed';
    expect(paused!.terms.source.folder).toBe('/fixture');
    expect(paused!.terms.epoch).toBe('epoch-one');
    expect(Object.isFrozen(paused!.terms.source)).toBe(true);
    expect(Object.isFrozen(paused!.accounting)).toBe(true);
  });

  it('carries pending and uncertain reservations without making either a settled debit', () => {
    const budget = booked();
    expect(stage(budget)?.accounting).toEqual({ state: 'held', reservedMicros: 3, reason: 'reservation-pending' });
    expect(stage(settleLeadOverheadCost(budget, 'planner-attempt', null).budget)?.accounting)
      .toEqual({ state: 'held', reservedMicros: 3, reason: 'usage-unknown' });
    const verifiedFree = settleLeadOverheadCost(reserveLeadOverhead(initial(), 'planner-attempt', 0).budget, 'planner-attempt', 0).budget;
    expect(stage(verifiedFree)?.accounting).toEqual({ state: 'settled', reservedMicros: 0, actualMicros: 0, remainingJobMicros: 7 });
  });

  it('does not present an over-quote or a contradictory receipt as settled headroom', () => {
    const budget = booked();
    const over = settleLeadOverheadCost(budget, 'planner-attempt', 4).budget;
    const paid = settleLeadOverheadCost(budget, 'planner-attempt', 2).budget;
    const conflict = settleLeadOverheadCost(paid, 'planner-attempt', 1).budget;
    for (const ledger of [over, conflict]) {
      expect(stage(ledger)?.accounting).toEqual({ state: 'held', reservedMicros: 3, reason: 'incident' });
    }
  });

  it('rejects altered job, epoch, exact pin, attempt, time window and caps', () => {
    const original = terms(), source = original.source, planning = { terms: original, ledger: booked() };
    for (const difference of [{ job: 'other' }, { epoch: 'other' }, { attemptId: 'other' },
      { source: { ...source, commit: 'b'.repeat(40) } }, { source: { ...source, folder: '/sibling' } },
      { source: { ...source, workspaceId: 'other' } }, { startedAt: 9 }, { deadline: 101 },
      { jobCapMicros: 8 }, { planningCapMicros: 2 }]) {
      expect(stageLeadPlanningBudget(planning, { ...original, ...difference }, 12)).toBeUndefined();
    }
    for (const time of [9, 100, NaN]) expect(stageLeadPlanningBudget(planning, original, time)).toBeUndefined();
  });

  it('holds on missing, foreign, extra or out-of-terms accounting instead of replacing the original ledger', () => {
    const other = reserveLeadOverhead(initial(), 'foreign', 3).budget;
    const extra = reserveLeadOverhead(booked(), 'another-overhead', 2).budget;
    const historicalOverCap = settleLeadOverheadCost(reserveLeadOverhead(initial(), 'planner-attempt', 4).budget, 'planner-attempt', 1).budget;
    const wrongCeiling = reserveLeadOverhead(newLeadBudget(8, new Map()), 'planner-attempt', 3).budget;
    const workerCapsInstalled = reserveLeadOverhead(newLeadBudget(7, new Map([['worker-one', 4]])), 'planner-attempt', 3).budget;
    for (const budget of [initial(), other, extra, historicalOverCap, wrongCeiling, workerCapsInstalled]) {
      expect(stage(budget)).toBeUndefined();
    }
  });
});
