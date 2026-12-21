import type { GoalPin } from './goal-review';
import type { LeadBudget } from './lead-budget';

type PlanningTerms = Readonly<{
  job: string;
  epoch: string;
  source: Readonly<GoalPin>;
  attemptId: string;
  startedAt: number;
  deadline: number;
  jobCapMicros: number;
  planningCapMicros: number;
}>;

type LivePlanningAccounting = Readonly<{ terms: PlanningTerms; ledger: LeadBudget }>;

type PlanningAccounting =
  | Readonly<{ state: 'settled'; reservedMicros: number; actualMicros: number; remainingJobMicros: number }>
  | Readonly<{ state: 'held'; reservedMicros: number; reason: 'reservation-pending' | 'usage-unknown' | 'incident' }>;

export type PausedLeadPlanning = Readonly<{
  state: 'paused-before-plan-approval';
  terms: PlanningTerms;
  accounting: PlanningAccounting;
}>;

const whole = (value: number) => Number.isSafeInteger(value) && value >= 0;

// Copy only known fields, including the workspace pin. A later mutation of either
// live host view cannot silently change what this snapshot describes.
function copyTerms({ job, epoch, source, attemptId, startedAt, deadline, jobCapMicros, planningCapMicros }: PlanningTerms) {
  const { folder, workspaceId, commit } = source;
  return Object.freeze({ job, epoch, source: Object.freeze({ folder, workspaceId, commit }), attemptId,
    startedAt, deadline, jobCapMicros, planningCapMicros });
}

/**
 * Account for the one planner booking while the host stages a plan for review.
 * The trusted host owns the original terms and ledger together. Neither input
 * is renderer data or restored history. This does not validate or approve
 * a plan, install task caps, return a ledger or authorize work. A later host must
 * recheck its live binding and original ledger when consuming a fresh PC review.
 */
export function stageLeadPlanningBudget(
  original: LivePlanningAccounting, current: PlanningTerms, now: number,
): PausedLeadPlanning | undefined {
  const terms = copyTerms(original.terms), live = copyTerms(current), budget = original.ledger;
  if (!terms.job || !terms.epoch || !terms.attemptId || !terms.source.folder || !terms.source.workspaceId ||
      !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(terms.source.commit) ||
      terms.job !== live.job || terms.epoch !== live.epoch || terms.attemptId !== live.attemptId ||
      terms.source.folder !== live.source.folder || terms.source.workspaceId !== live.source.workspaceId ||
      terms.source.commit !== live.source.commit || terms.startedAt !== live.startedAt || terms.deadline !== live.deadline ||
      terms.jobCapMicros !== live.jobCapMicros || terms.planningCapMicros !== live.planningCapMicros ||
      !whole(now) || !whole(terms.startedAt) || !whole(terms.deadline) || now < terms.startedAt || now >= terms.deadline ||
      !whole(terms.jobCapMicros) || !whole(terms.planningCapMicros) || terms.planningCapMicros > terms.jobCapMicros ||
      budget.jobCapMicros !== terms.jobCapMicros || budget.attempts.size || budget.taskCapsMicros.size ||
      budget.overhead?.length !== 1) return;

  // An absent row is not a free call; another or additional row is not this
  // initial one-booking handoff. Never drop rows to make a snapshot fit.
  const [attemptId, booking] = budget.overhead[0];
  const { reservedMicros } = booking;
  if (attemptId !== terms.attemptId || !whole(reservedMicros) || reservedMicros > terms.planningCapMicros) return;

  let accounting: PlanningAccounting;
  if (budget.incident || booking.incident) accounting = { state: 'held', reservedMicros, reason: 'incident' };
  else if (booking.state === 'reserved') accounting = { state: 'held', reservedMicros, reason: 'reservation-pending' };
  else if (booking.state === 'uncertain') accounting = { state: 'held', reservedMicros, reason: 'usage-unknown' };
  else if (booking.state === 'settled' && whole(booking.actualMicros) && booking.actualMicros <= reservedMicros) {
    accounting = { state: 'settled', reservedMicros, actualMicros: booking.actualMicros,
      remainingJobMicros: terms.jobCapMicros - booking.actualMicros };
  } else return;

  return Object.freeze({ state: 'paused-before-plan-approval', terms, accounting: Object.freeze(accounting) });
}
