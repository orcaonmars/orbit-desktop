import type { ProviderKind } from './shared';
import type { LeadStatus } from './fleet-lead';

export type FleetKeyState = 'ready' | 'busy' | 'cooling' | 'disabled';

/** A saved API key. The secret itself lives in encrypted storage and never appears here. */
export interface FleetKey {
  id: string;
  provider: ProviderKind;
  label: string;
  /** Last four characters only, for recognition. */
  mask: string;
  baseUrl?: string;
  /** Set when the pool uses the key saved with this model connection in Settings, instead of its own copy. */
  connectionId?: string;
  enabled: boolean;
  disabledReason?: string;
  requests: number;
  tokens: number;
  rateLimits: number;
  failures: number;
  lastUsed?: number;
  cooldownUntil?: number;
  state: FleetKeyState;
}

export type FleetTaskStatus = 'queued' | 'waiting-key' | 'running' | 'paused' | 'needs-attention' | 'done' | 'stopped';
/** How many edited files a task remembers. */
export const editedKept = 1000;
/** Limits on the owner's guidance for a running task. */
export const steerLimits = { length: 2000, pending: 5, kept: 10 } as const;

export type FleetHealth = 'healthy' | 'stalled' | 'drifting' | 'looping' | 'finished';

export interface FleetTurn {
  index: number;
  at: number;
  keyLabel: string;
  /** The instruction sent before this turn. */
  nudge: string;
  status: 'done' | 'stalled' | 'failed';
  text: string;
  tokens: number;
}

/**
 * How a task with a workspace may change files and run commands.
 * 'review' waits for the owner to approve each change. 'auto' applies changes without asking;
 * the owner must confirm a warning before choosing it.
 */
export type FleetAutonomy = 'review' | 'auto';

/** One change or command waiting for the owner. Only the request is stored, never the result. */
export type FleetBrowse = 'ask' | 'allow';

/** An agent program the owner can choose for a task. It is separate from Pagoda and has its own sign-in and bill. */
export interface FleetAgentChoice { id: string; name: string; /** What Pagoda starts, for the owner to read. */ command: string; found: boolean; /** Added by the owner. */ own?: true; /** Pagoda gives it one of the owner's Anthropic keys. */ key?: true }
/** One request from an agent, and what became of it. */
export interface FleetAgentNote { at: number; title: string; answer: 'approved' | 'declined' | 'refused' | 'rule'; reason?: string }
export interface FleetTaskAgent {
  id: string;
  name: string;
  /** The owner agreed that the task's spending cap doesn't cover this agent. */
  ownBill?: true;
  /** It gets one of the owner's Anthropic keys each time it starts. */
  key?: true;
  /** What it says it is doing now. Kept in memory only. */
  latest?: string;
  notes?: FleetAgentNote[];
  /** The files that changed in its last session, read from the copy itself. */
  changed?: { count: number; paths: string[]; link?: string };
}
export const agentKept = { notes: 30, paths: 50 } as const;
/** What an agent says it wants to do. Never saved, because the agent that asked is gone after a restart. */
export interface AgentAsk { name: string; kind: string; command?: string; paths: string[]; changes?: import('./shared').WorkspaceChange[];
  /** The PC shows more about the command than a phone can. */
  partly?: true }

export interface FleetApproval {
  id: string;
  /** `agent` is a request from a running agent, which waits for the answer and then acts by itself. */
  kind: 'list_files' | 'read_file' | 'search_files' | 'write_file' | 'edit_file' | 'run_command' | 'browse_page' | 'browser_action' | 'agent';
  ask?: AgentAsk;
  summary: string;
  digest?: string;
  /** Preview text shown to the owner: the new file excerpt or the command. */
  detail: string;
  params: Record<string, string | number>;
  requestedAt: number;
  /** Extra reasons to read this card closely, shown on the PC. A flag never allows or skips review. */
  flags?: FleetApprovalFlag[];
}

export type FleetApprovalFlag = 'network' | 'automation' | 'package' | 'build' | 'script' | 'server';
export const fleetApprovalFlags: readonly FleetApprovalFlag[] = ['network', 'automation', 'package', 'build', 'script', 'server'];

/** A project folder that Pagoda reaches through the owner's own ssh. */
export interface FleetServer {
  /** The name or address the owner uses with ssh. */
  host: string;
  /** The folder's real path there. */
  path: string;
  /** The folder's number on the server's disk, to notice another folder in its place. */
  id: string;
}

