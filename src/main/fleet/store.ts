import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { keyedConnections, type ProviderKind } from '../../shared';
import { agentKept, editedKept, fleetApprovalFlags, fleetLimits, steerLimits, type FleetApproval, type FleetApprovalFlag, type FleetEnvironment, type FleetTaskAgent, type FleetHealth, type FleetHistoryWarning, type FleetTask, type FleetTaskStatus, type FleetTurn, type FleetWorktree, type FleetSchedule, type FleetScheduleRun, scheduleRepeats } from '../../fleet-types';
import { pageProposal, pageReview } from '../page-scope';
import type { PoolRecord } from './keys';
import { savedEnvironments } from './environment';
import { agentLimits, savedAgent, type SavedAgent } from './agents';
import { savedServer } from './ssh';
import { interruptionNote, interruptionNudge } from './monitor';

const taskStatuses: FleetTaskStatus[] = ['queued', 'waiting-key', 'running', 'paused', 'needs-attention', 'done', 'stopped'];
const healthValues: FleetHealth[] = ['healthy', 'stalled', 'drifting', 'looping', 'finished'];
const providerValues: (ProviderKind | 'any')[] = ['any', 'codex', 'lmstudio', 'ollama', ...keyedConnections];
const idPattern = /^[a-zA-Z0-9_-]{1,64}$/;

/** What a task says while a step you allowed runs. Tasks saved by earlier versions hold the second text. */
const runningNotes = ['Running the step you allowed.', 'Running the approved step.'];

type SharedFile = 'pool.json' | 'schedules.json' | 'agents.json' | 'environments.json';
const sharedNames = { 'pool.json': 'keys', 'schedules.json': 'schedules', 'agents.json': 'agents', 'environments.json': 'environments' };

export interface PoolFile {
  concurrency: number;
  keys: PoolRecord[];
}

/** Saves fleet tasks and key metadata in the Pagoda profile. Secrets are never written here. */
export class FleetStore {
  readonly #dir: string;
  /** Files that exist but could not be read this session. They are never replaced. */
  readonly #unread = new Set<SharedFile>();

  constructor(directory: string) {
    this.#dir = join(directory, 'fleet');
  }

