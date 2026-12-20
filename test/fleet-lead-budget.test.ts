import { describe, expect, it } from 'vitest';
import { newLeadBudget, remainingLeadBudget, reserveLeadCost, settleLeadCost } from '../src/main/fleet/lead-budget';

const fresh = () => newLeadBudget(100, new Map([['a', 60], ['b', 75]]));

describe('Fleet lead cost ledger', () => {
  it('copies and validates caps with safe, nonnegative whole USD micro-units', () => {
    const caps = new Map([['a', 12]]);
    const budget = newLeadBudget(20, caps);
    caps.set('a', 999);
    expect(remainingLeadBudget(budget, 'a')).toEqual({ jobMicros: 20, taskMicros: 12 });
    for (const bad of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => newLeadBudget(bad, caps)).toThrow();
      expect(() => newLeadBudget(20, new Map([['a', bad]]))).toThrow();
    }
    expect(() => newLeadBudget(20, new Map([['../a', 12]]))).toThrow();
  });

  it('fails closed for unusable inputs and distinguishes verified free work', () => {
    const budget = newLeadBudget(0, new Map([['a', 0]]));
    for (const bad of [undefined, null, -1, NaN, Infinity, 0.01]) {
      expect(reserveLeadCost(budget, 'a', 'one', bad)).toEqual({ status: 'paused', reason: 'unknown-price', budget });
    }
    expect(reserveLeadCost(budget, 'b', 'one', 0)).toMatchObject({ status: 'paused', reason: 'unknown-task' });
    expect(reserveLeadCost(budget, 'a', '', 0)).toMatchObject({ status: 'paused', reason: 'invalid-attempt' });
    expect(reserveLeadCost(budget, 'a', 'one', 1)).toMatchObject({ status: 'paused', reason: 'job-cap' });
    expect(reserveLeadCost(budget, 'a', 'one', 0)).toMatchObject({ status: 'reserved' });
    expect(budget.attempts.size).toBe(0);
  });

  it('books in-flight attempts against both caps before any result arrives', () => {
    const initial = fresh();
    const first = reserveLeadCost(initial, 'a', 'one', 50);
    expect(first.status).toBe('reserved');
    expect(remainingLeadBudget(first.budget, 'a')).toEqual({ jobMicros: 50, taskMicros: 10 });
    expect(reserveLeadCost(first.budget, 'a', 'two', 11)).toMatchObject({ status: 'paused', reason: 'task-cap' });
    expect(reserveLeadCost(first.budget, 'b', 'two', 51)).toMatchObject({ status: 'paused', reason: 'job-cap' });
    const second = reserveLeadCost(first.budget, 'b', 'two', 50);
    expect(second.status).toBe('reserved');
    expect(remainingLeadBudget(second.budget, 'b')).toEqual({ jobMicros: 0, taskMicros: 25 });
    expect(reserveLeadCost(second.budget, 'b', 'three', 1)).toMatchObject({ status: 'paused', reason: 'job-cap' });
    expect(remainingLeadBudget(initial, 'a')).toEqual({ jobMicros: 100, taskMicros: 60 });
  });

  it('does not issue multiple permits for an attempt or allow reusing it for another task', () => {
    const { budget } = reserveLeadCost(fresh(), 'a', 'one', 25);
    for (const task of ['a', 'b']) {
      expect(reserveLeadCost(budget, task, 'one', 25)).toEqual({ status: 'paused', reason: 'duplicate-attempt', budget });
    }
    const settled = settleLeadCost(budget, 'one', 0);
    expect(settled.status).toBe('settled');
    expect(reserveLeadCost(settled.budget, 'a', 'one', 0)).toMatchObject({ status: 'paused', reason: 'duplicate-attempt' });
    expect(reserveLeadCost(settled.budget, 'a', 'next-attempt', 60).status).toBe('reserved');
  });

  it('charges actual usage once and returns only the unspent remainder', () => {
    const { budget } = reserveLeadCost(fresh(), 'a', 'one', 55);
    const first = settleLeadCost(budget, 'one', 42);
    expect(first.status).toBe('settled');
    expect(remainingLeadBudget(first.budget, 'a')).toEqual({ jobMicros: 58, taskMicros: 18 });
    expect(remainingLeadBudget(first.budget, 'b')).toEqual({ jobMicros: 58, taskMicros: 75 });
    expect(settleLeadCost(first.budget, 'one', 42).budget).toBe(first.budget);
    expect(settleLeadCost(first.budget, 'one', undefined).budget).toBe(first.budget);
    expect(settleLeadCost(first.budget, 'other-attempt', 5)).toEqual({ status: 'paused', reason: 'invalid-attempt', budget: first.budget });
  });

  it('retains uncertain reservations, including after cancellation without a receipt', () => {
    const { budget } = reserveLeadCost(fresh(), 'a', 'one', 40);
    const uncertain = settleLeadCost(budget, 'one', null);
    expect(uncertain).toMatchObject({ status: 'paused', reason: 'unsettled-cost' });
    expect(remainingLeadBudget(uncertain.budget, 'a')).toEqual({ jobMicros: 60, taskMicros: 20 });
    expect(settleLeadCost(uncertain.budget, 'one', undefined).budget).toBe(uncertain.budget);
    expect(reserveLeadCost(uncertain.budget, 'b', 'two', 10)).toMatchObject({ status: 'paused', reason: 'unsettled-cost' });
    const reconciled = settleLeadCost(uncertain.budget, 'one', 16);
    expect(reconciled.status).toBe('settled');
    expect(remainingLeadBudget(reconciled.budget, 'a')).toEqual({ jobMicros: 84, taskMicros: 44 });
    expect(reserveLeadCost(reconciled.budget, 'b', 'two', 10).status).toBe('reserved');
  });

  it('freezes new dispatch on a provider overrun but retains evidence and settles other attempts', () => {
    const first = reserveLeadCost(fresh(), 'a', 'one', 40);
    const second = reserveLeadCost(first.budget, 'b', 'two', 25);
    const overrun = settleLeadCost(second.budget, 'one', 41);
    expect(overrun).toMatchObject({ status: 'paused', reason: 'over-quote', budget: {
      incident: { reason: 'over-quote', attemptId: 'one', reportedMicros: 41 },
    } });
    expect(remainingLeadBudget(overrun.budget, 'b')).toEqual({ jobMicros: 0, taskMicros: 0 });
    const stillFrozen = settleLeadCost(overrun.budget, 'two', 13);
    expect(stillFrozen.status).toBe('settled');
    expect(reserveLeadCost(stillFrozen.budget, 'b', 'three', 0)).toMatchObject({ status: 'paused', reason: 'over-quote' });
  });

  it('freezes on conflicting receipts instead of overwriting known usage', () => {
    const { budget } = reserveLeadCost(fresh(), 'a', 'one', 60);
    const first = settleLeadCost(budget, 'one', 20);
    const conflict = settleLeadCost(first.budget, 'one', 19);
    expect(conflict).toMatchObject({ status: 'paused', reason: 'receipt-conflict', budget: {
      incident: { reason: 'receipt-conflict', attemptId: 'one', reportedMicros: 19 },
    } });
    expect(conflict.budget.attempts.get('one')).toMatchObject({ state: 'settled', actualMicros: 20 });
    expect(reserveLeadCost(conflict.budget, 'b', 'new', 1)).toMatchObject({ status: 'paused', reason: 'receipt-conflict' });
  });

  it('does not round a booking above the largest representable cap', () => {
    const max = Number.MAX_SAFE_INTEGER;
    const budget = newLeadBudget(max, new Map([['a', max], ['b', max]]));
    const first = reserveLeadCost(budget, 'a', 'one', max - 1);
    expect(reserveLeadCost(first.budget, 'b', 'two', 2)).toMatchObject({ status: 'paused', reason: 'job-cap' });
    const final = reserveLeadCost(first.budget, 'b', 'two', 1);
    expect(final.status).toBe('reserved');
    expect(remainingLeadBudget(final.budget, 'b')).toEqual({ jobMicros: 0, taskMicros: max - 1 });
  });
});