/** A task's own checkout: a git worktree on its own branch, made from the owner's folder. */
export interface FleetWorktree {
  /** The checkout's folder, inside Pagoda's data folder. */
  root: string;
  branch: string;
  /** The owner's folder the copy was made from. */
  source: string;
}

/** What the owner saved for a project. It applies to separate copies only. */
export interface FleetEnvironment {
  /** Run once in each new copy, one after another. */
  setup: string[];
  /** Values can hold {port}, {port+1} to {port+9}, {data} and {task}, which differ for each task. */
  variables: Record<string, string>;
  /** Run while the task works. */
  services: string[];
}
export const environmentLimits = { setup: 8, services: 4, variables: 30, value: 1000, projects: 50, output: 4000, setupMs: 20 * 60_000, serviceMs: 1000 } as const;
export interface FleetTaskService { command: string; state: 'running' | 'ended'; exitCode?: number; output?: string }
/** How a task's copy was prepared. Only a finished setup is saved. */
export interface FleetTaskEnvironment { setup?: 'running' | 'done' | 'failed';
  /** The end of the failed command's output. It stays on this PC. */
  output?: string; services?: FleetTaskService[] }

/** Metadata only: approved text stays on the PC and is not sent with Fleet polling. */
export type FleetGoalEdit = { id: string; taskId: string; path: string; created: boolean; preview: boolean };

/** One task's outcome when a finished plan is combined into a goal branch. */
export type FleetGoalPart = {
  number: number;
  name: string;
  state: 'combined' | 'unchanged' | 'skipped' | 'refused' | 'conflict';
  note?: string;
  paths?: string[];
};
/** A branch exists only when at least one task was combined. Pushing stays with the owner. */
export type FleetGoalCombine = { branch?: string; commit?: string; parts: FleetGoalPart[]; at: number };

export interface FleetGoalStatus {
  combined?: FleetGoalCombine;
  edits?: FleetGoalEdit[];
  copies?: string;
  id?: string;
  state: 'running' | 'stopped' | 'complete' | 'interrupted' | 'failed';
  goal?: string;
  completed?: number;
  total?: number;
}

export interface FleetTask {
  /** Only created by the local plan scheduler. Never serialized as a restartable task. */
  group?: { id: string; number: number; total: number; scope: string; source: string; commit: string; lead?: true; readOnly?: true };
  id: string;
  title: string;
  goal: string;
  /** `agent` never takes a key or a model from Pagoda, and no other provider ever stands in for it. */
  provider: ProviderKind | 'any' | 'agent';
  agent?: FleetTaskAgent;
  model: string;
  effort?: import('./preferences').Effort;
  /** Folder the task may read and change. Absent for text-only tasks. */
  workspace?: string;
  workspaceId?: string;
  /** Set when the task works in a folder on a server instead. It then has no workspace, and only the PC shows it. */
  server?: FleetServer;
  /** Set when the task works in a separate copy instead of the owner's folder. */
  worktree?: FleetWorktree;
  environment?: FleetTaskEnvironment;
  /** A separate copy that was removed after its work was kept on its branch. `inner` is the task's folder inside it. */
  keptCopy?: FleetWorktree & { inner: string };
  /** The owner's folder that an ended separate copy came from, so the task stays as private as that folder. Empty when unknown. */
  endedSource?: string;
  autonomy: FleetAutonomy;
  /** Whether the task may open public web pages, and whether opening, clicking and typing ask first. Absent means no web pages. */
  browse?: FleetBrowse;
  /** The task has received untrusted browser output. Later tools each need review. */
  reviewAfterPage?: true;
  /** A single proposed page. Never a stored permission to open it. */
  readPage?: string;
  question?: string;
  /** One opaque receipt per question, even if the next one has identical wording. */
  questionRevision?: string;
  approval?: FleetApproval;
  /** How many other steps the waiting reply asked for. Their results stay in memory, so after a restart the model is told to ask again. */
  otherCalls?: number;
  /** Persisted before an action; a missing result requires review after interruption. */
  effectInFlight?: boolean;
  /** The turn limit the owner set. It is shown as set; Resume grants extra turns in turnGrant. */
  maxTurns: number;
  /** Extra turns Resume has granted past maxTurns. Absent means none. */
  turnGrant?: number;
  /** Optional time budget in milliseconds. Absent means no limit. */
  budgetMs?: number;
  /** Active time used from the current budget. Reset to zero on Resume. */
  budgetUsedMs?: number;
  /** Optional spending cap for the whole task in millionths of a US dollar. Resume never raises or resets it. */
  spendCapMicros?: number;
  /** Estimated spend so far in millionths of a US dollar, counted from each reply's reported usage. */
  spentMicros?: number;
  /** For a capped task: the most the reply under way can cost. Saved before the request is sent. */
  heldMicros?: number;
  /** For a capped task: the most that replies without a cost can have cost. They may have been billed, so this counts as spent. */
  lostMicros?: number;
  /** A capped task's last cost could not be priced. No new turn starts until the owner resumes it. */
  spendUnpriced?: true;
  /** Replies that came without a cost. For a capped task, also those that broke off or were stopped before it arrived. They may have been billed. */
  unknownReplies?: number;
  status: FleetTaskStatus;
  health: FleetHealth;
  healthNote: string;
  checkpoint: string;
  turns: FleetTurn[];
  interventions: number;
  stalls: number;
  consecutiveErrors: number;
  /** The instruction to send with the next turn. */
  pendingNudge: string;
  /** Guidance the owner added that has not reached the model yet. Sent with the next turn. */
  guidance?: string[];
  /** Guidance the model has already received. Kept in the instructions for every later turn. */
  steered?: string[];
  /** Project text that belongs to the goal but is too long for it, such as an earlier version of this work. Information, never instructions. */
  reference?: string;
  /** The files this task wrote or edited. What its commands changed is not known, so it is not here. */
  edited?: string[];
  error?: string;
  createdAt: number;
  updatedAt: number;
  lastActivity: number;
  /** When a stalled or failed task may be tried again. Kept in memory only. */
  retryAt?: number;
}

