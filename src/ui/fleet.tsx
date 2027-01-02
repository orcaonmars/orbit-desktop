import * as en from './locales/en';
import { clockTime, dateLocale, message as uiText } from './locale';
import { rich, Note } from './text';
import { SpendMeter } from './spend-meter';
import { compact, localAgentNote, localFleetNote } from './fleet-notes';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { ProviderKind } from '../shared';
import { isLocalProvider, presets } from '../shared';
export { formatBudget } from '../fleet-types';
import { dayNames, formatBudget, describeRepeat, fleetLimits, type FleetAgentChoice, type FleetServer, type FleetGoalStatus, type FleetHealth, type FleetSchedule, type FleetSnapshot, type FleetTask, type ScheduleRepeat } from '../fleet-types';
import { planLimits } from '../fleet-plan';
import { Icon } from './visuals';
import { SettingsAgent } from './settings-agent';
import { moveFocus } from './keyboard';
import { useTabFade } from './motion';
import { PullRequests } from './pull-requests';
import { FleetPlanEditor, type PlanAssistantHandoff } from './fleet-plan';
import { FleetSummary } from './fleet-summary';
import { LocalStart } from './cloud-note';
import { AutonomyBadge, LeadPanel } from './fleet-lead';
import { ErrorNote, SettingLink } from './error-note';
import { showSection } from './settings-focus';
import { AccessPanel } from './fleet-access';
import { FleetApprovalCard } from './fleet-approval';
import { ProjectEnvironment, TaskEnvironment } from './fleet-environment';
import { ServerForm } from './fleet-server';
import { needKind, type NeedKind } from '../fleet-needs';
import { useAway } from './away';
import { FleetRecap } from './recap';
import { board, boardGroups, filesChanged, groupOf, readOpened, steadyLine, withOpened, workerColor, type BoardGroup, type Lines, type Places } from './fleet-board';
import { fleetAction, removeMs } from './fleet-shortcuts';
import { keyHint, onMac } from './shortcuts';
import { AgentEditor, AgentOptions, AgentStatus, AgentTerms, useAgents } from './fleet-agents';

const fleetPollMs = 1500;
const planHandoffFreshMs = 3 * fleetPollMs;

const healthLabels = {
  stalled: en.fleet_stalled,
  drifting: en.fleet_drifting,
  looping: en.fleet_looping,
} as const satisfies Partial<Record<FleetHealth, string>>;

/** Remaining time budget for the task row, such as "1 h 20 min left". Empty when the task has no budget. */
/** A calm message when the time budget field holds a value Fleet cannot use. Empty means no limit. */
export function spendCapProblem(value: string): string | undefined {
  const text = value.trim();
  if (!text) return undefined;
  const usd = Number(text);
  if (!Number.isFinite(usd) || usd < fleetLimits.minSpendCapUsd || usd > fleetLimits.maxSpendCapUsd) {
    return uiText(en.fleet_spend_cap_problem, fleetLimits.minSpendCapUsd, fleetLimits.maxSpendCapUsd);
  }
  return undefined;
}

function spendLine(task: FleetTask): string {
  const usd = (micros: number) => (micros / 1_000_000).toFixed(2);
  const unknown = !task.unknownReplies ? '' : ' · ' + (task.lostMicros ? uiText(en.fleet_spent_counted, task.unknownReplies, usd(task.lostMicros)) : uiText(en.fleet_spent_unknown, task.unknownReplies));
  if (task.agent) return '';
  if (task.spendCapMicros !== undefined) return uiText(en.fleet_spent_of_cap, usd(task.spentMicros ?? 0), usd(task.spendCapMicros)) + unknown;
  return task.spentMicros ? uiText(en.fleet_spent, usd(task.spentMicros)) + unknown : unknown && uiText(en.fleet_lead_cost_unknown);
}

export function budgetProblem(value: string): string | undefined {
  const text = value.trim();
  if (!text) return undefined;
  const hours = Number(text);
  if (!Number.isFinite(hours) || hours < fleetLimits.minBudgetHours || hours > fleetLimits.maxBudgetHours) {
    return uiText(en.time_budget_input_problem, fleetLimits.minBudgetHours, fleetLimits.maxBudgetHours);
  }
  return undefined;
}

/** The repeat of a schedule on the same clock as its next run. An hourly one only has a minute. */
function repeats(schedule: Pick<FleetSchedule, 'repeat' | 'time' | 'day'>) {
  const at = new Date('2026-01-01T' + schedule.time);
  return describeRepeat(schedule.repeat === 'hourly' || Number.isNaN(at.getTime()) ? schedule : { ...schedule, time: clockTime(at) });
}

/** "Mon 09:00" for a run within the week, with the date for anything further out. */
export function formatRunTime(at: number, now: number): string {
  const date = new Date(at);
  const clock = clockTime(date);
  if (Math.abs(at - now) < 6 * 86_400_000) return date.toLocaleDateString(dateLocale(), { weekday: 'short' }) + ' ' + clock;
  return date.toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short' }) + ' ' + clock;
}

const runLabels = { started: en.l10n_started, skipped: en.l10n_skipped, failed: en.l10n_could_not_start } as const satisfies Record<FleetSchedule['runs'][number]['result'], string>;

const groupNames = { needs: en.flow_copy_17, ready: en.board_ready, working: en.fleet_lead_task_running, finished: en.finished } as const satisfies Record<BoardGroup, string>;
const needNames = { approval: en.access_title, question: en.board_question, cap: en.board_cap, time: en.board_time, look: en.flow_copy_17 } as const satisfies Record<NeedKind, string>;

/** "3m", "2h" or "4d". Empty for less than a minute. */
export function shortAge(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (!(minutes >= 1)) return '';
  return minutes < 60 ? uiText(en.board_minutes, minutes) : minutes < 1440 ? uiText(en.board_hours, Math.floor(minutes / 60)) : uiText(en.board_days, Math.floor(minutes / 1440));
}

function hasTurnLimit(task: FleetTask) {
  return Number.isSafeInteger(task.maxTurns) && task.maxTurns > 0;
}

// A follow-up may run past the limit; the limit is still shown as the owner set it.
function turnCount(task: FleetTask) {
  const used = task.turns.length;
  if (!hasTurnLimit(task)) return uiText(used === 1 ? en.flow_copy_2 : en.flow_copy_3, used);
  if (used > task.maxTurns) return uiText(en.flow_copy_4, used, task.maxTurns);
  return uiText(task.maxTurns === 1 ? en.flow_copy_5 : en.flow_copy_6, used, task.maxTurns);
}

// This is budget consumption, never an estimate of how close a task is to finishing.
function TurnArc({ task, stale }: { task: FleetTask; stale: boolean }) {
  const limit = hasTurnLimit(task) ? task.maxTurns : undefined;
  const used = limit ? Math.min(task.turns.length, limit) : undefined;
  const fraction = limit && used ? used / limit : 0;
  const icon = task.status === 'running' ? 'bolt' : task.status === 'waiting-key' ? 'key' : 'more';
  return <span className="fleet-turn-arc" role="progressbar" aria-label={uiText(en.flow_copy_7, task.title)}
    aria-valuemin={limit ? 0 : undefined} aria-valuemax={limit} aria-valuenow={used}
    aria-valuetext={stale ? uiText(en.flow_copy_8, turnCount(task)) : turnCount(task)}>
    <svg aria-hidden="true" viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="2.5">
      <circle className="fleet-arc-track" cx="24" cy="24" r="20" strokeDasharray={limit ? undefined : '3 4'}/>
      {fraction > 0 && <>
        <circle className="fleet-arc-value" cx="24" cy="24" r="20" transform="rotate(-90 24 24)" pathLength={100}
          strokeDasharray="100" strokeDashoffset={100 * (1 - fraction)}/>
        <circle className="fleet-arc-tip" cx="24" cy="4" r="3" fill="currentColor" stroke="none"
          transform={`rotate(${360 * fraction} 24 24)`}/>
      </>}
    </svg>
    <Icon name={icon} size={18}/>
  </span>;
}

/** What a task that isn't working stands at. A task that finished on screen pulses once. */
function Glyph({ group, tone, pulse }: { group: BoardGroup; tone: string; pulse: boolean }) {
  return <span className="fleet-glyph" aria-hidden="true">
    <Icon name={group === 'needs' ? 'warning' : tone === 'done' ? 'check' : tone === 'failed' ? 'close' : 'stop'} size={16}/>
    {pulse && <svg viewBox="0 0 24 24" fill="none"><circle className="fleet-arc-pulse" cx="12" cy="12" r="10"/></svg>}
  </span>;
}

function excerpt(text: string, limit = 360) {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > limit ? `${clean.slice(0, limit).trimEnd()}…` : clean;
}

