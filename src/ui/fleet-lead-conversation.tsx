import { Icon } from './visuals';

type Phase = 'draft' | 'approved' | 'waiting-review' | 'budget-paused' | 'stopped' | 'ready-for-pc-review';
type Decision = 'plan-approved' | 'attempt-reserved' | 'retry-reserved' | 'worker-finished' | 'budget-paused' | 'stopped';
type WorkerState = 'waiting' | 'unconfirmed' | 'failed' | 'reviewed';

type Entry = Readonly<{ seq: number; at: number; decision: Decision; worker?: number }>;
type Worker = Readonly<{ number: number; state: WorkerState; attempt: number }>;

/** This presentation shape has no paths, provider logs, conversation payloads or tool output. */
export type LeadConversationView =
  | Readonly<{ state: 'loading' | 'unavailable' }>
  | Readonly<{ state: 'ready' | 'stale'; phase: Phase; decisions: readonly Entry[]; workers: readonly Worker[] }>;

export type LeadConversationLabels = Readonly<{
  locale: 'en-US' | 'zh-CN';
  heading: string; loading: string; unavailable: string; stale: string;
  timeline: string; noUpdates: string; timelineUnavailable: string; workerDetails: string; noWorkers: string; worker: string; attempt: string;
  phases: Readonly<Record<Phase, string>>;
  decisions: Readonly<Record<Decision, string>>;
  workers: Readonly<Record<WorkerState, string>>;
}>;

const count = (n: number, min: number, max: number) => Number.isSafeInteger(n) && n >= min && n <= max;
const workerNumber = (n: number) => count(n, 1, 6);

function ordered<T>(items: readonly T[], key: (item: T) => number): T[] {
  return [...new Map(items.map(item => [key(item), item])).values()].sort((a, b) => key(a) - key(b));
}

// The host supplies a bounded snapshot, not the persistent history. Reject an oversized
// snapshot rather than silently accepting the wrong end of an unordered list.
function visibleDecisions(items: readonly Entry[], labels: LeadConversationLabels): Entry[] | undefined {
  if (items.length > 256) return;
  const unique = new Map<number, Entry>();
  for (const entry of items) {
    if (!entry || !count(entry.seq, 1, Number.MAX_SAFE_INTEGER) || !count(entry.at, 0, 8_640_000_000_000_000) ||
        !Object.hasOwn(labels.decisions, entry.decision) || (entry.worker !== undefined && !workerNumber(entry.worker))) continue;
    const prior = unique.get(entry.seq);
    // Identical duplicates coalesce. A contradictory duplicate has no trustworthy order.
    if (prior && (prior.at !== entry.at || prior.decision !== entry.decision || prior.worker !== entry.worker)) return;
    unique.set(entry.seq, entry);
  }
  if (!unique.size && items.length > 0) return;
  return [...unique.values()].sort((a, b) => a.seq - b.seq).slice(-64);
}

/** Unwired presentation only. The caller supplies fixed catalog labels, not provider or chat text. */
export function FleetLeadConversation({ view, labels }: { view: LeadConversationView; labels: LeadConversationLabels }) {
  const title = <h2>{labels.heading}</h2>;
  if (!('phase' in view) || !Object.hasOwn(labels.phases, view.phase)) {
    return <section aria-label={labels.heading}>
      {title}
      <p role="status" aria-live="polite">{view.state === 'loading' ? labels.loading : labels.unavailable}</p>
    </section>;
  }

  const dates = new Intl.DateTimeFormat(labels.locale, { dateStyle: 'medium', timeStyle: 'short' });
  const numbers = new Intl.NumberFormat(labels.locale);
  const entries = visibleDecisions(view.decisions, labels);
  const workers = ordered(view.workers.slice(0, 6).filter(worker =>
    workerNumber(worker.number) && count(worker.attempt, 0, 2) && Object.hasOwn(labels.workers, worker.state)),
  worker => worker.number);

  return <section aria-label={labels.heading}>
    {title}
    <p role="status" aria-live="polite">
      {view.state === 'stale' && <>{labels.stale}{labels.locale === 'zh-CN' ? '' : ' '}</>}
      {labels.phases[view.phase]}
    </p>
    <h3>{labels.timeline}</h3>
    {entries === undefined ? <p className="fleet-note">{labels.timelineUnavailable}</p> :
      entries.length > 0 ? <ol aria-label={labels.timeline}>
        {entries.map(entry => <li key={entry.seq}>
          <time dateTime={new Date(entry.at).toISOString()}>{dates.format(entry.at)}</time>
          {' · '}{labels.decisions[entry.decision]}
          {entry.worker !== undefined && <> · {labels.worker} {numbers.format(entry.worker)}</>}
        </li>)}
      </ol> : <p className="fleet-note">{labels.noUpdates}</p>}
    {workers.length > 0 ? <div className="todo-panel">
      <details>
        <summary><Icon name="down" size={15}/><span className="todo-heading">{labels.workerDetails}</span></summary>
        <ul className="todo-list" aria-label={labels.workerDetails}>
          {workers.map(worker => <li key={worker.number} className="todo-item">
            <span>{labels.worker} {numbers.format(worker.number)} · {labels.workers[worker.state]}
              {worker.attempt > 0 && <> · {labels.attempt} {numbers.format(worker.attempt)}</>}
            </span>
          </li>)}
        </ul>
      </details>
    </div> : <p className="fleet-note">{labels.noWorkers}</p>}
  </section>;
}
