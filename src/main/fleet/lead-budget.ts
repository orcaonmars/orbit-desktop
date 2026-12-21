/**
 * Pure accounting for Fleet lead attempts. Amounts are whole millionths of a US dollar.
 * This module never dispatches, authorizes an edit or decides whether to resume a job.
 */

const whole = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const identifier = (id: string) => typeof id === 'string' && /^[a-z0-9_-]{1,128}$/i.test(id);

type Incident = Readonly<{ reason: 'over-quote' | 'receipt-conflict'; attemptId: string; reportedMicros: number }>;
type Booking = Readonly<{ reservedMicros: number; incident?: Incident } & (
  { state: 'reserved' | 'uncertain' } | { state: 'settled'; actualMicros: number }
)>;
type Attempt = Booking & Readonly<{ taskId: string }>;
type OverheadEntry = readonly [attemptId: string, booking: Booking];

export interface LeadBudget {
  readonly jobCapMicros: number;
  readonly taskCapsMicros: ReadonlyMap<string, number>;
  readonly attempts: ReadonlyMap<string, Attempt>;
  // Absent for worker-only budgets; entries stay data if the budget is copied as JSON.
  readonly overhead?: readonly OverheadEntry[];
  readonly incident?: Incident;
}

type PauseReason = 'unknown-task' | 'invalid-attempt' | 'duplicate-attempt' | 'unknown-price' |
  'job-cap' | 'task-cap' | 'unsettled-cost' | Incident['reason'];
type Pause = { status: 'paused'; reason: PauseReason; budget: LeadBudget };
type Reserved = { status: 'reserved'; budget: LeadBudget };
type Settled = { status: 'settled'; budget: LeadBudget };

export function newLeadBudget(jobCapMicros: number, taskCapsMicros: ReadonlyMap<string, number>): LeadBudget {
  if (!whole(jobCapMicros) || Array.from(taskCapsMicros).some(([id, cap]) => !identifier(id) || !whole(cap))) {
    throw new Error('Invalid Fleet lead budget');
  }
  return { jobCapMicros, taskCapsMicros: new Map(taskCapsMicros), attempts: new Map() };
}

const bookedCost = (booking: Booking) => booking.state === 'settled' ? booking.actualMicros : booking.reservedMicros;

export function remainingLeadBudget(budget: LeadBudget, taskId: string) {
  if (!budget.taskCapsMicros.has(taskId)) return;
  return balances(budget, taskId);
}

function balances(budget: LeadBudget, taskId?: string) {
  if (budget.incident) return { jobMicros: 0, taskMicros: 0 };
  let jobMicros = budget.jobCapMicros;
  let taskMicros = taskId === undefined ? 0 : budget.taskCapsMicros.get(taskId)!;
  for (const attempt of budget.attempts.values()) {
    const booked = bookedCost(attempt);
    jobMicros -= booked;
    if (attempt.taskId === taskId) taskMicros -= booked;
  }
  for (const [, booking] of budget.overhead ?? []) jobMicros -= bookedCost(booking);
  return { jobMicros, taskMicros };
}

const pause = (budget: LeadBudget, reason: PauseReason): Pause => ({ status: 'paused', reason, budget });

function withBooking(budget: LeadBudget, attemptId: string, booking: Booking, taskId?: string): LeadBudget {
  if (taskId !== undefined) {
    const attempts = new Map(budget.attempts);
    attempts.set(attemptId, { taskId, ...booking });
    return { ...budget, attempts };
  }
  const overhead = [...(budget.overhead ?? [])];
  const index = overhead.findIndex(([id]) => id === attemptId);
  if (index === -1) overhead.push([attemptId, booking]);
  else overhead[index] = [attemptId, booking];
  return { ...budget, overhead };
}

const leadBooking = (budget: LeadBudget, attemptId: string) => budget.overhead?.find(([id]) => id === attemptId)?.[1];

/**
 * Book a verified worst-case quote once, before dispatch. A caller must commit the
 * returned budget before dispatching; a duplicate is never a second permit.
 * An explicit zero is a known-free quote, not a fallback for unknown prices.
 */
export function reserveLeadCost(
  budget: LeadBudget, taskId: string, attemptId: string, quoteMicros: number | null | undefined,
): Reserved | Pause {
  return reserveBooking(budget, attemptId, quoteMicros, { taskId });
}