/** One line on what a task found, does or waits for. A question and an approval speak for themselves. */
function summary(task: FleetTask, restarted: boolean): string {
  if (task.question || task.approval) return '';
  const said = excerpt([...task.turns].reverse().find(turn => turn.text)?.text ?? '', 160);
  if (task.error) return task.agent ? localAgentNote(task.error, task.agent.name) : task.error;
  if (task.status === 'done') return said || localFleetNote(task.healthNote);
  if (task.healthNote) return localFleetNote(task.healthNote);
  if (restarted) return uiText(en.flow_copy_29);
  return excerpt(task.agent?.latest ?? '', 160) || said || excerpt(task.goal, 160);
}

/** One of four states a person acts on, or the plain reason why nothing is happening. */
function taskState(task: FleetTask) {
  if (task.approval || task.question) return { tone: 'review', label: en.flow_copy_17 } as const;
  switch (task.status) {
    case 'needs-attention': return task.error ? { tone: 'failed', label: en.failed } as const : { tone: 'review', label: en.flow_copy_17 } as const;
    case 'running': return { tone: 'live', label: en.fleet_lead_task_running } as const;
    case 'done': return { tone: 'done', label: en.flow_copy_19 } as const;
    case 'queued': return { tone: 'idle', label: en.queued } as const;
    case 'waiting-key': return { tone: 'idle', label: en.flow_copy_12 } as const;
    case 'stopped': return { tone: 'idle', label: en.stopped } as const;
    default: return { tone: 'idle', label: en.paused } as const;
  }
}

const BUDGET_STATUS = [en.flow_copy_17, en.failed, en.fleet_lead_task_running, en.flow_copy_19, en.queued, en.flow_copy_12, en.stopped, en.paused,
  en.flow_copy_17, en.flow_copy_22] as const;
const localStatus = (text: string) => {
  const item = BUDGET_STATUS.find(value => value === text);
  return item ? uiText(item) : text;
};

/** What a screen reader hears about a task: its status, or the prompt that waits for an answer. */
export function fleetTaskStatus(task: FleetTask): string {
  if (task.approval) return 'Needs you';
  if (task.question) return 'Has a question for you';
  return taskState(task).label;
}

/** The host counter advances after a whole wave; current rows can verify progress sooner. */
function manualPlanProgress(plan: FleetGoalStatus, tasks: readonly FleetTask[], stale: boolean) {
  const { id, completed, total } = plan;
  const unavailable = () => uiText(en.fleet_plan_progress_unavailable);
  if (stale || !id || total === undefined || !Number.isInteger(total) || total < 2 || total > planLimits.tasks ||
      completed === undefined || !Number.isInteger(completed) || completed < 0 || completed > total) return unavailable();

  const rows = new Map<number, FleetTask['status']>(), numbers = new Map<string, number>();
  for (const { id: taskId, group, status, approval, question, error } of tasks) {
    if (!group || group.id !== id || group.total !== total || !Number.isInteger(group.number) ||
        group.number < 1 || group.number > total) continue;
    const previousNumber = numbers.get(taskId), previousStatus = rows.get(group.number);
    if ((previousNumber !== undefined && previousNumber !== group.number) ||
        (previousStatus !== undefined && previousStatus !== status) ||
        (status === 'done' && (approval || question || error))) return unavailable();
    numbers.set(taskId, group.number);
    rows.set(group.number, status);
  }
  const finished = [...rows.values()].filter(status => status === 'done').length;
  return finished < completed ? unavailable() : uiText(en.fleet_plan_tasks_finished, finished, total);
}

function currentPlanReviews(plan: FleetGoalStatus, tasks: readonly FleetTask[] | undefined, stale: boolean) {
  const { id, total, completed } = plan;
  if (stale || !tasks || plan.state !== 'running' || !id || total === undefined || !Number.isInteger(total) ||
      total < 2 || total > planLimits.tasks || completed === undefined || !Number.isInteger(completed) ||
      completed < 0 || completed > total) return;

  const seen = new Set<string>(), duplicate = new Set<string>(), numbers = new Set<number>();
  for (const task of tasks) {
    if (seen.has(task.id)) duplicate.add(task.id);
    seen.add(task.id);
  }
  const reviews: { number: number; target: string; approval: boolean }[] = [];
  let finished = 0;
  for (const task of tasks) {
    const { group, status, approval, question, questionRevision, error } = task;
    if (group?.id !== id) continue;
    if (!task.id || duplicate.has(task.id) || group.total !== total || !Number.isInteger(group.number) ||
        group.number < 1 || group.number > total || numbers.has(group.number)) return;
    numbers.add(group.number);
    if (status === 'done') {
      if (approval || question || error) return;
      finished++;
    }
    if (!approval && !question) continue;
    const target = fleetPromptTarget(task);
    if (!target || status !== 'needs-attention' || error || (approval && (!approval.id || question)) ||
        (question && !questionRevision)) return;
    reviews.push({ number: group.number, target, approval: Boolean(approval) });
  }
  return finished >= completed ? reviews.sort((a, b) => a.number - b.number) : undefined;
}

function PlanReviews({ plan, tasks, stale }: { plan: FleetGoalStatus; tasks: readonly FleetTask[] | undefined; stale: boolean }) {
  const reviews = currentPlanReviews(plan, tasks, stale);
  const label = uiText(en.fleet_plan_attention);
  return <div className="todo-panel"><details data-plan-reviews="">
    <summary><span className="todo-heading">{label}</span></summary>
    {reviews === undefined ? <p className="fleet-note" role="status">{uiText(en.fleet_plan_reviews_unavailable)}</p> :
      !reviews.length ? <p className="fleet-note">{uiText(en.fleet_plan_no_pending_reviews)}</p> :
      <ul className="todo-list" aria-label={label}>
        {reviews.map(review => <li className="todo-item" key={review.number}>
          <span>{uiText(en.task_724742, review.number)} · {uiText(review.approval ? en.flow_copy_17 : en.flow_copy_22)}</span>
          <button type="button" className="secondary" onClick={() => document.getElementById(review.target)?.focus()}>
            {uiText(en.fleet_go_to_plan_task, review.number)}
          </button>
        </li>)}
      </ul>}
  </details></div>;
}

type HandoffSnapshot = Pick<FleetSnapshot, 'now' | 'goalRun' | 'tasks'>;
const handoffText = {
  pending: en.fleet_plan_handoff_pending, unavailable: en.fleet_plan_handoff_unavailable,
  running: en.fleet_plan_handoff_running, needsReview: en.fleet_plan_handoff_review,
  complete: en.fleet_plan_handoff_complete, stopped: en.fleet_plan_handoff_stopped, failed: en.fleet_plan_handoff_failed,
} as const;

function freshHandoffSample(sample: number, clock: number) {
  return Number.isSafeInteger(sample) && Number.isSafeInteger(clock) && sample > 0 && sample <= clock && clock - sample < planHandoffFreshMs;
}

/** Fixed next steps from the exact PC run, never guesses or a duplicate of its review list. */
export function planHandoffState(handoff: PlanAssistantHandoff, snapshot: HandoffSnapshot | undefined,
  clock: number, loadError: boolean, retired = false): keyof typeof handoffText {
  if (retired || loadError || !Number.isSafeInteger(clock) || clock < handoff.confirmedAt) return 'unavailable';
  const pending = clock - handoff.confirmedAt < planHandoffFreshMs ? 'pending' : 'unavailable';
  if (!snapshot) return pending;
  if (!freshHandoffSample(snapshot.now, clock)) return 'unavailable';
  const run = snapshot.goalRun;
  if (snapshot.now < handoff.requestedAt || run?.id !== handoff.runId) {
    return snapshot.now <= handoff.confirmedAt ? pending : 'unavailable';
  }
  if (run.total !== handoff.expectedTotal || run.completed === undefined || !Number.isInteger(run.completed) ||
    run.completed < 0 || run.completed > run.total) return 'unavailable';
  switch (run.state) {
    case 'running': return currentPlanReviews(run, Array.isArray(snapshot.tasks) ? snapshot.tasks : undefined, false)?.length ? 'needsReview' : 'running';
    case 'complete': return run.completed === run.total ? 'complete' : 'unavailable';
    case 'stopped': return 'stopped';
    case 'failed': return 'failed';
    default: return 'unavailable';
  }
}

