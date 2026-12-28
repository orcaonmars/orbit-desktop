import { describe, expect, it } from 'vitest';
import {
  newLeadBudget, remainingLeadBudget, reserveLeadCost, reserveLeadOverhead, settleLeadCost, settleLeadOverheadCost,
  type LeadBudget,
} from '../src/main/fleet/lead-budget';

const fresh = () => newLeadBudget(100, new Map([['a', 60], ['b', 75]]));

describe('Fleet lead overhead in the shared job budget', () => {
  it('charges the same job exactly once in either booking order, without charging the task caps', () => {
    const book = [
      (budget: LeadBudget) => reserveLeadOverhead(budget, 'plan', 30),
      (budget: LeadBudget) => reserveLeadCost(budget, 'a', 'worker-a', 30),
      (budget: LeadBudget) => reserveLeadCost(budget, 'b', 'worker-b', 40),
    ];
    for (const order of [book, [...book].reverse()]) {
      let budget = fresh();
      for (const reserve of order) {
        const next = reserve(budget);
        expect(next.status).toBe('reserved');
        budget = next.budget;
      }
      expect(remainingLeadBudget(budget, 'a')).toEqual({ jobMicros: 0, taskMicros: 30 });
      expect(remainingLeadBudget(budget, 'b')).toEqual({ jobMicros: 0, taskMicros: 35 });
      expect(reserveLeadOverhead(budget, 'review', 1)).toMatchObject({ status: 'paused', reason: 'job-cap' });
      expect(reserveLeadCost(budget, 'a', 'retry', 1)).toMatchObject({ status: 'paused', reason: 'job-cap' });
      budget = settleLeadOverheadCost(budget, 'plan', 20).budget;
      expect(remainingLeadBudget(budget, 'a')).toEqual({ jobMicros: 10, taskMicros: 30 });
      expect(reserveLeadOverhead(budget, 'review', 10).status).toBe('reserved');
    }
  });

  it('never invents a worker task or changes existing worker bookings to hold overhead', () => {
    const { budget } = reserveLeadCost(fresh(), 'b', 'worker', 5);
    expect(budget).not.toHaveProperty('overhead');
    const withPlan = reserveLeadOverhead(budget, 'plan', 20).budget;
    expect(withPlan.attempts).toBe(budget.attempts);
    expect(JSON.stringify([...withPlan.attempts])).toBe('[["worker",{"taskId":"b","reservedMicros":5,"state":"reserved"}]]');
    expect(remainingLeadBudget(withPlan, 'a')).toEqual({ jobMicros: 75, taskMicros: 60 });
    expect(reserveLeadCost(withPlan, 'a', 'left', 60).status).toBe('reserved');
    expect(reserveLeadCost(withPlan, 'a', 'left', 61)).toMatchObject({ status: 'paused', reason: 'task-cap' });
    expect(reserveLeadCost(withPlan, undefined as unknown as string, 'left', 1))
      .toEqual({ status: 'paused', reason: 'unknown-task', budget: withPlan });
    expect(remainingLeadBudget(withPlan, 'plan')).toBeUndefined();
  });

  it('uses one attempt identity space but refuses settlement through the other lane', () => {
    const first = reserveLeadOverhead(fresh(), 'plan', 20);
    const { budget } = reserveLeadCost(first.budget, 'a', 'worker', 30);
    expect(reserveLeadCost(budget, 'a', 'plan', 0)).toEqual({ status: 'paused', reason: 'duplicate-attempt', budget });
    expect(reserveLeadOverhead(budget, 'worker', 0)).toEqual({ status: 'paused', reason: 'duplicate-attempt', budget });
    expect(settleLeadCost(budget, 'plan', 0)).toEqual({ status: 'paused', reason: 'invalid-attempt', budget });
    expect(settleLeadOverheadCost(budget, 'worker', 0)).toEqual({ status: 'paused', reason: 'invalid-attempt', budget });
  });

  it('keeps an uncertain overhead booking and holds both lanes until a matching receipt', () => {
    const first = reserveLeadOverhead(fresh(), 'plan', 40);
    const unknown = settleLeadOverheadCost(first.budget, 'plan', null);
    expect(unknown).toMatchObject({ status: 'paused', reason: 'unsettled-cost' });
    expect(remainingLeadBudget(unknown.budget, 'a')).toEqual({ jobMicros: 60, taskMicros: 60 });
    expect(reserveLeadCost(unknown.budget, 'a', 'worker', 0)).toMatchObject({ status: 'paused', reason: 'unsettled-cost' });
    expect(reserveLeadOverhead(unknown.budget, 'review', 0)).toMatchObject({ status: 'paused', reason: 'unsettled-cost' });
    const settled = settleLeadOverheadCost(unknown.budget, 'plan', 15);
    expect(remainingLeadBudget(settled.budget, 'a')).toEqual({ jobMicros: 85, taskMicros: 60 });
    expect(settleLeadOverheadCost(settled.budget, 'plan', 15).budget).toBe(settled.budget);
    const worker = reserveLeadCost(settled.budget, 'a', 'worker', 10);
    const unavailable = settleLeadCost(worker.budget, 'worker', undefined);
    expect(reserveLeadOverhead(unavailable.budget, 'review', 0)).toMatchObject({ status: 'paused', reason: 'unsettled-cost' });
  });

  it('retains a lead overrun and conflicting receipt while still settling booked siblings', () => {
    const plan = reserveLeadOverhead(fresh(), 'plan', 30);
    const worker = reserveLeadCost(plan.budget, 'a', 'worker', 40);
    const review = reserveLeadOverhead(worker.budget, 'review', 10);
    const first = settleLeadOverheadCost(review.budget, 'plan', 31);
    expect(first).toMatchObject({ status: 'paused', reason: 'over-quote' });
    const settled = settleLeadOverheadCost(first.budget, 'review', 8);
    const conflict = settleLeadOverheadCost(settled.budget, 'review', 7);
    expect(conflict).toMatchObject({ status: 'paused', reason: 'receipt-conflict' });
    expect(conflict.budget.overhead?.find(([id]) => id === 'review')?.[1]).toMatchObject({ state: 'settled', actualMicros: 8,
      incident: { reason: 'receipt-conflict', attemptId: 'review', reportedMicros: 7 },
    });
    const sibling = settleLeadCost(conflict.budget, 'worker', 30);
    expect(sibling.status).toBe('settled');
    expect(sibling.budget.incident).toEqual({ reason: 'over-quote', attemptId: 'plan', reportedMicros: 31 });
    expect(reserveLeadCost(sibling.budget, 'a', 'retry', 0)).toMatchObject({ status: 'paused', reason: 'over-quote' });
    expect(reserveLeadOverhead(sibling.budget, 'replan', 0)).toMatchObject({ status: 'paused', reason: 'over-quote' });
  });

  it('does not lose booked amounts when lead overhead entries are copied as JSON data', () => {
    const initial = fresh();
    const booked = reserveLeadOverhead(initial, 'plan', 25).budget;
    const clone: LeadBudget = { ...initial, overhead: JSON.parse(JSON.stringify(booked.overhead)) };
    expect(remainingLeadBudget(clone, 'a')).toEqual({ jobMicros: 75, taskMicros: 60 });
    expect(settleLeadOverheadCost(clone, 'plan', 0)).toMatchObject({ status: 'settled' });
    expect(remainingLeadBudget(booked, 'a')).toEqual({ jobMicros: 75, taskMicros: 60 });
  });

  it('rejects invalid amounts and allows verified zero without rounding at the safe integer limit', () => {
    const max = Number.MAX_SAFE_INTEGER;
    const initial = newLeadBudget(max, new Map([['a', max]]));
    for (const quote of [null, undefined, -1, 0.01, NaN, Infinity, max + 1]) {
      expect(reserveLeadOverhead(initial, 'plan', quote)).toEqual({ status: 'paused', reason: 'unknown-price', budget: initial });
    }
    const plan = reserveLeadOverhead(initial, 'plan', max - 1);
    expect(reserveLeadCost(plan.budget, 'a', 'excess', 2)).toMatchObject({ status: 'paused', reason: 'job-cap' });
    const worker = reserveLeadCost(plan.budget, 'a', 'worker', 1);
    expect(remainingLeadBudget(worker.budget, 'a')).toEqual({ jobMicros: 0, taskMicros: max - 1 });
    expect(reserveLeadOverhead(worker.budget, 'free', 0).status).toBe('reserved');
    expect(reserveLeadOverhead(worker.budget, 'review', 1)).toMatchObject({ status: 'paused', reason: 'job-cap' });
  });
});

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

describe('a receipt that uses the whole quote', () => {
  it('settles exactly at the quote, and only a cent past it is an over-quote', () => {
    const reserved = reserveLeadCost(fresh(), 'a', 'worker', 40);
    expect(reserved.status).toBe('reserved');
    const exact = settleLeadCost(reserved.budget, 'worker', 40);
    expect(exact.status).toBe('settled');
    expect(exact.budget.incident).toBeUndefined();
    expect(remainingLeadBudget(exact.budget, 'a')).toEqual({ jobMicros: 60, taskMicros: 20 });
    expect(settleLeadCost(reserved.budget, 'worker', 41)).toMatchObject({ status: 'paused', reason: 'over-quote' });
  });
});
