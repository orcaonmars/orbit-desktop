import { newLeadBudget, reserveLeadCost, settleLeadCost, type LeadBudget } from './lead-budget';
import { reduceLeadRun, type LeadEvent, type LeadRun } from './lead-reducer';

type AttemptContext = Readonly<{ job: string; revision: number; task: number; attempt: number; attemptId: string }>;
type TimedAttempt = AttemptContext & Readonly<{ now: number }>;
type Control = Extract<LeadEvent, { type: 'stop' | 'tick' | 'review' | 'retry' }>;

export type LeadCoordinator = Readonly<{
  run: LeadRun;
  budget: LeadBudget;
  taskIds: readonly string[];
  bindings: ReadonlyMap<string, AttemptContext>;
}>;

type Reserve = { status: 'reserved'; state: LeadCoordinator; intent: AttemptContext };
type Held = { status: 'held'; state: LeadCoordinator; reason:
  'ineligible' | Extract<ReturnType<typeof reserveLeadCost>, { status: 'paused' }>['reason'] };

/** The host supplies identities/caps for an already approved immutable plan, not provider or renderer input. */
export function createLeadCoordinator(
  run: LeadRun, capMicros: number, taskCaps: readonly { id: string; capMicros: number }[],
): LeadCoordinator | undefined {
  const taskIds = taskCaps.map(task => task.id);
  if (run.phase !== 'running' || run.tasks.some(task => task.phase !== 'pending' || task.number !== 0) ||
      taskIds.length !== run.tasks.length || new Set(taskIds).size !== taskIds.length) return;
  const budget = newLeadBudget(capMicros, new Map(taskCaps.map(task => [task.id, task.capMicros])));
  return { run, budget, taskIds, bindings: new Map() };
}

export function advanceLeadCoordinator(state: LeadCoordinator, event: Control): LeadCoordinator {
  const run = reduceLeadRun(state.run, event);
  return run === state.run ? state : { ...state, run };
}

/** Proposal only. No execution API. A future host must atomically persist state and intent before acting. */
export function proposeLeadAttempt(state: LeadCoordinator, input: TimedAttempt & {
  quoteMicros: number | null;
}): Reserve | Held {
  const { job, revision, task, attempt, attemptId, now, quoteMicros } = input;
  const tick = advanceLeadCoordinator(state, { type: 'tick', job, revision, now });
  const run = reduceLeadRun(tick.run, { type: 'begin', job, revision, task, attempt, now });
  const taskId = tick.taskIds[task - 1];
  if (!taskId || run === tick.run || run.tasks[task - 1]?.phase !== 'running') {
    return { status: 'held', state: tick, reason: 'ineligible' };
  }
  const reserve = reserveLeadCost(tick.budget, taskId, attemptId, quoteMicros);
  if (reserve.status === 'paused') return { status: 'held', state: tick, reason: reserve.reason };
  const intent = { job, revision, task, attempt, attemptId };
  const bindings = new Map(tick.bindings);
  // Keep the attribution private and independent of the intent the caller receives.
  bindings.set(attemptId, Object.freeze({ ...intent }));
  return { status: 'reserved', state: { ...tick, run, budget: reserve.budget, bindings }, intent };
}

/**
 * Record host-attested usage even after Stop/deadline. processedAt is the host's
 * processing clock, not a timestamp supplied by the provider. A delayed receipt
 * can settle accounting but cannot apply a result older than the projection.
 */
export function recordLeadReceipt(state: LeadCoordinator, input: AttemptContext & {
  processedAt: number; actualMicros: number | null; ok: boolean;
}): LeadCoordinator {
  const { job, revision, task, attempt, attemptId, processedAt, actualMicros, ok } = input;
  const now = processedAt;
  const bound = state.bindings.get(attemptId);
  if (job !== state.run.job || !bound || bound.job !== job || bound.revision !== revision || bound.task !== task ||
      bound.attempt !== attempt || !Number.isSafeInteger(now) || now < 0) return state;
  const tick = advanceLeadCoordinator(state, { type: 'tick', job, revision: state.run.revision, now });
  const settlement = settleLeadCost(tick.budget, attemptId, actualMicros);
  // A repeated receipt may still reveal an accounting incident, but cannot publish a result again.
  const wasSettled = tick.budget.attempts.get(attemptId)?.state === 'settled';
  const canProject = settlement.status === 'settled' && !wasSettled &&
    !settlement.budget.attempts.get(attemptId)?.incident && settlement.budget.incident?.attemptId !== attemptId;
  const run = canProject
    ? reduceLeadRun(tick.run, { type: 'settle', job, revision, task, attempt, now, ok })
    : tick.run;
  if (run === tick.run && settlement.budget === tick.budget) return tick;
  return { ...tick, run, budget: settlement.budget };
}