function PlanHandoff({ handoff, snapshot, loadError }: {
  handoff: PlanAssistantHandoff; snapshot?: HandoffSnapshot; loadError: boolean;
}) {
  const [clock, setClock] = useState(0);
  const [retired, retire] = useState(false);
  const lastClock = useRef(0);
  const sampledAt = snapshot?.now;
  useLayoutEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    function refresh() {
      clearTimeout(timer);
      const now = Date.now();
      if (!Number.isSafeInteger(now) || now < handoff.confirmedAt || now < lastClock.current) { setClock(0); return; }
      lastClock.current = now;
      setClock(now);
      const pendingEnd = handoff.confirmedAt + planHandoffFreshMs;
      const sampleEnd = sampledAt !== undefined && freshHandoffSample(sampledAt, now) ? sampledAt + planHandoffFreshMs : now;
      const deadlines = [pendingEnd, sampleEnd].filter(end => end > now);
      if (deadlines.length) timer = setTimeout(refresh, Math.min(...deadlines) - now);
    }
    refresh();
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', refresh); window.removeEventListener('focus', refresh); };
  }, [handoff.confirmedAt, sampledAt]);
  const run = snapshot?.goalRun;
  const replaced = !loadError && sampledAt !== undefined && sampledAt > handoff.confirmedAt && freshHandoffSample(sampledAt, clock) &&
    (run?.id ? run.id !== handoff.runId : run?.state === 'interrupted');
  useLayoutEffect(() => { if (replaced) retire(true); }, [replaced]);
  const state = planHandoffState(handoff, snapshot, clock, loadError, retired || replaced);
  return <p className="fleet-note" data-plan-assistant-handoff="" role="status" aria-label={uiText(en.fleet_plan_assistant_preview)}>
    {uiText(handoffText[state])}</p>;
}

/** One polite announcement for the tasks whose status changed since the last snapshot. Empty when none changed. */
export function fleetAnnouncement(before: ReadonlyMap<string, string> | undefined, tasks: readonly FleetTask[]): string {
  if (!before) return '';
  return tasks.flatMap(task => {
    const was = before.get(task.id);
    const now = fleetTaskStatus(task);
    return was !== undefined && was !== now ? [uiText(en.flow_copy_23, task.title, localStatus(now))] : [];
  }).join(' ');
}

/** The id of the element that takes focus when a task starts waiting on an answer. */
export function fleetPromptTarget(task: FleetTask): string | undefined {
  if (task.approval) return 'fleet-approval-' + task.id;
  if (task.question) return 'fleet-question-' + task.id;
  return undefined;
}

function promptKey(task: FleetTask) {
  return task.approval ? 'approval:' + task.approval.id : task.question ? 'question:' + task.id + ':' + task.questionRevision : '';
}

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const tabs = { tasks: en.tasks, lead: en.fleet_lead_by_lead, plan: en.plan, schedules: en.schedules, pulls: en.github_title } as const;

