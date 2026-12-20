/**
 * Pure accounting for Fleet lead attempts. Amounts are whole millionths of a US dollar.
 * This module never dispatches, authorizes an edit or decides whether to resume a job.
 */

const whole = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const identifier = (id: string) => typeof id === 'string' && /^[a-z0-9_-]{1,128}$/i.test(id);

type Incident = Readonly<{ reason: 'over-quote' | 'receipt-conflict'; attemptId: string; reportedMicros: number }>;
type Attempt = Readonly<{ taskId: string; reservedMicros: number; incident?: Incident } & (
  { state: 'reserved' | 'uncertain' } | { state: 'settled'; actualMicros: number }
)>;

export interface LeadBudget {
  readonly jobCapMicros: number;
  readonly taskCapsMicros: ReadonlyMap<string, number>;
  readonly attempts: ReadonlyMap<string, Attempt>;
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

export function remainingLeadBudget(budget: LeadBudget, taskId: string) {
  const cap = budget.taskCapsMicros.get(taskId);
  if (cap === undefined) return;
  if (budget.incident) return { jobMicros: 0, taskMicros: 0 };
  let jobMicros = budget.jobCapMicros;
  let taskMicros = cap;
  for (const attempt of budget.attempts.values()) {
    const booked = attempt.state === 'settled' ? attempt.actualMicros : attempt.reservedMicros;
    jobMicros -= booked;
    if (attempt.taskId === taskId) taskMicros -= booked;
  }
  return { jobMicros, taskMicros };
}

const pause = (budget: LeadBudget, reason: PauseReason): Pause => ({ status: 'paused', reason, budget });

function withAttempt(budget: LeadBudget, attemptId: string, attempt: Attempt): LeadBudget {
  const attempts = new Map(budget.attempts);
  attempts.set(attemptId, attempt);
  return { ...budget, attempts };
}

/**
 * Book a verified worst-case quote once, before dispatch. A caller must commit the
 * returned budget before dispatching; a duplicate is never a second permit.
 * An explicit zero is a known-free quote, not a fallback for unknown prices.
 */
export function reserveLeadCost(
  budget: LeadBudget, taskId: string, attemptId: string, quoteMicros: number | null | undefined,
): Reserved | Pause {
  if (budget.incident) return pause(budget, budget.incident.reason);
  if (!identifier(attemptId)) return pause(budget, 'invalid-attempt');
  if (budget.attempts.has(attemptId)) return pause(budget, 'duplicate-attempt');
  const remaining = remainingLeadBudget(budget, taskId);
  if (!remaining) return pause(budget, 'unknown-task');
  if (!whole(quoteMicros)) return pause(budget, 'unknown-price');
  if (Array.from(budget.attempts.values()).some(attempt => attempt.state === 'uncertain')) {
    return pause(budget, 'unsettled-cost');
  }
  if (quoteMicros > remaining.jobMicros) return pause(budget, 'job-cap');
  if (quoteMicros > remaining.taskMicros) return pause(budget, 'task-cap');
  return { status: 'reserved', budget: withAttempt(budget, attemptId, {
    taskId, reservedMicros: quoteMicros, state: 'reserved',
  }) };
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
  if (!attempt) return pause(budget, 'invalid-attempt');
  // Continue accounting for already-dispatched siblings even while a job is frozen.
  if (attempt.state === 'settled' && (!whole(actualMicros) || actualMicros === attempt.actualMicros)) {
    return { status: 'settled', budget };
  }
  // A later number is not a reconciliation of this attempt's conflicting evidence.
  if (attempt.incident) return pause(budget, attempt.incident.reason);
  if (!whole(actualMicros)) {
    return pause(attempt.state === 'uncertain' ? budget : withAttempt(budget, attemptId, {
      ...attempt, state: 'uncertain',
    }), 'unsettled-cost');
  }
  if (attempt.state === 'settled' || actualMicros > attempt.reservedMicros) {
    // The quote's guarantee failed, or the receipts disagree. Keep the evidence,
    // fail closed, and do not pretend that a larger provider bill was prevented.
    const reason = attempt.state === 'settled' ? 'receipt-conflict' : 'over-quote';
    // Retain one incident per already-booked attempt; keep the first as the job-wide latch.
    const incident: Incident = Object.freeze({ reason, attemptId, reportedMicros: actualMicros });
    return pause({ ...withAttempt(budget, attemptId, { ...attempt, incident }),
      incident: budget.incident ?? incident }, reason);
  }
  return { status: 'settled', budget: withAttempt(budget, attemptId, {
    ...attempt, state: 'settled', actualMicros,
  }) };
}