export const scheduleRepeats = ['hourly', 'daily', 'weekdays', 'weekly'] as const;
export type ScheduleRepeat = (typeof scheduleRepeats)[number];

/** One time a schedule came due. */
export interface FleetScheduleRun {
  at: number;
  result: 'started' | 'skipped' | 'failed';
  taskId?: string;
  note?: string;
}

/** A task that starts again and again while Pagoda is open. Each run is an ordinary fleet task. */
export interface FleetSchedule {
  id: string;
  title: string;
  repeat: ScheduleRepeat;
  /** Local time of day, HH:MM. Hourly schedules use only the minutes. */
  time: string;
  /** Day of the week for weekly schedules, 0 for Sunday. */
  day?: number;
  enabled: boolean;
  /** The task each run starts. */
  task: {
    title?: string;
    goal: string;
    provider: ProviderKind | 'any';
    model: string;
    maxTurns?: number;
    budgetHours?: number;
    /** Spending cap for each run, in US dollars. */
    spendCapUsd?: number;
    readPage?: string;
    workspace?: string;
    autonomy?: FleetAutonomy;
    /** Set when the owner confirmed automatic changes for this folder when saving the schedule. */
    confirmedWorkspace?: string;
    separate?: boolean;
  };
  nextRun: number;
  /** Written before launching a task; resolved by matching its id on restart. */
  pendingRun?: { at: number; taskId: string };
  /** Outlives the short history when many runs in a row are skipped. */
  lastTaskId?: string;
  runs: FleetScheduleRun[];
  createdAt: number;
}

export const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** "Every day at 09:00", "Every hour at :15" and so on. */
export function describeRepeat(schedule: Pick<FleetSchedule, 'repeat' | 'time' | 'day'>): string {
  if (schedule.repeat === 'hourly') return 'Every hour at :' + schedule.time.slice(3);
  if (schedule.repeat === 'daily') return 'Every day at ' + schedule.time;
  if (schedule.repeat === 'weekdays') return 'Weekdays at ' + schedule.time;
  return 'Every ' + dayNames[schedule.day ?? 1] + ' at ' + schedule.time;
}

export interface FleetTotals {
  keys: number;
  ready: number;
  cooling: number;
  requests: number;
  tokens: number;
  rateLimits: number;
  running: number;
  queued: number;
}

/** A local history warning; no names, paths, or saved content. */
export type FleetHistoryWarning = { kind: 'unavailable' } | { kind: 'skipped'; count: number };

/** Desktop display only. The revision is not a project-check receipt or a permission. */
export type FleetCheckedPlanPreview = Readonly<{
  displayRevision: string; taskCount: number; parallel: number; validUntil: number;
}>;

