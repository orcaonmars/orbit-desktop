import type { LeadCoordinator } from './lead-coordinator';
import type { LeadRun } from './lead-reducer';

type TimelineDecision = 'plan-approved' | 'attempt-reserved' | 'retry-reserved' | 'worker-finished' | 'stopped';
type TimelineEntry = Readonly<{ seq: number; at: number; decision: TimelineDecision; worker?: number }>;
type WorkerStatus = 'waiting' | 'unconfirmed' | 'failed' | 'reviewed';
type WorkerRow = Readonly<{ number: number; state: WorkerStatus; attempt: number }>;

const phases = {
  'awaiting-plan': 'draft', running: 'approved', stopped: 'stopped', expired: 'stopped',
  'awaiting-final-review': 'ready-for-pc-review',
} as const satisfies Record<LeadRun['phase'], string>;
const workerStatus = {
  pending: 'waiting', running: 'unconfirmed', succeeded: 'waiting', failed: 'failed', reviewed: 'reviewed',
} as const satisfies Record<LeadRun['tasks'][number]['phase'], WorkerStatus>;
const reasons = {
  'plan-revised': undefined, 'plan-approved': 'plan-approved', 'attempt-started': 'attempt-reserved',
  'attempt-succeeded': 'worker-finished', 'attempt-failed': undefined, 'result-accepted': undefined,
  'result-rejected': undefined, 'retry-requested': undefined, 'stop-requested': 'stopped', 'deadline-reached': 'stopped',
} as const satisfies Record<LeadRun['log'][number]['reason'], TimelineDecision | undefined>;

type TimelinePhase = typeof phases[keyof typeof phases];
export type LeadTimelineProjection =
  | Readonly<{ state: 'unavailable' }>
  | Readonly<{ state: 'ready'; phase: TimelinePhase; decisions: readonly TimelineEntry[]; workers: readonly WorkerRow[] }>;

const unavailable = Object.freeze({ state: 'unavailable' } as const);
const integer = (n: unknown, min: number, max: number): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= min && n <= max;
const boundedList = (value: readonly unknown[], min: number, max: number) =>
  Array.isArray(value) && integer(value.length, min, max);

/** Pure allowlist of current desktop lead state. It is not a decoder, an authority check, or an IPC response. */
export function projectLeadTimeline(coordinator: LeadCoordinator | undefined): LeadTimelineProjection {
  const run = coordinator?.run, budget = coordinator?.budget;
  if (!run || !budget || !Object.hasOwn(phases, run.phase) ||
      !integer(run.now, 0, 8_640_000_000_000_000) || !integer(run.revision, 1, Number.MAX_SAFE_INTEGER) ||
      !boundedList(run.tasks, 2, 6) || !boundedList(run.log, 0, 64) ||
      !(budget.attempts instanceof Map) || budget.attempts.size > 12 || budget.incident) return unavailable;

  // An unknown cost is not zero and is not the same as reaching the budget cap. The display does not yet have a label for it.
  if ([...budget.attempts.values()].some(attempt => attempt?.state !== 'reserved' && attempt?.state !== 'settled')) return unavailable;

  const phase = phases[run.phase];
  const workers: WorkerRow[] = [];
  for (const [index, task] of run.tasks.entries()) {
    if (!task || !Object.hasOwn(workerStatus, task.phase) || !integer(task.number, 0, 2) ||
        (task.phase !== 'pending' && task.number === 0)) return unavailable;
    // Terminal snapshots can retain unresolved attempts for accounting. Never present them as working.
    if (phase === 'stopped' && task.phase === 'running') continue;
    workers.push(Object.freeze({ number: index + 1, state: workerStatus[task.phase], attempt: task.number }));
  }

  let seq = 0;
  const decisions: TimelineEntry[] = [];
  for (const entry of run.log) {
    if (!entry || !integer(entry.seq, seq + 1, Number.MAX_SAFE_INTEGER) || !integer(entry.now, 0, run.now) ||
        !integer(entry.revision, 1, run.revision) || !Object.hasOwn(reasons, entry.reason)) return unavailable;
    seq = entry.seq;
    if (entry.revision !== run.revision) continue;
    let decision: TimelineDecision | undefined = reasons[entry.reason];
    if (!decision) continue;
    const isWorker = decision === 'attempt-reserved' || decision === 'worker-finished';
    if (isWorker && (!integer(entry.task, 1, run.tasks.length) || !integer(entry.attempt, 1, 2))) return unavailable;
    // The reducer records begin at reservation, before any dispatch can be confirmed.
    if (decision === 'attempt-reserved' && entry.attempt === 2) decision = 'retry-reserved';
    decisions.push(Object.freeze({ seq, at: entry.now, decision, ...(isWorker ? { worker: entry.task } : {}) }));
  }
  return Object.freeze({ state: 'ready', phase, decisions: Object.freeze(decisions), workers: Object.freeze(workers) });
}
