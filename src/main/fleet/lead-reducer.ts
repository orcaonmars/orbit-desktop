import { planLimits, planProblem, type FleetPlan } from '../../fleet-plan';

type Phase = 'awaiting-plan' | 'running' | 'stopped' | 'expired' | 'awaiting-final-review';
type TaskPhase = 'pending' | 'running' | 'succeeded' | 'failed' | 'reviewed';
type Attempt = Readonly<{ phase: TaskPhase; number: number }>;
type Decision = Readonly<{
  seq: number; revision: number; now: number; task?: number; attempt?: number;
  reason: 'plan-revised' | 'plan-approved' | 'attempt-started' | 'attempt-succeeded' | 'attempt-failed' |
    'result-accepted' | 'result-rejected' | 'retry-requested' | 'stop-requested' | 'deadline-reached';
}>;
type Snapshot = Readonly<Omit<FleetPlan, 'tasks'> & {
  tasks: readonly Readonly<Omit<FleetPlan['tasks'][number], 'after'> & { after: readonly number[] }>[];
}>;

export type LeadRun = Readonly<{
  job: string; revision: number; phase: Phase; plan: Snapshot; now: number; deadline: number;
  tasks: readonly Attempt[]; log: readonly Decision[];
}>;

type Context = Readonly<{ job: string; revision: number; now: number }>;
type TaskAttempt = { task: number; attempt: number };
export type LeadEvent = Context & (
  | { type: 'revise'; plan: FleetPlan }
  | { type: 'approve-plan' }
  | ({ type: 'begin' } & TaskAttempt)
  | ({ type: 'settle'; ok: boolean } & TaskAttempt)
  | ({ type: 'review'; accepted: boolean } & TaskAttempt)
  | ({ type: 'retry' } & TaskAttempt)
  | { type: 'stop' | 'tick' }
);

const validTime = (value: number) => Number.isSafeInteger(value) && value >= 0;
const snapshot = ({ goal, folder, parallel, turns, minutes, tasks }: FleetPlan): Snapshot => ({
  goal, folder, parallel, turns, minutes,
  tasks: tasks.map(({ name, scope, after }) => ({ name, scope, after: [...after] })),
});
const pendingParts = (plan: FleetPlan): Attempt[] => plan.tasks.map(() => ({
  phase: 'pending', number: 0,
}));

/** State only. No deadlines are armed, no worker is launched and no write is authorized here. */
export function createLeadRun(input: {
  job: string; plan: FleetPlan; now: number; deadline: number;
}): LeadRun | undefined {
  const { job, plan, now, deadline } = input;
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(job) || !validTime(now) || !validTime(deadline) || deadline <= now ||
      planProblem(plan, planLimits.parallel)) return;
  return { job, revision: 1, phase: 'awaiting-plan', plan: snapshot(plan), now, deadline,
    tasks: pendingParts(plan), log: [] };
}

/** Only project coordinator-admitted events and an authenticated host clock. Lexical plan validation is not a filesystem check. */
export function reduceLeadRun(run: LeadRun, event: LeadEvent): LeadRun {
  if (event.job !== run.job || event.revision !== run.revision || !validTime(event.now) || event.now < run.now) return run;
  if (run.phase === 'stopped' || run.phase === 'expired' || run.phase === 'awaiting-final-review') return run;

  const changed = (reason: Decision['reason'], patch: Partial<LeadRun> = {}, task?: TaskAttempt): LeadRun => {
    const revision = patch.revision ?? run.revision;
    const entry: Decision = { seq: (run.log.at(-1)?.seq ?? 0) + 1, revision, now: event.now, reason,
      ...(task ? { task: task.task, attempt: task.attempt } : {}) };
    return { ...run, ...patch, now: event.now, log: [...run.log.slice(-63), entry] };
  };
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
    if (run.phase !== 'running' || attempt.phase !== 'pending' || event.attempt !== attempt.number + 1 ||
        run.tasks.filter(task => task.phase === 'running').length >= run.plan.parallel ||
        !run.plan.tasks[event.task - 1].after.every(task => run.tasks[task - 1].phase === 'reviewed')) return run;
    return changed('attempt-started', { tasks: replace({ phase: 'running', number: event.attempt }) }, event);
  }

  if (event.attempt !== attempt.number) return run;
  if (event.type === 'settle' && attempt.phase === 'running') {
    return changed(event.ok ? 'attempt-succeeded' : 'attempt-failed', {
      tasks: replace({ phase: event.ok ? 'succeeded' : 'failed' }),
    }, event);
  }

  if (event.type === 'review' && attempt.phase === 'succeeded') {
    const tasks = replace({ phase: event.accepted ? 'reviewed' : 'failed' });
    const phase = tasks.every(task => task.phase === 'reviewed') ? 'awaiting-final-review' : run.phase;
    return changed(event.accepted ? 'result-accepted' : 'result-rejected', { tasks, phase }, event);
  }
  // Exactly one retry in the same approved scope. The projection cannot alter recorded spend.
  if (event.type === 'retry' && attempt.phase === 'failed' && attempt.number === 1) {
    return changed('retry-requested', { tasks: replace({ phase: 'pending' }) }, event);
  }
  return run;
}