  /** Throws while a saved file is waiting to be read, so an empty list cannot replace it. */
  checkReadable(name: SharedFile) {
    if (this.#unread.has(name)) throw new Error(`Pagoda could not read the saved Fleet ${sharedNames[name]}, so it left the file alone. Restart Pagoda to try again.`);
  }

  /** Reads one shared file. A damaged file is set aside, and one that cannot be opened is locked against saving. */
  async #shared<T>(name: SharedFile, valid: (value: unknown) => value is T): Promise<T | undefined> {
    const path = join(this.#dir, name);
    try {
      const contents = await readFile(path, 'utf8');
      try {
        const value: unknown = JSON.parse(contents);
        if (valid(value)) return value;
      } catch { /* set aside below */ }
      await rename(path, `${path}.${randomUUID()}.damaged`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.#unread.add(name);
    }
    return undefined;
  }

  async loadTasks(): Promise<FleetTask[]> {
    return (await this.loadTaskHistory()).tasks;
  }

  async loadTaskHistory(): Promise<{ tasks: FleetTask[]; warning?: FleetHistoryWarning }> {
    let names: string[];
    try {
      names = await readdir(join(this.#dir, 'tasks'));
    } catch (error) {
      // No folder on first run is normal. Other read failures must not look like an empty Fleet.
      return (error as NodeJS.ErrnoException).code === 'ENOENT'
        ? { tasks: [] }
        : { tasks: [], warning: { kind: 'unavailable' } };
    }
    const tasks: FleetTask[] = [];
    let skipped = 0;
    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      try {
        const task = sanitizeTask(JSON.parse(await readFile(join(this.#dir, 'tasks', name), 'utf8')));
        if (task) tasks.push(task);
        else skipped++;
      } catch {
        // A damaged task file is skipped rather than blocking the rest of the fleet.
        skipped++;
      }
    }
    return { tasks: tasks.sort((a, b) => a.createdAt - b.createdAt),
      ...(skipped ? { warning: { kind: 'skipped', count: skipped } } : {}) };
  }

  async interruptedGoal() {
    const id = await readFile(join(this.#dir, 'active-goal'), 'utf8').catch(() => '');
    return /^[0-9a-f-]{36}$/.test(id) ? id : undefined;
  }

  markGoal(id?: string) { return this.#atomic(this.#dir, 'active-goal', id ?? ''); }

  async saveTask(task: FleetTask): Promise<void> {
    if (task.group) return;
    await this.#atomic(join(this.#dir, 'tasks'), `${task.id}.json`, JSON.stringify(task, null, 2));
  }

  async deleteTask(id: string): Promise<void> {
    if (!idPattern.test(id)) return;
    await rm(join(this.#dir, 'tasks', `${id}.json`), { force: true });
  }

  async loadPool(): Promise<PoolFile | undefined> {
    const value = await this.#shared('pool.json', (item): item is { concurrency?: unknown; keys: unknown[] } =>
      Boolean(item) && Array.isArray((item as { keys?: unknown }).keys));
    return value && {
      concurrency: Number.isSafeInteger(value.concurrency) ? value.concurrency as number : 8,
      keys: value.keys.filter(isPoolRecord),
    };
  }

  async savePool(pool: PoolFile): Promise<void> {
    this.checkReadable('pool.json');
    await this.#atomic(this.#dir, 'pool.json', JSON.stringify(pool, null, 2));
  }

  async loadSchedules(): Promise<FleetSchedule[]> {
    const value = await this.#shared('schedules.json', (item): item is unknown[] => Array.isArray(item));
    return (value ?? []).map(sanitizeSchedule).filter((item): item is FleetSchedule => Boolean(item)).slice(0, 50);
  }

  async saveSchedules(schedules: FleetSchedule[]): Promise<void> {
    this.checkReadable('schedules.json');
    await this.#atomic(this.#dir, 'schedules.json', JSON.stringify(schedules, null, 2));
  }

  async loadAgents(): Promise<SavedAgent[]> {
    const value = await this.#shared('agents.json', (item): item is unknown[] => Array.isArray(item));
    return (value ?? []).map(savedAgent).filter(agent => agent !== undefined).slice(0, agentLimits.saved);
  }

  async saveAgents(agents: SavedAgent[]): Promise<void> {
    this.checkReadable('agents.json');
    await this.#atomic(this.#dir, 'agents.json', JSON.stringify(agents, null, 2));
  }

  async loadEnvironments() {
    return savedEnvironments(await this.#shared('environments.json', (item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item)));
  }

  async saveEnvironments(environments: Record<string, FleetEnvironment>): Promise<void> {
    this.checkReadable('environments.json');
    await this.#atomic(this.#dir, 'environments.json', JSON.stringify(environments, null, 2));
  }

  async #atomic(directory: string, name: string, contents: string) {
    await mkdir(directory, { recursive: true });
    const destination = join(directory, name);
    const temp = `${destination}.${randomUUID()}.tmp`;
    try {
      await writeFile(temp, contents, { encoding: 'utf8', flag: 'wx', flush: true });
      // On Windows a backup or virus scanner can hold the file for a moment.
      for (let attempt = 0; ; attempt++) {
        try { await rename(temp, destination); break; } catch (error) {
          if (attempt >= 5 || !['EPERM', 'EACCES', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
          await new Promise(done => setTimeout(done, 25 * 2 ** attempt));
        }
      }
    } finally {
      await rm(temp, { force: true });
    }
  }
}

function isPoolRecord(value: unknown): value is PoolRecord {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<PoolRecord>;
  return typeof record.id === 'string' && idPattern.test(record.id)
    && providerValues.includes(record.provider as ProviderKind)
    && typeof record.label === 'string' && typeof record.mask === 'string'
    && typeof record.fingerprint === 'string' && typeof record.enabled === 'boolean';
}

/** A short list of the owner's guidance notes, or nothing when there are none. */
function notes(value: unknown, max: number, key: 'guidance' | 'steered'): Partial<Pick<FleetTask, 'guidance' | 'steered'>> {
  if (!Array.isArray(value)) return {};
  const list = value.filter((item): item is string => typeof item === 'string' && item.trim() !== '')
    .map(item => item.slice(0, steerLimits.length)).slice(-max);
  return list.length ? { [key]: list } : {};
}

function text(value: unknown, max: number, fallback = ''): string {
  return typeof value === 'string' ? value.slice(0, max) : fallback;
}

function count(value: unknown): number {
  return Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : 0;
}

function sanitizeTurn(value: unknown): FleetTurn | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const turn = value as Partial<FleetTurn>;
  if (!Number.isSafeInteger(turn.index) || typeof turn.at !== 'number') return undefined;
  const status = turn.status === 'stalled' || turn.status === 'failed' ? turn.status : 'done';
  return {
    index: turn.index as number,
    at: turn.at,
    keyLabel: text(turn.keyLabel, 80),
    nudge: text(turn.nudge, 2000),
    status,
    text: text(turn.text, 20_000),
    tokens: count(turn.tokens),
  };
}

function approvalFlags(value: unknown): { flags?: FleetApprovalFlag[] } {
  if (!Array.isArray(value)) return {};
  const flags = fleetApprovalFlags.filter(flag => value.includes(flag));
  return flags.length ? { flags } : {};
}

/** Rebuild a task from disk. Anything that was running is marked paused so the owner decides when to resume. */
function sanitizeApproval(value: unknown): FleetApproval | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const approval = value as Partial<FleetApproval>;
  if (typeof approval.id !== 'string' || !idPattern.test(approval.id)) return undefined;
  if (!['list_files', 'read_file', 'search_files', 'write_file', 'edit_file', 'run_command', 'browse_page', 'browser_action'].includes(approval.kind as string)) return undefined;
  const params: Record<string, string | number> = {};
  if (approval.params && typeof approval.params === 'object') {
    for (const [key, item] of Object.entries(approval.params).slice(0, 8)) {
      if (typeof item === 'string') params[key] = item.slice(0, 200_000);
      else if (typeof item === 'number' && Number.isFinite(item)) params[key] = item;
    }
  }
  return {
    id: approval.id,
    kind: approval.kind as FleetApproval['kind'],
    summary: text(approval.summary, 200, 'Approval needed'),
    detail: text(approval.detail, 600000),
    ...(typeof approval.digest === 'string' && /^[a-f0-9]{64}$/.test(approval.digest) ? { digest: approval.digest } : {}),
    params,
    requestedAt: count(approval.requestedAt),
    ...approvalFlags(approval.flags),
  };
}

/** A saved budget is kept only when it is in range; the used time never exceeds it. */
/** A damaged saved schedule cap becomes the smallest cap, so each run stops after its first paid step. */
function scheduleSpendCap(value: unknown): { spendCapUsd?: number } {
  if (value === undefined) return {};
  const valid = typeof value === 'number' && Number.isFinite(value) && value >= fleetLimits.minSpendCapUsd && value <= fleetLimits.maxSpendCapUsd;
  return { spendCapUsd: valid ? value : fleetLimits.minSpendCapUsd };
}

/** A damaged cap never turns into no cap: it reads as already spent, so the task can't take another paid turn. */
function spendOf(task: Partial<FleetTask>): Pick<FleetTask, 'spendCapMicros' | 'spentMicros' | 'lostMicros' | 'spendUnpriced' | 'unknownReplies'> {
  const spentMicros = count(task.spentMicros);
  // Pagoda closed during this reply, so nobody will learn what it cost.
  const unknownReplies = count(task.unknownReplies) + (task.heldMicros ? 1 : 0);
  const unknown = unknownReplies ? { unknownReplies } : {};
  if (task.spendCapMicros === undefined) return { ...(spentMicros ? { spentMicros } : {}), ...unknown };
  const cap = task.spendCapMicros;
  const valid = Number.isSafeInteger(cap) && cap >= fleetLimits.minSpendCapUsd * 1_000_000 && cap <= fleetLimits.maxSpendCapUsd * 1_000_000;
  // What was held stays spent. A damaged amount counts as the whole cap.
  const lostMicros = [task.heldMicros, task.lostMicros].reduce<number>((sum, held) => sum + (held === undefined ? 0 : Number.isSafeInteger(held) && held >= 0 ? held : cap), 0);
  return { spendCapMicros: valid ? cap : 0, spentMicros, ...(lostMicros ? { lostMicros } : {}), ...(task.spendUnpriced ? { spendUnpriced: true } : {}), ...unknown };
}

function budgetOf(task: Partial<FleetTask>): Pick<FleetTask, 'budgetMs' | 'budgetUsedMs'> {
  const budgetMs = count(task.budgetMs);
  if (budgetMs < fleetLimits.minBudgetHours * 3_600_000 || budgetMs > fleetLimits.maxBudgetHours * 3_600_000) return {};
  return { budgetMs, budgetUsedMs: Math.min(count(task.budgetUsedMs), budgetMs) };
}

export function sanitizeTask(value: unknown): FleetTask | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const task = value as Partial<FleetTask>;
  if ('group' in task) return undefined;
  const server = task.server === undefined ? undefined : savedServer(task.server);
  // Without its server, nothing else may stand in for the folder.
  if (task.server !== undefined && (!server || task.workspace || task.provider === 'agent')) return undefined;
  if (typeof task.id !== 'string' || !idPattern.test(task.id)) return undefined;
  const status = taskStatuses.includes(task.status as FleetTaskStatus) ? task.status as FleetTaskStatus : 'paused';
  const agent = task.provider === 'agent' ? agentOf(task.agent) : undefined;
  // Without its agent, or without the copy it works in, nothing may stand in for it.
  if (task.provider === 'agent' ? !agent || status !== 'done' && !(task.workspace && worktreeOf(task.worktree)) : !providerValues.includes(task.provider as ProviderKind | 'any')) return undefined;
  // Only safe provider requests can resume automatically. Outstanding reviews stay pending.
  // Older records have no phase. Do not guess whether an automatic or approved step ran.
  // An agent can change files at any time, so one that was still running never continues by itself.
  const uncertain = task.effectInFlight === true || (task.provider === 'agent' && status === 'running') || (task.effectInFlight !== false && !task.approval && !task.question && status === 'running' &&
    (runningNotes.includes(task.healthNote ?? '') || task.autonomy === 'auto' || task.browse === 'allow'));
  const canWait = !uncertain && status !== 'done' && status !== 'stopped';
  // Tasks saved before the review flag still have the browser's introduction in the tool result.
  const turns = Array.isArray(task.turns) ? task.turns.map(sanitizeTurn).filter((turn): turn is FleetTurn => Boolean(turn)).slice(-200) : [];
  const pageResult = (value: unknown) => typeof value === 'string' && /Web page opened in (?:Orbit|Pagoda)'s private browser\./.test(value);
  const reviewAfterPage = task.reviewAfterPage === true || pageResult(task.pendingNudge) || turns.some(turn => pageResult(turn.nudge));
  // No stored grant or body: rebuild the page review from the proposal. An uncertain read still waits for Resume.
  let readPage: string | undefined;
  try { readPage = pageProposal(task); } catch { return undefined; }
  const approval = !canWait ? undefined : readPage
    ? pageReview({ id: task.id, readPage, provider: task.provider ?? '', model: task.model ?? '' }) : sanitizeApproval(task.approval);
  const question = !approval && canWait ? text(task.question, 2000) : '';
  const waiting = Boolean(approval || question.trim());
  const resumes = !uncertain && !waiting && status === 'running';
  const interrupted = !waiting && (status === 'queued' || status === 'waiting-key');
  const note = uncertain && status !== 'stopped' ? interruptionNote : resumes
    ? 'Pagoda closed while this task was running. Continuing from its checkpoint.'
    : interrupted ? 'Paused when Pagoda closed. Resume to continue.' : undefined;
  return {
    id: task.id,
    title: text(task.title, 120, 'Untitled task'),
    goal: text(task.goal, 8000),
    provider: task.provider as FleetTask['provider'],
    ...(agent ? { agent } : {}),
    model: text(task.model, 256),
    ...(typeof task.workspaceId === 'string' && /^\d+:\d+$/.test(task.workspaceId) ? { workspaceId: task.workspaceId } : {}),
    ...(server ? { server } : {}),
    ...(typeof task.workspace === 'string' && task.workspace ? { workspace: text(task.workspace, 1024) } : {}),
    ...(typeof task.workspace === 'string' && task.workspace && worktreeOf(task.worktree) ? { worktree: worktreeOf(task.worktree) } : {}),
    ...(task.workspace && worktreeOf(task.worktree) && task.environment?.setup === 'done' ? { environment: { setup: 'done' as const } } : {}),
    ...(!task.workspace && status === 'done' && keptCopyOf(task.keptCopy)),
    ...endedSourceOf(task, status),
    autonomy: !uncertain && task.autonomy === 'auto' && typeof task.workspaceId === 'string' && /^\d+:\d+$/.test(task.workspaceId) ? 'auto' : 'review',
    ...(task.browse === 'ask' || task.browse === 'allow' ? { browse: uncertain ? 'ask' as const : task.browse } : {}),
    ...(reviewAfterPage ? { reviewAfterPage: true as const } : {}),
    ...(readPage ? { readPage } : {}),
    ...(approval ? { approval } : {}),
    ...(waiting && Number.isSafeInteger(task.otherCalls) && task.otherCalls! > 0 && task.otherCalls! < 100 ? { otherCalls: task.otherCalls } : {}),
    maxTurns: Math.min(Math.max(count(task.maxTurns) || 40, 1), 200),
    ...(count(task.turnGrant) > 0 ? { turnGrant: Math.min(count(task.turnGrant), 200) } : {}),
    ...budgetOf(task),
    ...spendOf(task),
    status: waiting || (uncertain && status !== 'stopped') ? 'needs-attention' : resumes ? 'queued' : interrupted ? 'paused' : status,
    health: healthValues.includes(task.health as FleetHealth) ? task.health as FleetHealth : 'healthy',
    healthNote: readPage && approval ? 'Waiting for page review on the PC.' : note ?? text(task.healthNote, 300),
    checkpoint: text(task.checkpoint, 4000),
    turns,
    interventions: count(task.interventions),
    stalls: count(task.stalls),
    consecutiveErrors: count(task.consecutiveErrors),
    pendingNudge: uncertain ? interruptionNudge : text(task.pendingNudge, 8200),
    ...notes(task.guidance, steerLimits.pending, 'guidance'),
    ...notes(task.steered, steerLimits.kept, 'steered'),
    ...(typeof task.reference === 'string' && task.reference ? { reference: task.reference.slice(0, fleetLimits.maxReference) } : {}),
    ...(Array.isArray(task.edited) ? { edited: task.edited.filter((path): path is string => typeof path === 'string' && path.length <= 1024).slice(0, editedKept) } : {}),
    ...(question.trim() ? { question, questionRevision: typeof task.questionRevision === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(task.questionRevision)
      ? task.questionRevision : randomUUID() } : {}),
    ...(task.error ? { error: text(task.error, 500) } : {}),
    createdAt: count(task.createdAt),
    updatedAt: count(task.updatedAt),
    lastActivity: count(task.lastActivity),
  };
}

/** Copies ended by an older version saved no folder. Their closing note is the only sign left, so the folder reads as unknown. */
function endedSourceOf(task: Partial<FleetTask>, status: FleetTaskStatus): Pick<FleetTask, 'endedSource'> {
  if (typeof task.endedSource === 'string') return { endedSource: text(task.endedSource, 1024) };
  const ended = status === 'done' && !task.workspace && /^(Work kept on branch orbit\/|The separate copy and its branch were discarded\.)/.test(text(task.healthNote, 300));
  return ended ? { endedSource: '' } : {};
}

function agentOf(value: unknown): FleetTaskAgent | undefined {
  const agent = value as Partial<FleetTaskAgent> | null;
  if (!agent || typeof agent !== 'object' || typeof agent.id !== 'string' || !idPattern.test(agent.id) || typeof agent.name !== 'string' || !agent.name) return undefined;
  const notes = (Array.isArray(agent.notes) ? agent.notes : []).filter(item => item && ['approved', 'declined', 'refused', 'rule'].includes(item.answer))
    .slice(-agentKept.notes).map(item => ({ at: count(item.at), title: text(item.title, 300), answer: item.answer, ...(item.reason ? { reason: text(item.reason, 300) } : {}) }));
  const { changed } = agent;
  return { id: agent.id, name: text(agent.name, 40), ...(agent.ownBill === true ? { ownBill: true } : {}), ...(agent.key === true ? { key: true } : {}), ...(notes.length ? { notes } : {}),
    ...(changed && Array.isArray(changed.paths) ? { changed: { count: count(changed.count), paths: changed.paths.filter(path => typeof path === 'string').slice(0, agentKept.paths).map(path => text(path, 1024)),
      ...(changed.link ? { link: text(changed.link, 1024) } : {}) } } : {}) };
}

function worktreeOf(value: unknown): FleetWorktree | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { root, branch, source } = value as Partial<FleetWorktree>;
  if (typeof root !== 'string' || !root || root.length > 1024 || typeof source !== 'string' || !source || source.length > 1024) return undefined;
  if (typeof branch !== 'string' || !/^orbit\/[a-z0-9-]{1,60}$/.test(branch)) return undefined;
  return { root, branch, source };
}

function keptCopyOf(value: unknown): Pick<FleetTask, 'keptCopy'> | undefined {
  const worktree = worktreeOf(value), inner = (value as { inner?: unknown } | undefined)?.inner;
  if (!worktree || typeof inner !== 'string' || inner.length > 1024 || inner.split('/').some(part => part === '..' || part === '.') || /[\\:\0]/.test(inner)) return undefined;
  return { keptCopy: { ...worktree, inner } };
}

const runResults: FleetScheduleRun['result'][] = ['started', 'skipped', 'failed'];

/** Reads a saved schedule, dropping anything malformed. */
export function sanitizeSchedule(value: unknown): FleetSchedule | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const item = value as Partial<FleetSchedule>;
  if (typeof item.id !== 'string' || !idPattern.test(item.id)) return undefined;
  if (!scheduleRepeats.includes(item.repeat as FleetSchedule['repeat'])) return undefined;
  if (typeof item.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(item.time)) return undefined;
  const task = item.task;
  if (!task || typeof task !== 'object' || typeof task.goal !== 'string' || !task.goal.trim() || typeof task.model !== 'string' || !task.model.trim()) return undefined;
  if (!providerValues.includes(task.provider)) return undefined;
  let readPage: string | undefined;
  try { readPage = pageProposal(task); } catch { return undefined; }
  const day = Number.isInteger(item.day) && (item.day as number) >= 0 && (item.day as number) <= 6 ? item.day as number : 1;
  const workspace = typeof task.workspace === 'string' && task.workspace ? text(task.workspace, 1024) : undefined;
  return {
    id: item.id,
    title: text(item.title, 120, 'Untitled schedule'),
    repeat: item.repeat as FleetSchedule['repeat'],
    time: item.time,
    ...(item.repeat === 'weekly' ? { day } : {}),
    enabled: item.enabled !== false,
    task: {
      ...(typeof task.title === 'string' && task.title ? { title: text(task.title, 120) } : {}),
      goal: text(task.goal, 8000),
      ...(readPage ? { readPage } : {}),
      provider: task.provider,
      model: text(task.model, 256),
      ...(Number.isSafeInteger(task.maxTurns) ? { maxTurns: task.maxTurns } : {}),
      ...(typeof task.budgetHours === 'number' && Number.isFinite(task.budgetHours) && task.budgetHours > 0 ? { budgetHours: task.budgetHours } : {}),
      ...scheduleSpendCap(task.spendCapUsd),
      ...(workspace ? { workspace } : {}),
      ...(workspace && task.autonomy === 'auto' && task.confirmedWorkspace === workspace ? { autonomy: 'auto' as const, confirmedWorkspace: workspace } : {}),
      ...(workspace && task.separate === true ? { separate: true } : {}),
    },
    nextRun: count(item.nextRun),
    ...(typeof item.lastTaskId === 'string' && idPattern.test(item.lastTaskId) ? { lastTaskId: item.lastTaskId } : {}),
    ...(item.pendingRun && typeof item.pendingRun.taskId === 'string' && idPattern.test(item.pendingRun.taskId)
      && count(item.pendingRun.at) > 0 ? { pendingRun: { at: item.pendingRun.at, taskId: item.pendingRun.taskId } } : {}),
    runs: Array.isArray(item.runs) ? item.runs.flatMap(run => {
      if (!run || typeof run !== 'object' || !runResults.includes(run.result)) return [];
      return [{ at: count(run.at), result: run.result,
        ...(typeof run.taskId === 'string' && idPattern.test(run.taskId) ? { taskId: run.taskId } : {}),
        ...(typeof run.note === 'string' && run.note ? { note: text(run.note, 300) } : {}) }];
    }).slice(-20) : [],
    createdAt: count(item.createdAt),
  };
}