export function Fleet({ close, openSettings, browsePages, focusTask }: { close: () => void; openSettings: () => void; browsePages?: boolean;
  /** The task a notification was about. */
  focusTask?: { id: string } }) {
  const [section, setSection] = useState('tasks');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [snapshot, setSnapshot] = useState<FleetSnapshot>();
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState('');
  const [goal, setGoal] = useState('');
  const [model, setModel] = useState('');
  const [taskProvider, setTaskProvider] = useState<ProviderKind | 'any'>('any');
  const [maxTurns, setMaxTurns] = useState(40);
  const [budgetHours, setBudgetHours] = useState('');
  const budgetError = budgetProblem(budgetHours);
  const [spendCap, setSpendCap] = useState('');
  const spendError = spendCapProblem(spendCap);
  const [open, setOpen] = useState<string>();
  const [now, setNow] = useState(Date.now());
  const [folder, setFolder] = useState('');
  /** 'asking' while its form is open. Used in place of a folder on this PC, and only for a task that runs now. */
  const [server, setServer] = useState<FleetServer | 'asking'>();
  const remote = typeof server === 'object' ? server : undefined;
  const remotePath = remote && remote.host + ':' + remote.path;
  const [autonomy, setAutonomy] = useState<'review' | 'auto'>('review');
  const [autoAccepted, setAutoAccepted] = useState(false);
  const [separate, setSeparate] = useState(false);
  const [browse, setBrowse] = useState<'off' | 'ask' | 'allow' | 'read'>('off');
  const [readPage, setReadPage] = useState('');
  const reading = browsePages && browse === 'read' && !folder && !remote;
  const needsProvider = taskProvider === 'any' || taskProvider === 'custom';
  const [discarding, setDiscarding] = useState<string>();
  const [repeat, setRepeat] = useState<ScheduleRepeat | 'once'>('once');
  const [time, setTime] = useState('09:00');
  const [day, setDay] = useState(1);
  const [loadError, setLoadError] = useState('');
  /** A calm confirmation, kept apart from errors so success never reads as a problem. */
  const [confirmation, setConfirmation] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const [details, setDetails] = useState(false);
  const [assistantHandoff, setAssistantHandoff] = useState<PlanAssistantHandoff>();
  const refreshing = useRef(false);
  const handoffArrival = useRef<{ snapshot: FleetSnapshot; at: number }>();
  const seen = useRef<{ status: Map<string, string>; prompts: Map<string, string> }>();
  const [agentId, setAgentId] = useState<string>();
  /** Agreed for this one task, and asked again for the next. */
  const [agentBill, setAgentBill] = useState(false);
  const [agents, setAgents] = useState<FleetAgentChoice[]>([]);
  const [opened, setOpened] = useState(readOpened);
  const places = useRef<Places>(new Map());
  const lines = useRef<Lines>(new Map());
  /** Tasks that were done when this list first saw them, and those that finished since. */
  const ended = useRef<{ before: Set<string>; since: Set<string> }>();
  useAgents(section === 'create', setAgents);
  // The New task button leaves the page when its form opens, so focus moves to the form.
  const createHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (section === 'create') createHeading.current?.focus(); }, [section]);
  const panel = useTabFade(section);
  function go(id: string) {
    if (id !== 'tasks') setAssistantHandoff(undefined);
    ended.current = undefined;
    setSection(id);
  }
  const agent = agents.find(item => item.id === agentId && item.found);

  function apply<T>(result: Result<T>, done?: (value: T) => void) {
    setConfirmation('');
    if (result.ok) { setNotice(''); done?.(result.value); }
    else setNotice(result.error);
  }
  async function refresh() {
    // A slow refresh must not overwrite a newer reply or queue up reads on every tick.
    if (refreshing.current) return;
    refreshing.current = true;
    try {
      const result = await window.orbit.fleetSnapshot();
      if (result.ok) {
        handoffArrival.current = { snapshot: result.value, at: Date.now() };
        setSnapshot(result.value);
        setLoadError('');
      } else setLoadError(result.error);
    } catch {
      setLoadError(uiText(en.l10n_orbit_could_not_refresh_fleet_it_will_try_again));
    } finally { refreshing.current = false; }
  }
  async function run<T>(work: () => Promise<Result<T>>, done?: (value: T) => void) {
    setBusy(true);
    try { apply(await work(), done); await refresh(); }
    catch { setNotice(uiText(en.l10n_orbit_could_not_confirm_the_change_check_fleet_b)); }
    finally { setBusy(false); }
  }

  useEffect(() => {
    void refresh();
    const poll = setInterval(() => { setNow(Date.now()); void refresh(); }, fleetPollMs);
    return () => clearInterval(poll);
  }, []);

  useEffect(() => {
    const currentTasks = snapshot?.tasks;
    if (!Array.isArray(currentTasks)) return;
    const before = seen.current;
    seen.current = {
      status: new Map(currentTasks.map(task => [task.id, fleetTaskStatus(task)])),
      prompts: new Map(currentTasks.map(task => [task.id, promptKey(task)])),
    };
    const message = fleetAnnouncement(before?.status, currentTasks);
    if (message) setAnnouncement(message);
    if (!before || section !== 'tasks') return;
    const fresh = currentTasks.find(task => promptKey(task) && before.prompts.get(task.id) !== promptKey(task));
    const target = fresh && fleetPromptTarget(fresh);
    const active = document.activeElement;
    const typing = active instanceof HTMLElement && (active.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName));
    if (target && !typing) document.getElementById(target)?.focus();
  }, [snapshot]);

  const arrivedAt = useRef<{ id: string }>();
  useEffect(() => {
    if (!focusTask || arrivedAt.current === focusTask || !snapshot?.tasks?.some(task => task.id === focusTask.id)) return;
    if (section !== 'tasks') { go('tasks'); return; }
    arrivedAt.current = focusTask;
    const heading = document.getElementById(`fleet-task-${focusTask.id}-title`);
    heading?.scrollIntoView({ block: 'center' });
    heading?.focus();
  }, [focusTask, snapshot, section]);

  const runStatus = snapshot?.goalRun;
  const arrival = handoffArrival.current;
  const invalidHandoffSample = Boolean(snapshot && (!arrival || arrival.snapshot !== snapshot || !freshHandoffSample(snapshot.now, arrival.at)));
  const checkedPlanObservation = !loadError && snapshot?.checkedPlanPreview
    ? { facts: snapshot.checkedPlanPreview, sampledAt: snapshot.now } : undefined;
  const keys = snapshot?.keys ?? [];
  const rawTasks = snapshot?.tasks;
  const taskRows = Array.isArray(rawTasks) ? rawTasks : undefined;
  const groups = board(taskRows ?? [], places.current, opened, open);
  const tasks = boardGroups.flatMap(group => groups[group]);
  if (taskRows) {
    ended.current ??= { before: new Set(taskRows.filter(task => task.status === 'done').map(task => task.id)), since: new Set() };
    for (const task of taskRows) if (task.status === 'done' && !ended.current.before.has(task.id)) ended.current.since.add(task.id);
  }
  function toggle(task: FleetTask, peek = false) {
    if (open === task.id) { setOpen(undefined); return; }
    setOpen(task.id);
    // A look with Space leaves the task up for review.
    if (!peek && task.status === 'done' && !opened.includes(task.id)) setOpened(withOpened(opened, task.id));
  }
  const stopKeys = onMac() ? 'Meta+X' : 'Control+X';
  const stopping = useRef<{ id: string; at: number }>();
  useEffect(() => {
    if (section !== 'tasks') return;
    const press = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null, page = document.querySelector('.fleet');
      if (document.querySelector('[aria-modal="true"], details[open] > .flyout') || target?.closest?.('input, textarea, select, [contenteditable]')) return;
      if (target && target !== document.body && !page?.contains(target)) return;
      const action = fleetAction(event, onMac());
      if (!action) return;
      const row = target?.closest?.('.fleet-task'), rows = [...document.querySelectorAll<HTMLElement>('.fleet-open')];
      const at = rows.findIndex(item => row?.contains(item)), task = tasks[at];
      if (action === 'next' || action === 'previous') {
        const next = rows[at < 0 ? 0 : at + (action === 'next' ? 1 : -1)];
        if (next) { event.preventDefault(); next.focus(); next.closest('.fleet-task')!.scrollIntoView({ block: 'nearest' }); }
        return;
      }
      if (!row || !task) return;
      if (action === 'peek') {
        // Space presses any other button in the row as usual.
        if (target !== rows[at]) return;
        event.preventDefault();
        toggle(task, true);
      } else if (action === 'approve') {
        // The button itself decides, so a key can't answer a card that has only just appeared.
        if (!task.approval) return;
        event.preventDefault();
        row.querySelector<HTMLButtonElement>('.approval-actions .primary')?.click();
      } else if (action === 'review') {
        event.preventDefault();
        const prompt = fleetPromptTarget(task);
        if (prompt) document.getElementById(prompt)?.focus(); else if (open !== task.id) toggle(task);
      } else {
        // With words selected these keys belong to them.
        const again = stopping.current?.id === task.id && Date.now() - stopping.current.at < removeMs;
        if (busy && !again || getSelection()?.toString()) return;
        event.preventDefault();
        stopping.current = again ? undefined : { id: task.id, at: Date.now() };
        if (again) {
          (rows[at + 1] ?? rows[at - 1])?.focus();
          void run(() => window.orbit.fleetControl(task.id, 'remove'), () => setConfirmation(uiText(en.board_removed, task.title)));
        } else if (task.status === 'done' || task.status === 'stopped') setConfirmation(uiText(en.board_remove_again, keyHint('Ctrl+X'), task.title));
        else void run(() => window.orbit.fleetControl(task.id, 'stop'), () => setConfirmation(uiText(en.board_stopped_again, task.title, keyHint('Ctrl+X'))));
      }
    };
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  });
  const historyWarning = snapshot?.historyWarning;
  const schedules = snapshot?.schedules ?? [];
  const totals = snapshot?.totals;
  const underWay = tasks.filter(task => groupOf(task) === 'working').map(task => task.id);
  const cameBack = useAway('fleet', underWay.length ? { asked: underWay.join(), tasks: underWay } : undefined);
  const missing = loadError ? uiText(en.l10n_unknown) : '…';
  const providerChoices = [...new Set(keys.map(key => key.provider))];

  return <section className="settings scroll fleet"><div className="page-inner">
    <div className="page-heading">
      <div><h1>{uiText(en.task_fleet)}</h1><p>{section === 'tasks' && tasks.length
        ? uiText(en.questions_and_approvals_come_first_rings_show_turns_used) : uiText(en.see_what_s_running_and_what_needs_your_attention)}</p></div>
      <div className="fleet-heading-actions">
        {section !== 'create' && <button className="primary" onClick={() => go('create')}>{uiText(en.new_task)}</button>}
        <button className="icon-plain" aria-label={uiText(en.close_fleet)} title={uiText(en.close_fleet)} onClick={close}><Icon name="close"/></button>
      </div>
    </div>
    <p className="visually-hidden" role="status" aria-live="polite" aria-atomic="true">{announcement}</p>
    {cameBack && snapshot && <FleetRecap key={cameBack.at} tasks={tasks} back={cameBack}/>}
    <AutonomyBadge status={snapshot?.lead}/>
    {notice && <><ErrorNote error={localFleetNote(notice)}/><SettingLink error={notice} open={openSettings}/></>}
    {confirmation && !notice && <p className="fleet-confirmation" role="status">{confirmation}</p>}
    {loadError && <div className="fleet-recover">
      <ErrorNote error={loadError}/>
      {snapshot && <span>{uiText(en.showing_the_last_update)}</span>}
      <button className="secondary" onClick={() => void refresh()}>{uiText(en.try_again)}</button>
    </div>}

    <div className="fleet-nav" role="tablist" aria-label={uiText(en.fleet_sections)} onKeyDown={event => moveFocus(event, 'horizontal')}>
      {Object.entries(tabs).map(([id, name]) => <button key={id} type="button" role="tab" id={'fleet-tab-' + id} data-fleet={id} aria-selected={section === id}
        aria-controls={section === id ? 'fleet-panel' : undefined} tabIndex={section === id || section === 'create' && id === 'tasks' ? 0 : -1}
        onClick={() => go(id)}>{uiText(name)}</button>)}
    </div>

    <div ref={panel} className="fleet-panel" {...section === 'create' ? {} : { id: 'fleet-panel', role: 'tabpanel', 'aria-labelledby': 'fleet-tab-' + section }}>
    {runStatus && <section className="setting-card fleet-plan">
      <p role="status">{runStatus.state === 'running' ? manualPlanProgress(runStatus, tasks, Boolean(loadError) || !taskRows) :
        runStatus.state === 'complete' ? uiText(en.plan_complete_review_the_results_in_tasks) :
        runStatus.state === 'interrupted' ? uiText(en.a_plan_was_interrupted_nothing_restarted_check_your_git) :
        runStatus.state === 'failed' ? uiText(en.the_plan_stopped_check_task_limits_available_slots_and) :
        uiText(en.plan_stopped_existing_copies_have_been_kept)}</p>
      {runStatus.goal && <span>{runStatus.goal}</span>}
      {section === 'tasks' && runStatus.state === 'running' && runStatus.id &&
        <PlanReviews key={'reviews-' + runStatus.id} plan={runStatus} tasks={taskRows} stale={Boolean(loadError)}/>}
      {section === 'tasks' && <FleetSummary key={'results-' + runStatus.id} status={runStatus} tasks={tasks}/>}
      {runStatus.copies && <details>
        <summary>{uiText(en.where_are_the_copies)}</summary>
        <p className="fleet-note">{uiText(en.each_task_has_a_folder_here_changes_stay_in)}</p>
        <code className="fleet-folder-path">{runStatus.copies}</code>
      </details>}
      {runStatus.state === 'running' && runStatus.id && <button className="secondary"
        onClick={() => void run(() => window.orbit.fleetStopGoal(runStatus.id!))}>{uiText(en.stop_plan)}</button>}
    </section>}

    {section === 'tasks' && assistantHandoff && <PlanHandoff key={assistantHandoff.displayRevision + ':' + assistantHandoff.runId}
      handoff={assistantHandoff} snapshot={snapshot} loadError={Boolean(loadError) || invalidHandoffSample}/>}

    {section === 'lead' && <><LeadPanel status={snapshot?.lead} keys={keys} stale={Boolean(loadError) || !snapshot} refresh={refresh}/>
      <SettingsAgent compact/></>}

    {section === 'pulls' && <PullRequests keys={keys}/>}

    <FleetPlanEditor started={handoff => { setAssistantHandoff(handoff); setSection('tasks'); }}
      active={section === 'plan'} slots={loadError ? 0 : snapshot?.concurrency ?? 0}
      checkedPlanObservation={checkedPlanObservation}/>

    {section === 'create' && <section className="setting-card">
      <div className="section-label"><div><h2 ref={createHeading} tabIndex={-1}>{uiText(en.new_task)}</h2>
        <p>{agent ? null : taskProvider === 'codex' ? uiText(en.sign_in_to_chatgpt_in_settings_use_default_or)
          : isLocalProvider(taskProvider) ? <LocalStart kind={taskProvider} model={model}/> : uiText(en.choose_a_model_and_describe_the_result_you_want)}{' '}{uiText(en.add_a_folder_to_work_with_files)}</p></div></div>
      <div className="fleet-form">
        <label className="fleet-wide">{uiText(en.goal)}<textarea className="fleet-goal" rows={3} aria-required="true" value={goal} maxLength={fleetLimits.maxGoalLength} placeholder={uiText(en.review_the_billing_service_and_summarize_any_retry_issues)} onChange={event => setGoal(event.target.value)}/>
        </label>
        <label>{uiText(en.provider)}<select value={agent ? 'agent:' + agent.id : taskProvider} onChange={event => {
            setAgentBill(false);
            if (event.target.value.startsWith('agent:')) { setAgentId(event.target.value.slice(6)); setServer(undefined); setBrowse('off'); setReadPage(''); setRepeat('once'); return; }
            setAgentId(undefined);
            const next = event.target.value as ProviderKind | 'any';
            if (next === 'codex' && !model.trim()) setModel('default');
            else if (taskProvider === 'codex' && model === 'default') setModel('');
            setTaskProvider(next);
          }}>
            <option value="any">{uiText(en.any_provider_with_a_key)}</option>
            {providerChoices.map(item => <option key={item} value={item}>{presets[item].label}</option>)}
            <option value="codex">{presets.codex.label}</option>
            <optgroup label={uiText(en.local_servers)}>
              <option value="lmstudio">{presets.lmstudio.label}</option>
              <option value="ollama">{presets.ollama.label}</option>
            </optgroup>
            {agents.length > 0 && <AgentOptions agents={agents}/>}
          </select>
        </label>
        {!agent && <label>{uiText(en.model)}<input value={model} aria-required="true" placeholder={uiText(en.model_name_as_your_provider_lists_it)} onChange={event => setModel(event.target.value)}/>
        </label>}
        {agent && <AgentTerms agent={agent} capped={Boolean(spendCap.trim())} accepted={agentBill} accept={setAgentBill}/>}
        <div className="fleet-wide fleet-folder">
          <span className="fleet-folder-label">{uiText(en.folder)} <span className="hint">{uiText(en.optional_without_one_the_task_only_writes_text)}</span></span>
          <span className="fleet-folder-row">
            <span className="fleet-folder-path" title={remotePath ?? folder}>{remotePath ?? (folder || uiText(en.no_folder_chosen))}</span>
            <button className="secondary" disabled={busy} onClick={() => void run(() => window.orbit.fleetPickWorkspace(), value => { if (value) { setFolder(value); setServer(undefined); setAutoAccepted(false); setBrowse('off'); setReadPage(''); } })}>{uiText(en.choose_folder)}</button>
            {!agent && !server && <button className="secondary" disabled={busy} onClick={() => setServer('asking')}>{uiText(en.fleet_server_use)}</button>}
            {(folder || remote) && <button className="secondary" disabled={busy} onClick={() => { setFolder(''); setServer(undefined); setAutoAccepted(false); }}>{uiText(en.clear)}</button>}
          </span>
          {remote && <small className="hint">{uiText(en.fleet_server_asks)}</small>}
        </div>
        {server === 'asking' && <ServerForm cancel={() => setServer(undefined)} chosen={value => { setServer(value); setFolder(''); setAutonomy('review'); setAutoAccepted(false); setBrowse('off'); setReadPage(''); setRepeat('once'); }}/>}
        {folder && !agent && <label className="fleet-wide fleet-choice fleet-separate"><input type="checkbox" checked={separate} onChange={event => setSeparate(event.target.checked)}/>
          <span><strong>{uiText(en.work_in_a_separate_copy)}</strong> <small>{uiText(en.fleet_works_on_a_new_git_branch_in_its)}</small></span></label>}
        {folder && (separate || agent) && <ProjectEnvironment key={folder} folder={folder}/>}
        {folder && <fieldset className="fleet-wide fleet-autonomy">
          <legend>{uiText(en.when_fleet_wants_to_change_files_or_run_a)}</legend>
          <label className="fleet-choice"><input type="radio" name="autonomy" checked={autonomy === 'review'} onChange={() => setAutonomy('review')}/>
            <span><strong>{uiText(en.ask_me_first)}</strong> <small>{uiText(agent ? en.fleet_agent_access_asks : en.recommended_each_change_or_command_waits_for_your_approval)}</small></span></label>
          <label className="fleet-choice"><input type="radio" name="autonomy" checked={autonomy === 'auto'} onChange={() => { setAutonomy('auto'); setAutoAccepted(false); }}/>
            <span><strong>{uiText(en.make_changes_automatically)}</strong> <small>{uiText(agent ? en.fleet_agent_access_sensitive : en.fleet_can_edit_files_in_this_folder_commands_always)}</small></span></label>
          {autonomy === 'auto' && <div className="fleet-warning" role="alert">
            <p>{uiText(en.automatic_mode_can_overwrite_files_in_the_folder_while)} {uiText(en.automatic_mode_backups)}</p>
            <label className="fleet-choice"><input type="checkbox" checked={autoAccepted} onChange={event => setAutoAccepted(event.target.checked)}/>
              <span>{separate || agent ? uiText(en.i_understand_fleet_will_change_files_in_its_copy) : uiText(en.i_understand_fleet_will_change_files_in_this_folder)}</span></label>
          </div>}
        </fieldset>}
        {browsePages && !agent && (repeat === 'once' || !folder) && <fieldset className="fleet-wide fleet-autonomy">
          <legend>{uiText(en.web_pages)}</legend>
          <label className="fleet-choice"><input type="radio" name="browse" checked={browse === 'off'} onChange={() => setBrowse('off')}/>
            <span><strong>{uiText(en.don_t_open_web_pages)}</strong></span></label>
          {!folder && !remote && <label className="fleet-choice"><input type="radio" name="browse" checked={browse === 'read'} onChange={() => setBrowse('read')}/>
            <span><strong>{uiText(en.read_one_public_page)}</strong> <small>{repeat === 'once' ? uiText(en.review_the_address_on_this_pc_first) : uiText(en.each_run_waits_for_a_new_review_on_this)}{' '}{uiText(en.no_sign_in_links_or_clicks)}</small></span></label>}
          {reading && <label>{uiText(en.page_address)}<input type="url" value={readPage} autoComplete="off" spellCheck={false} maxLength={511} aria-required="true"
              placeholder={uiText(en.https_example_com_news)} onChange={event => setReadPage(event.target.value)}/>
            <small>{needsProvider ? uiText(en.choose_a_specific_built_in_provider_for_the_page) : uiText(en.use_a_direct_https_address_without_a_query_or)}</small>
          </label>}
          {repeat === 'once' && <><label className="fleet-choice"><input type="radio" name="browse" checked={browse === 'ask'} onChange={() => setBrowse('ask')}/>
            <span><strong>{uiText(en.open_pages_ask_me_first)}</strong> <small>{uiText(en.each_page_click_typed_text_and_menu_choice_waits)}</small></span></label>
          <label className="fleet-choice"><input type="radio" name="browse" checked={browse === 'allow'} onChange={() => setBrowse('allow')}/>
            <span><strong>{uiText(en.open_pages_without_asking)}</strong> <small>{uiText(en.fleet_can_read_many_pages_confirm_each_click_entry)}</small></span></label></>}
        </fieldset>}
        <details className="fleet-wide fleet-options">
          <summary>{uiText(en.title_limits_and_schedule)}<span>{budgetError ? uiText(en.check_the_time_budget) : spendError ? uiText(en.check_the_spending_cap) : [title.trim(), maxTurns + ' turns',
              budgetHours && budgetHours + ' h', spendCap.trim() && 'US$' + spendCap.trim(), repeat === 'once' ? uiText(en.l10n_run_once) : repeats({ repeat, time, day })].filter(Boolean).join(' · ')}</span>
          </summary>
          <div className="fleet-form">
            <label className="fleet-wide">{uiText(en.title_optional)}<input value={title} maxLength={fleetLimits.maxTitleLength} onChange={event => setTitle(event.target.value)}/>
            </label>
            <label>{uiText(en.turn_limit)}<input type="number" min={1} max={fleetLimits.maxTurns} value={maxTurns} onChange={event => setMaxTurns(Number(event.target.value))}/>
            </label>
            <label>{uiText(en.time_budget_in_hours_optional)}<input type="number" min={fleetLimits.minBudgetHours} max={fleetLimits.maxBudgetHours} step={0.1} value={budgetHours}
                placeholder={uiText(en.no_limit)} aria-invalid={budgetError ? true : undefined} aria-describedby={budgetError ? 'fleet-budget-error' : undefined}
                onChange={event => setBudgetHours(event.target.value)}/>
              {budgetError && <ErrorNote id="fleet-budget-error" error={budgetError}/>}
            </label>
            <div className="fleet-field"><label>{uiText(en.fleet_spend_cap_optional)}<input type="number" min={fleetLimits.minSpendCapUsd} max={fleetLimits.maxSpendCapUsd} step={0.01} value={spendCap}
                placeholder={uiText(en.no_limit)} aria-invalid={spendError ? true : undefined} aria-describedby={spendError ? 'fleet-spend-error' : 'fleet-spend-help'}
                onChange={event => setSpendCap(event.target.value)}/></label>
              {spendError ? <ErrorNote id="fleet-spend-error" error={spendError}/> : <Note className="fleet-note" id="fleet-spend-help">{uiText(en.fleet_spend_cap_help)}</Note>}
            </div>
            <div className="fleet-wide fleet-repeat">
              <label>{uiText(en.repeat)}<select value={repeat} disabled={Boolean(agent || remote)} onChange={event => {
                  setRepeat(event.target.value as ScheduleRepeat | 'once');
                  if (browse !== 'read') setBrowse('off');
                }}>
                  <option value="once">{uiText(en.run_once_now)}</option>
                  <option value="hourly">{uiText(en.every_hour)}</option>
                  <option value="daily">{uiText(en.every_day)}</option>
                  <option value="weekdays">{uiText(en.every_weekday)}</option>
                  <option value="weekly">{uiText(en.every_week)}</option>
                </select>
              </label>
              {repeat === 'weekly' && <label>{uiText(en.day)}<select value={day} onChange={event => setDay(Number(event.target.value))}>
                  {dayNames.map((name, index) => <option key={name} value={index}>{name}</option>)}
                </select>
              </label>}
              {repeat !== 'once' && <label>{repeat === 'hourly' ? uiText(en.minute_past_the_hour) : uiText(en.time)}
                <input type="time" value={time} required onChange={event => setTime(event.target.value)}/>
              </label>}
              {repeat !== 'once' && <p className="hint fleet-wide">{uiText(en.schedules_run_while_orbit_is_open_a_run_missed)} {uiText(en.schedules_never_overlap)}</p>}
            </div>
          </div>
        </details>
        {agent ? <AccessPanel request={{ kind: 'agent', name: agent.name, key: agent.key, autonomy, ...(folder ? { workspace: folder } : {}), ...(spendCap.trim() ? { spendCapUsd: Number(spendCap) } : {}) }}/> : model.trim() && <AccessPanel repeats={repeat !== 'once'} request={{ kind: 'task', provider: taskProvider, model,
          ...(remote ? { server: { host: remote.host, path: remote.path } } : folder ? { workspace: folder, autonomy, separate } : {}), ...(reading ? { readPage } : {}),
          ...(browsePages && repeat === 'once' && (browse === 'ask' || browse === 'allow') ? { browse } : {}),
          ...(spendCap.trim() ? { spendCapUsd: Number(spendCap) } : {}) }}/>}
        <div className="fleet-actions">
          <button className="primary" disabled={busy || Boolean(budgetError) || server === 'asking' || Boolean(spendError) || !goal.trim() || (agent ? !folder || Boolean(spendCap.trim()) && !agentBill : !model.trim()) || (reading && (!readPage.trim() || needsProvider)) || (repeat !== 'once' && !time) || (folder !== '' && autonomy === 'auto' && !autoAccepted)} onClick={() => {
            const input = {
              title, goal, model, provider: taskProvider, maxTurns,
              ...(budgetHours.trim() && Number(budgetHours) > 0 ? { budgetHours: Number(budgetHours) } : {}),
              ...(spendCap.trim() ? { spendCapUsd: Number(spendCap) } : {}),
              ...(remote ? { server: { host: remote.host, path: remote.path } } : folder ? { workspace: folder, autonomy, confirmedWorkspace: autoAccepted ? folder : undefined, ...(separate || agent ? { separate: true } : {}) } : {}),
              ...(agent ? { agent: agent.id, ...(agentBill ? { agentBill } : {}) } : {}),
              ...(reading ? { readPage: readPage.trim() } : {}),
              ...(browsePages && repeat === 'once' && (browse === 'ask' || browse === 'allow') ? { browse } : {}),
            };
            const done = () => { setAgentBill(false); setBrowse('off'); setReadPage(''); setGoal(''); setTitle(''); setBudgetHours(''); setSpendCap(''); setAutoAccepted(false); setSection(repeat === 'once' ? 'tasks' : 'schedules'); setRepeat('once'); };
            if (repeat === 'once') void run(() => window.orbit.fleetCreateTask(input), done);
            else void run(() => window.orbit.fleetCreateSchedule({ ...input, repeat, time, ...(repeat === 'weekly' ? { day } : {}) }), done);
          }}>{repeat === 'once' ? uiText(en.start_task) : uiText(en.save_schedule)}</button>
        </div>
        <AgentEditor agents={agents} change={setAgents}/>
      </div>
    </section>}

    {section === 'schedules' && <section className="fleet-tasks fleet-schedules" aria-label={uiText(en.schedules)}>
      <div className="section-label"><div><h2>{uiText(en.schedules)}</h2><p>{uiText(en.each_run_starts_an_ordinary_fleet_task_with_the)}</p></div></div>
      {!snapshot && !loadError && <p className="fleet-note" role="status">{uiText(en.loading_schedules)}</p>}
      {snapshot && !loadError && !schedules.length && <p className="fleet-note">{uiText(en.no_schedules_yet_choose_new_task_pick_how_often)}</p>}
      {schedules.map(schedule => {
        const last = schedule.runs.at(-1);
        return <article key={schedule.id} className={'fleet-task ' + (schedule.enabled ? 'idle' : 'done')}>
          <header>
            <div className="fleet-task-title"><strong>{schedule.title}</strong>
              <small>{repeats(schedule)} · {schedule.enabled ? uiText(en.l10n_next_run_0, formatRunTime(schedule.nextRun, now)) : uiText(en.off)}</small>
              {schedule.task.readPage && <small>{uiText(en.review_on_this_pc_each_run, schedule.task.readPage)}</small>}
              <small>{schedule.task.model}{schedule.task.budgetHours ? ' · ' + uiText(en.l10n_0_h_budget_per_run, schedule.task.budgetHours) : ''}{schedule.task.spendCapUsd ? ' · ' + uiText(en.fleet_spend_cap_per_run, schedule.task.spendCapUsd.toFixed(2)) : ''}{schedule.task.workspace ? ' · ' + (schedule.task.separate ? uiText(en.l10n_separate_copy_of_0, schedule.task.workspace) : schedule.task.workspace) : ''}</small>
            </div>
            <span className="fleet-row-actions">
              <button className="secondary" disabled={busy} onClick={() => void run(() => window.orbit.fleetScheduleControl(schedule.id, 'run'))}>{uiText(en.run_now)}</button>
              <button className="secondary" disabled={busy} onClick={() => void run(() => window.orbit.fleetScheduleControl(schedule.id, schedule.enabled ? 'disable' : 'enable'))}>{schedule.enabled ? uiText(en.turn_off) : uiText(en.turn_on)}</button>
              <button className="secondary" disabled={busy} title={uiText(en.tasks_this_schedule_started_stay_in_tasks)} onClick={() => void run(() => window.orbit.fleetScheduleControl(schedule.id, 'remove'))}>{uiText(en.remove)}</button>
            </span>
          </header>
          {last ? <p className={'fleet-run ' + last.result}>{uiText(last.note ? en.last_run_note : en.last_run, formatRunTime(last.at, now), uiText(runLabels[last.result]), last.note)}</p>
            : <p className="fleet-run">{uiText(en.no_runs_yet)}</p>}
          {schedule.runs.length > 1 && <details className="fleet-runs"><summary>{uiText(en.run_history, schedule.runs.length)}</summary>
            <ol>{[...schedule.runs].reverse().map(item => <li key={item.at + item.result}>{formatRunTime(item.at, now)} · {uiText(runLabels[item.result])}{item.note ? ' · ' + item.note : ''}</li>)}</ol>
          </details>}
        </article>;
      })}
    </section>}

    {section === 'tasks' && <section className="fleet-tasks" aria-label={uiText(en.tasks)}>
      <div className="fleet-list-label">
        <h2>{uiText(en.tasks)}</h2>
        {tasks.length > 1 && <span className="fleet-hint" aria-hidden="true"><kbd>J</kbd> <kbd>K</kbd> {uiText(en.board_move)}</span>}
        <button type="button" className="fleet-details" aria-controls="fleet-totals" aria-expanded={details}
          onClick={() => setDetails(!details)}>{uiText(en.details)}<Icon name="down" size={15}/></button>
      </div>
      <div className="fleet-summary" id="fleet-totals" role="group" aria-label={uiText(en.fleet_totals)} aria-busy={!snapshot && !loadError} hidden={!details}>
        <div className="fleet-capacity">
          {snapshot && <CapacityTrack running={snapshot.totals.running} limit={snapshot.concurrency}/>}
          <Stat label={uiText(en.running)} value={snapshot ? uiText(en.flow_copy_28, snapshot.totals.running, snapshot.concurrency) : missing}/>
        </div>
        <Stat label={uiText(en.queued)} value={totals ? String(totals.queued) : missing}/>
        <Stat label={uiText(en.keys_ready)} value={totals ? uiText(en.flow_copy_28, totals.ready, totals.keys) : missing}/>
        <Stat label={uiText(en.requests_ada275)} value={totals ? compact.format(totals.requests) : missing}/>
        <Stat label={uiText(en.tokens_a039df)} value={totals ? compact.format(totals.tokens) : missing}/>
        <Stat label={uiText(en.rate_limits)} value={totals ? compact.format(totals.rateLimits) : missing}/>
      </div>
      {historyWarning && <p className="fleet-note" role="status">{historyWarning.kind === 'unavailable'
        ? uiText(en.fleet_history_unavailable)
        : historyWarning.count === 1 ? uiText(en.fleet_history_skipped_one) : uiText(en.fleet_history_skipped_many, historyWarning.count)}</p>}
      {snapshot && !tasks.length && !loadError && !historyWarning && <div className="fleet-empty">
        <Icon name="fleet" size={26}/>
        <h2>{uiText(en.no_tasks_yet)}</h2>
        <p>{uiText(en.choose_new_task_to_use_a_local_server_or)}</p>
      </div>}
      {!snapshot && !loadError && <p className="fleet-note" role="status">{uiText(en.loading_tasks)}</p>}
      {boardGroups.filter(group => groups[group].length).map(group => <section key={group} className={'fleet-group ' + group} aria-labelledby={`fleet-group-${group}`}>
      <h3 id={`fleet-group-${group}`}>{uiText(groupNames[group])} <span>{groups[group].length}</span></h3>
      <div className="fleet-task-list" role="list" aria-labelledby={`fleet-group-${group}`}>
      {groups[group].map(task => {
        const state = taskState(task), need = needKind(task), files = filesChanged(task), shown = open === task.id;
        const restarted = task.status === 'running' && task.turns.at(-1)?.status === 'stalled';
        const draft = promptKey(task);
        const revision = task.questionRevision;
        const word = need ? needNames[need] : state.label;
        const age = shortAge(now - (need === 'approval' ? task.approval!.requestedAt : group === 'working' ? task.createdAt : task.updatedAt));
        const line = steadyLine(lines.current, task.id, group + ':' + word, summary(task, restarted), now);
        const steps = !task.question && !task.approval;
        return <article key={task.id} role="listitem"
        className={'fleet-task ' + (need ? 'review' : state.tone)} aria-labelledby={`fleet-task-${task.id}-title fleet-task-${task.id}-status`}>
        <header>
          {group === 'working' ? <TurnArc task={task} stale={Boolean(loadError)}/> : <Glyph group={group} tone={state.tone} pulse={Boolean(ended.current?.since.has(task.id))}/>}
          <div className="fleet-task-title">
            <div className="fleet-headline"><span role="heading" aria-level={4} id={`fleet-task-${task.id}-title`} tabIndex={-1}><button type="button" className="fleet-open" aria-expanded={shown}
              aria-controls={shown ? `fleet-task-${task.id}-details` : undefined} onClick={() => toggle(task)}><strong>{task.title}</strong></button></span>
            <span className="visually-hidden" id={`fleet-task-${task.id}-status`}>{localStatus(fleetTaskStatus(task))}</span>
            <small className="fleet-state"><b>{uiText(word)}</b>{need && age && <span>{uiText(en.board_waiting, age)}</span>}
              {group === 'ready' && !opened.includes(task.id) && <span className="fleet-unread" role="img" aria-label={uiText(en.board_unread)}/>}</small></div>
            {line && <p className="fleet-line">{line}</p>}
            <small className="fleet-facts">
              <span><i data-swatch={workerColor(task.id)} aria-hidden="true"/>{task.model}</span>
              {files > 0 && <span>{files === 1 ? uiText(en.changes_count_single) : uiText(en.changes_count_many, files)}</span>}
              {spendLine(task) && <span>{spendLine(task)}</span>}
              {!need && <span>{group === 'working' ? age : age ? uiText(en.board_ago, age) : uiText(en.board_now)}</span>}
            </small>
            {!task.agent && task.spendCapMicros !== undefined && <SpendMeter spent={(task.spentMicros ?? 0) + (task.lostMicros ?? 0)} cap={task.spendCapMicros}/>}
          </div>
          <span className="fleet-row-actions">
            {group === 'ready' && !shown && <button type="button" className="primary" aria-keyshortcuts="R" onClick={() => toggle(task)}><span>{uiText(en.review)}</span><span className="visually-hidden">{' ' + task.title}</span><kbd aria-hidden="true">R</kbd></button>}
            {(!task.group || task.status === 'paused') && !task.question && !task.approval && task.turns.length < fleetLimits.maxTurns && (task.status === 'paused' || task.status === 'needs-attention' || task.status === 'stopped') && <button className="secondary" aria-label={uiText(en.flow_copy_25, task.title)} disabled={busy} onClick={() => void run(() => window.orbit.fleetControl(task.id, 'resume'))}>{uiText(en.resume)}</button>}
            <TaskMenu name={task.title}>
              {(task.status === 'queued' || task.status === 'waiting-key' || task.status === 'running' && !task.healthNote) && <button type="button" aria-label={uiText(en.flow_copy_24, task.title)} disabled={busy} onClick={() => void run(() => window.orbit.fleetControl(task.id, 'pause'))}>{uiText(en.pause)}</button>}
              {task.status !== 'done' && task.status !== 'stopped' && <button type="button" aria-keyshortcuts={stopKeys} disabled={busy} onClick={() => void run(() => window.orbit.fleetControl(task.id, 'stop'))}><span>{uiText(en.stop)}</span><span className="visually-hidden">{' ' + task.title}</span><kbd aria-hidden="true">{keyHint('Ctrl+X')}</kbd></button>}
              <button type="button" disabled={busy} onClick={() => void run(() => window.orbit.fleetControl(task.id, 'remove'))}><span>{uiText(en.remove)}</span><span className="visually-hidden">{' ' + task.title}</span><kbd aria-hidden="true">{uiText(en.board_twice, keyHint('Ctrl+X'))}</kbd></button>
            </TaskMenu>
          </span>
        </header>
        {(shown || !steps) && <>
        {task.group && <p className="fleet-folder-note">{uiText(en.plan_task_of, task.group.number, task.group.total)} · <code>{task.group.scope}</code> · {uiText(task.group.lead ? en.fleet_lead_stop_task : en.stop_ends_this_plan)}</p>}
        {task.readPage && !task.approval && <p className="fleet-folder-note">{rich(en.read_only_39b5db, <code>{task.readPage}</code>)}</p>}
        {task.browse && <p className="fleet-folder-note">{task.browse === 'allow' ? uiText(en.opens_pages_automatically_page_input_waits_for_approval) : uiText(en.web_pages_wait_for_your_approval)}</p>}
        {task.server && <p className="fleet-folder-note"><code title={task.server.host + ':' + task.server.path}>{task.server.host}:{task.server.path}</code> {uiText(en.changes_wait_for_your_approval)}</p>}
        {task.workspace && !task.worktree && <p className="fleet-folder-note"><code title={task.workspace}>{task.workspace}</code> {task.autonomy === 'auto' ? uiText(en.changes_apply_automatically) : uiText(en.changes_wait_for_your_approval)}</p>}
        {task.worktree && <div className="fleet-copy">
          <p className="fleet-folder-note">{rich(en.separate_copy_of, <code title={task.worktree.source}>{task.worktree.source}</code>, <code>{task.worktree.branch}</code>)} {task.agent ? null : task.autonomy === 'auto' ? uiText(en.changes_apply_automatically) : uiText(en.changes_wait_for_your_approval)}</p>
          {shown && task.status !== 'running' && task.status !== 'queued' && task.status !== 'waiting-key' && task.approval?.kind !== 'agent' && <span className="fleet-row-actions">
            {discarding === task.id ? <>
              <span className="fleet-copy-warning" role="alert">{uiText(en.discard_the_copy_and_branch_its_work_is_deleted, task.worktree.branch)}</span>
              <button className="primary destructive" disabled={busy} onClick={() => void run(() => window.orbit.fleetFinishCopy(task.id, 'discard'), () => setDiscarding(undefined))}>{uiText(en.discard)}</button>
              <button className="secondary" disabled={busy} onClick={() => setDiscarding(undefined)}>{uiText(en.cancel)}</button>
            </> : <>
              <button className="secondary" disabled={busy} title={uiText(en.commit_what_is_left_to_the_branch_and_remove)} onClick={() => void run(() => window.orbit.fleetFinishCopy(task.id, 'keep'))}>{uiText(en.keep_as_branch)}</button>
              <button className="secondary" disabled={busy} onClick={() => setDiscarding(task.id)}>{uiText(en.discard_copy)}</button>
            </>}
          </span>}
        </div>}
        </>}
        {task.question && <form key={draft} className="fleet-approval" onSubmit={event => {
          event.preventDefault();
          if (!revision || !answers[draft]?.trim()) return;
          void run(() => window.orbit.fleetAnswer(task.id, answers[draft], revision), () => setAnswers(old => ({ ...old, [draft]: '' })));
        }}>
          <label>{task.question}<textarea id={`fleet-question-${task.id}`} maxLength={4000} value={answers[draft] ?? ''}
            onChange={event => setAnswers({ ...answers, [draft]: event.target.value })}/></label>
          <button className="primary" disabled={busy || !revision || !answers[draft]?.trim()}>{uiText(en.send_answer)}</button>
        </form>}
        {task.approval && <FleetApprovalCard key={task.approval.id} task={task} busy={busy}
          decide={(approved, note) => void run(() => window.orbit.fleetDecide(task.id, task.approval!.id, approved, note))}/>}
        {/* A copy that isn't ready, or a service that stopped, explains why a task is stuck. */}
        {(shown || task.environment?.setup !== 'done' || task.environment.services?.some(item => item.state === 'ended')) && <TaskEnvironment task={task}/>}
        {task.error && <SettingLink error={task.error} open={openSettings}/>}
        {task.keptCopy && <div className="fleet-copy">
          <span className="fleet-row-actions"><button className="secondary" aria-label={uiText(en.fleet_copy_restore_named, task.title)} disabled={busy}
            onClick={() => void run(() => window.orbit.fleetRestoreCopy(task.id))}>{uiText(en.fleet_copy_restore)}</button></span>
        </div>}
        {shown && <div className="fleet-task-details" id={`fleet-task-${task.id}-details`}>
          <p className="fleet-note" id={`fleet-budget-${task.id}`}>{task.health in healthLabels ? `${uiText(healthLabels[task.health as keyof typeof healthLabels])} · ` : ''}{turnCount(task)}{task.budgetMs ? ` · ${formatBudget(task)}` : ''}</p>
          {task.agent && <AgentStatus task={task}/>}
          {task.error && <ErrorNote error={task.agent ? localAgentNote(task.error, task.agent.name) : task.error}/>}
          {task.healthNote && <p className="fleet-note">{localFleetNote(task.healthNote)}</p>}
          {Boolean(task.edited?.length) && <div className="fleet-edited"><strong>{uiText(en.board_files)}</strong><ul>{task.edited!.slice(0, 50).map(path => <li key={path}><code>{path}</code></li>)}{task.edited!.length > 50 && <li>…</li>}</ul></div>}
          {task.checkpoint && <p className="fleet-checkpoint"><strong>{uiText(en.checkpoint)}</strong> {excerpt(task.checkpoint, 260)}</p>}
          {!task.question && task.status !== 'done' && task.status !== 'stopped' && <details className="fleet-steer">
            <summary>{uiText(en.add_guidance)}</summary>
            <form onSubmit={event => {
              event.preventDefault();
              void run(() => window.orbit.fleetSteer(task.id, answers['steer:' + task.id]), () => setAnswers(old => ({ ...old, ['steer:' + task.id]: '' })));
            }}>
              <textarea aria-label={uiText(en.l10n_guidance_for_0, task.title)} maxLength={2000} rows={2} value={answers['steer:' + task.id] ?? ''}
                placeholder={uiText(en.for_example_keep_the_public_api_as_it_is)}
                onChange={event => setAnswers({ ...answers, ['steer:' + task.id]: event.target.value })}/>
              <span className="fleet-steer-row"><small>{uiText(en.the_task_reads_it_at_its_next_step_and)}</small>
                <button className="secondary" disabled={busy || !answers['steer:' + task.id]?.trim() || (task.guidance?.length ?? 0) >= 5}>{uiText(en.send_guidance)}</button></span>
            </form>
          </details>}
          {task.guidance?.length ? <div className="fleet-guidance" role="status"><strong>{uiText(en.waiting_for_the_next_step)}</strong>
            <ul>{task.guidance.map((item, index) => <li key={index}>{item}</li>)}</ul></div> : null}
          <ol className="fleet-turns" id={`fleet-task-${task.id}-turns`} aria-label={uiText(en.l10n_turns_for_0, task.title)}>
          {task.turns.length === 0 && <li className="fleet-turn-empty">{uiText(en.no_turns_yet)}</li>}
          {task.turns.slice(-12).reverse().map(turn => <li key={turn.index}>
            <span className="fleet-turn-meta">{uiText(en.turn, turn.index)} · {turn.keyLabel} · {turn.status === 'done' ? uiText(en.finished) : turn.status === 'stalled' ? uiText(en.no_response_retried) : uiText(en.failed)}</span>
            {turn.text && <p>{excerpt(turn.text)}</p>}
          </li>)}
          </ol>
          {task.turns.length > 0 && <button type="button" className="fleet-toggle" onClick={() => document.getElementById(nextTask(tasks, task))?.focus()}>{uiText(en.skip_to_next_task)}</button>}
        </div>}
      </article>; })}
      </div></section>)}
      <span id="fleet-tasks-end" className="visually-hidden" tabIndex={-1}>{uiText(en.end_of_tasks)}</span>
      {snapshot && keys.length === 0 && snapshot.savedKeys?.length ? <div className="fleet-offer" role="note">
        <p>{snapshot.savedKeys.length === 1 ? uiText(en.l10n_the_key_you_saved_for_0_in_settings_can_run_task, snapshot.savedKeys[0].name) : uiText(en.keys_you_saved_in_settings_can_run_tasks_here)}</p>
        {snapshot.savedKeys.length === 1
          ? <button className="secondary" disabled={busy} onClick={() => void run(() => window.orbit.fleetUseSavedKey(snapshot.savedKeys![0].connectionId),
            () => setConfirmation(uiText(en.l10n_fleet_can_now_use_the_key_saved_for_0, snapshot.savedKeys![0].name)))}>{uiText(en.use_this_key)}</button>
          : <button className="secondary" onClick={() => { openSettings(); showSection('settings-keys'); }}>{uiText(en.choose_keys)}</button>}
      </div> : null}
    </section>}
    </div>
  </div></section>;
}