/** Earliest wall-clock deadline for a checked-plan observation; not a receipt check. */
export function checkedPlanDisplayDeadline(sampledAt: number, validUntil: number): number | undefined {
  if (!Number.isSafeInteger(sampledAt) || sampledAt <= 0 || !Number.isSafeInteger(validUntil) ||
    validUntil <= sampledAt || validUntil - sampledAt > 120_000) return;
  return Math.min(validUntil, sampledAt + 4500);
}

export type FleetGoalCheckResult = Readonly<{ id: string; commit: string; displayRevision: string }>;

export interface FleetSnapshot {
  historyWarning?: FleetHistoryWarning;
  lead?: LeadStatus;
  goalRun?: FleetGoalStatus;
  checkedPlanPreview?: FleetCheckedPlanPreview;
  now: number;
  concurrency: number;
  keys: FleetKey[];
  tasks: FleetTask[];
  totals: FleetTotals;
  schedules?: FleetSchedule[];
  /** Keys saved in Settings that the pool can use without pasting them again. Names and masks only. */
  savedKeys?: FleetSavedKey[];
}

/** A model connection in Settings whose saved key the fleet can use. */
export interface FleetSavedKey {
  connectionId: string;
  provider: ProviderKind;
  name: string;
  /** Last four characters only. */
  mask: string;
}

export const fleetLimits = {
  maxKeys: 50,
  minConcurrency: 1,
  maxConcurrency: 50,
  defaultConcurrency: 8,
  maxTurns: 200,
  defaultTurns: 40,
  maxGoalLength: 8000,
  maxReference: 17_000,
  maxTitleLength: 120,
  maxKeyLength: 512,
  minBudgetHours: 0.1,
  maxBudgetHours: 72,
  minSpendCapUsd: 0.01,
  maxSpendCapUsd: 1000,
} as const;

/** The plain notes shown when a task pauses to keep its spending cap. */
export const spendCapNote = 'Spending cap reached.';
export const spendUnpricedNote = 'Paused to keep the spending cap: this model reported no usage Pagoda can price.';

/** A dollar amount for a spending cap, as millionths of a dollar. Undefined means no cap. */
export function spendCapFromUsd(usd: unknown): number | undefined {
  if (usd === undefined || usd === null || usd === '' || usd === 0) return undefined;
  if (typeof usd !== 'number' || !Number.isFinite(usd) || usd < fleetLimits.minSpendCapUsd || usd > fleetLimits.maxSpendCapUsd) {
    throw new Error(`Choose a spending cap from US$${fleetLimits.minSpendCapUsd} to US$${fleetLimits.maxSpendCapUsd}.`);
  }
  return Math.round(usd * 1_000_000);
}

type Spending = Pick<FleetTask, 'spendCapMicros' | 'spentMicros' | 'heldMicros' | 'lostMicros'>;
/** What a capped task may still promise to a provider. */
export const spendLeft = (task: Spending) => (task.spendCapMicros ?? Infinity) - (task.spentMicros ?? 0) - (task.heldMicros ?? 0) - (task.lostMicros ?? 0);

/** True once a capped task has nothing left to spend. */
export function spendCapReached(task: Spending): boolean {
  return spendLeft(task) <= 0;
}

/** The plain note shown when a task pauses because its time budget ran out. */
export const budgetUsedNote = 'Time budget used.';

/** Milliseconds left in a task's time budget, or undefined when it has none. */
export function budgetRemainingMs(task: Pick<FleetTask, 'budgetMs' | 'budgetUsedMs'>): number | undefined {
  if (!task.budgetMs) return undefined;
  return Math.max(0, task.budgetMs - (task.budgetUsedMs ?? 0));
}

/** The time left in a task's budget, in words. Empty when the task has no budget. */
export function formatBudget(task: Pick<FleetTask, 'budgetMs' | 'budgetUsedMs'>): string {
  const left = budgetRemainingMs(task);
  if (left === undefined) return '';
  if (left <= 0) return 'Time budget used';
  const minutes = Math.ceil(left / 60_000);
  if (minutes < 60) return `${minutes} min left`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min left` : `${hours} h left`;
}

/** Turn an hours value into a budget in milliseconds, clamped to the allowed range. Undefined means no budget. */
export function budgetFromHours(hours: unknown): number | undefined {
  if (hours === undefined || hours === null || hours === '') return undefined;
  if (typeof hours !== 'number' || !Number.isFinite(hours)) throw new Error('Enter the time budget in hours.');
  if (hours <= 0) return undefined;
  const clamped = Math.min(Math.max(hours, fleetLimits.minBudgetHours), fleetLimits.maxBudgetHours);
  return Math.round(clamped * 3_600_000);
}