/** Book host-verified lead work against this job only; the ledger grants no dispatch authority. */
export function reserveLeadOverhead(
  budget: LeadBudget, attemptId: string, quoteMicros: number | null | undefined,
): Reserved | Pause {
  return reserveBooking(budget, attemptId, quoteMicros, 'overhead');
}

function hasUncertain(bookings: Iterable<Booking>) {
  for (const booking of bookings) if (booking.state === 'uncertain') return true;
  return false;
}

function reserveBooking(
  budget: LeadBudget, attemptId: string, quoteMicros: number | null | undefined, scope: 'overhead' | { taskId: string },
): Reserved | Pause {
  if (budget.incident) return pause(budget, budget.incident.reason);
  if (!identifier(attemptId)) return pause(budget, 'invalid-attempt');
  if (budget.attempts.has(attemptId) || leadBooking(budget, attemptId)) return pause(budget, 'duplicate-attempt');
  if (scope !== 'overhead' && !budget.taskCapsMicros.has(scope.taskId)) return pause(budget, 'unknown-task');
  if (!whole(quoteMicros)) return pause(budget, 'unknown-price');
  if (hasUncertain(budget.attempts.values()) || budget.overhead?.some(([, booking]) => booking.state === 'uncertain')) {
    return pause(budget, 'unsettled-cost');
  }
  const taskId = scope === 'overhead' ? undefined : scope.taskId;
  const remaining = balances(budget, taskId);
  if (quoteMicros > remaining.jobMicros) return pause(budget, 'job-cap');
  if (taskId !== undefined && quoteMicros > remaining.taskMicros) return pause(budget, 'task-cap');
  return { status: 'reserved', budget: withBooking(budget, attemptId, {
    reservedMicros: quoteMicros, state: 'reserved',
  }, taskId) };
}

/**
 * Only use authoritative usage for this attempt. Missing usage holds the original
 * reservation and pauses new attempts. There is no general release-on-error path:
 * zero is a receipt for verified zero spend, not a guess after cancellation.
 */
export function settleLeadCost(
  budget: LeadBudget, attemptId: string, actualMicros: number | null | undefined,
): Settled | Pause {
  const attempt = budget.attempts.get(attemptId);
  return attempt ? settleBooking(budget, attemptId, actualMicros, attempt, attempt.taskId)
    : pause(budget, 'invalid-attempt');
}

/** Settle only a previously booked lead operation using a host-attested receipt. */
export function settleLeadOverheadCost(
  budget: LeadBudget, attemptId: string, actualMicros: number | null | undefined,
): Settled | Pause {
  const booking = leadBooking(budget, attemptId);
  return booking ? settleBooking(budget, attemptId, actualMicros, booking) : pause(budget, 'invalid-attempt');
}

function settleBooking(
  budget: LeadBudget, attemptId: string, actualMicros: number | null | undefined, attempt: Booking, taskId?: string,
): Settled | Pause {
  // Continue accounting for already-dispatched siblings even while a job is frozen.
  if (attempt.state === 'settled' && (!whole(actualMicros) || actualMicros === attempt.actualMicros)) {
    return { status: 'settled', budget };
  }
  // A later number is not a reconciliation of this attempt's conflicting evidence.
  if (attempt.incident) return pause(budget, attempt.incident.reason);
  if (!whole(actualMicros)) {
    return pause(attempt.state === 'uncertain' ? budget : withBooking(budget, attemptId, {
      ...attempt, state: 'uncertain',
    }, taskId), 'unsettled-cost');
  }
  if (attempt.state === 'settled' || actualMicros > attempt.reservedMicros) {
    // The quote's guarantee failed, or the receipts disagree. Keep the evidence,
    // fail closed, and do not pretend that a larger provider bill was prevented.
    const reason = attempt.state === 'settled' ? 'receipt-conflict' : 'over-quote';
    // Retain one incident per already-booked attempt; keep the first as the job-wide latch.
    const incident: Incident = Object.freeze({ reason, attemptId, reportedMicros: actualMicros });
    return pause({ ...withBooking(budget, attemptId, { ...attempt, incident }, taskId),
      incident: budget.incident ?? incident }, reason);
  }
  return { status: 'settled', budget: withBooking(budget, attemptId, {
    ...attempt, state: 'settled', actualMicros,
  }, taskId) };
}