/** What else a task can do. The row keeps its one next step in view. */
function TaskMenu({ name, children }: { name: string; children: ReactNode }) {
  const menu = useRef<HTMLDetailsElement>(null);
  const close = () => { if (menu.current) menu.current.open = false; };
  return <details className="message-menu fleet-menu" ref={menu} onClick={event => { if ((event.target as Element).closest('.flyout button')) close(); }}
    onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) close(); }}
    onKeyDown={event => {
      if (event.key !== 'Escape' || !menu.current?.open) return;
      event.stopPropagation(); close(); menu.current.querySelector('summary')?.focus();
    }}>
    <summary className="icon-plain" aria-label={uiText(en.fleet_more_for, name)} title={uiText(en.fleet_more)}><Icon name="more" size={18}/></summary>
    <div className="flyout">{children}</div>
  </details>;
}

function nextTask(tasks: readonly FleetTask[], task: FleetTask) {
  const next = tasks[tasks.indexOf(task) + 1];
  return next ? `fleet-task-${next.id}-title` : 'fleet-tasks-end';
}

/** Only the first arc encodes capacity. The text remains authoritative at every scale. */
function CapacityTrack({ running, limit }: { running: number; limit: number }) {
  const percent = limit > 0 ? Math.min(100, Math.max(0, running / limit * 100)) : 0;
  return <svg className="fleet-track" viewBox="0 0 176 96" fill="none" stroke="currentColor" aria-hidden="true">
    <path d="M8 88a80 80 0 0 1 160 0" strokeWidth="4" strokeLinecap="round"/>
    <path d="M17 88a71 71 0 0 1 142 0" strokeWidth="4" strokeDasharray="1 5"/>
    {percent > 0 && <>
      <path d="M8 88a80 80 0 0 1 160 0" stroke="var(--accent)" strokeWidth="4"
        pathLength={100} strokeDasharray={percent + ' 100'} strokeLinecap="round"/>
      <circle cx={8} cy={88} r={5} fill="var(--accent)" stroke="var(--inset)" strokeWidth="2"
        transform={'rotate(' + percent * 1.8 + ' 88 88)'}/>
    </>}
  </svg>;
}

function Stat({ label, value }: { label: string; value: string }) {
  return <div className="fleet-stat"><span>{label}</span><strong>{value}</strong></div>;
}
