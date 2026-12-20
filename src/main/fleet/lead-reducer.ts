import { planLimits, planProblem, type FleetPlan } from '../../fleet-plan';

type Phase = 'awaiting-plan' | 'running' | 'paused-budget' | 'stopped' | 'expired' | 'awaiting-final-review';
type TaskPhase = 'pending' | 'running' | 'succeeded' | 'failed' | 'reviewed';
type Attempt = Readonly<{ phase: TaskPhase; number: number; reservedMicros: number }>;
type Decision = Readonly<{
  seq: number; revision: number; now: number; task?: number; attempt?: number;
  reason: 'plan-revised' | 'plan-approved' | 'attempt-started' | 'attempt-succeeded' | 'attempt-failed' |
    'result-accepted' | 'result-rejected' | 'retry-requested' | 'budget-insufficient' | 'receipt-unverified' |
    'reservation-exceeded' | 'stop-requested' | 'deadline-reached';
}>;
type Snapshot = Readonly<Omit<FleetPlan, 'tasks'> & {
  tasks: readonly Readonly<Omit<FleetPlan['tasks'][number], 'after'> & { after: readonly number[] }>[];
}>;

export type LeadRun = Readonly<{
  job: string; revision: number; phase: Phase; plan: Snapshot; now: number; deadline: number;
  budgetMicros: number; spentMicros: number; tasks: readonly Attempt[]; log: readonly Decision[];
}>;

type Context = Readonly<{ job: string; revision: number; now: number }>;
type TaskAttempt = { task: number; attempt: number };
export type LeadEvent = Context & (
  | { type: 'revise'; plan: FleetPlan }
  | { type: 'approve-plan' }
  | ({ type: 'begin'; ceilingMicros: number } & TaskAttempt)
  | ({ type: 'settle'; ok: boolean; chargedMicros: number | null } & TaskAttempt)
  | ({ type: 'review'; accepted: boolean } & TaskAttempt)
  | ({ type: 'retry' } & TaskAttempt)
  | { type: 'stop' | 'tick' }
);

const validMicros = (value: number | null): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000_000;
const validTime = (value: number) => Number.isSafeInteger(value) && value >= 0;
const snapshot = ({ goal, folder, parallel, turns, minutes, tasks }: FleetPlan): Snapshot => ({
  goal, folder, parallel, turns, minutes,
  tasks: tasks.map(({ name, scope, after }) => ({ name, scope, after: [...after] })),
});
const pendingParts = (plan: FleetPlan): Attempt[] => plan.tasks.map(() => ({
  phase: 'pending', number: 0, reservedMicros: 0,
}));

/** State only. No deadlines are armed, no worker is launched and no write is authorized here. */
export function createLeadRun(input: {
  job: string; plan: FleetPlan; now: number; deadline: number; budgetMicros: number;
}): LeadRun | undefined {
  const { job, plan, now, deadline, budgetMicros } = input;
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(job) || !validTime(now) || !validTime(deadline) || deadline <= now ||
      !validMicros(budgetMicros) || planProblem(plan, planLimits.parallel)) return;
  return { job, revision: 1, phase: 'awaiting-plan', plan: snapshot(plan), now, deadline, budgetMicros,
    spentMicros: 0, tasks: pendingParts(plan), log: [] };
}

export function leadAvailableMicros(run: LeadRun): number {
  return Math.max(0, run.budgetMicros - run.spentMicros - run.tasks.reduce((n, task) => n + task.reservedMicros, 0));
}

/** Caller authenticates each event and its clock/receipt. Lexical plan validation is not a filesystem check. */
export function reduceLeadRun(run: LeadRun, event: LeadEvent): LeadRun {
  if (event.job !== run.job || event.revision !== run.revision || !validTime(event.now) || event.now < run.now) return run;
  if (run.phase === 'stopped' || run.phase === 'expired' || run.phase === 'awaiting-final-review') return run;

  const changed = (reason: Decision['reason'], patch: Partial<LeadRun> = {}, task?: TaskAttempt): LeadRun => {
    const revision = patch.revision ?? run.revision;
    const entry: Decision = { seq: (run.log.at(-1)?.seq ?? 0) + 1, revision, now: event.now, reason,
      ...(task ? { task: task.task, attempt: task.attempt } : {}) };
    return { ...run, ...patch, now: event.now, log: [...run.log.slice(-63), entry] };
  };
  // Keep unsettled reservations on a stopped or expired run. This slice never reconciles or replays work.
  if (event.now >= run.deadline) return changed('deadline-reached', { phase: 'expired' });
  if (event.type === 'tick') return event.now === run.now ? run : { ...run, now: event.now };
  if (event.type === 'stop') return changed('stop-requested', { phase: 'stopped' });

  if (run.phase === 'awaiting-plan') {
    if (event.type === 'approve-plan') return changed('plan-approved', { phase: 'running' });
    if (event.type === 'revise' && !planProblem(event.plan, planLimits.parallel)) {
      return changed('plan-revised', { plan: snapshot(event.plan), tasks: pendingParts(event.plan), revision: run.revision + 1 });
    }
    return run;
  }
  if (!('task' in event) || !Number.isSafeInteger(event.task) || event.task < 1) return run;
  const attempt = run.tasks[event.task - 1];
  if (!attempt) return run;

  const replace = (update: Partial<Attempt>): readonly Attempt[] =>
    run.tasks.map((task, index) => index === event.task - 1 ? { ...task, ...update } : task);

  if (event.type === 'begin') {
    const { ceilingMicros } = event;
    if (run.phase !== 'running' || attempt.phase !== 'pending' || event.attempt !== attempt.number + 1 ||
        !validMicros(ceilingMicros) || run.tasks.filter(task => task.phase === 'running').length >= run.plan.parallel ||
        !run.plan.tasks[event.task - 1].after.every(task => run.tasks[task - 1].phase === 'reviewed')) return run;
    if (ceilingMicros > leadAvailableMicros(run)) return changed('budget-insufficient', {}, event);
    return changed('attempt-started', { tasks: replace({ phase: 'running', number: event.attempt, reservedMicros: ceilingMicros }) }, event);
  }

  if (event.attempt !== attempt.number) return run;
  if (event.type === 'settle' && attempt.phase === 'running') {
    if (!validMicros(event.chargedMicros)) {
      return run.phase === 'paused-budget' ? run : changed('receipt-unverified', { phase: 'paused-budget' }, event);
    }
    const spentMicros = run.spentMicros + event.chargedMicros;
    const tasks = replace({ phase: event.ok ? 'succeeded' : 'failed', reservedMicros: 0 });
    if (event.chargedMicros > attempt.reservedMicros || spentMicros > run.budgetMicros) {
      return changed('reservation-exceeded', { phase: 'paused-budget', spentMicros, tasks }, event);
    }
    return changed(event.ok ? 'attempt-succeeded' : 'attempt-failed', { spentMicros, tasks }, event);
  }

  if (run.phase !== 'running') return run;
  if (event.type === 'review' && attempt.phase === 'succeeded') {
    const tasks = replace({ phase: event.accepted ? 'reviewed' : 'failed' });
    const phase = tasks.every(task => task.phase === 'reviewed') ? 'awaiting-final-review' : run.phase;
    return changed(event.accepted ? 'result-accepted' : 'result-rejected', { tasks, phase }, event);
  }
  // Exactly one retry in this first slice, in the same approved scope. It does not reclaim spent money.
  if (event.type === 'retry' && attempt.phase === 'failed' && attempt.number === 1) {
    return changed('retry-requested', { tasks: replace({ phase: 'pending' }) }, event);
  }
  return run;
}
