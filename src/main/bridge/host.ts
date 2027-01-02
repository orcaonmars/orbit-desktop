import { commandDangers, stopText } from '../danger';
import { phoneText, PhoneStream } from './privacy';
import { basename } from 'node:path';
import { formatBudget, type AgentAsk, type FleetTask } from '../../fleet-types';
import { createTwoFilesPatch, formatPatch } from 'diff';
import { currentPlan, planRevision, type StreamEvent, type Thread, type ToolStep, type WorkspaceChange } from '../../shared';
import { fleetQuestionLimit, ProtocolError, type FleetAction, type FleetStartInput, type FleetTaskView, type MessageView, type StepView, type TaskEvent, type TaskSnapshot, type TaskSummary } from './protocol';
import { PhonePulls, type PullsBridge } from './pulls';
import type { SettingsBridge } from './settings';
import type { BridgeFolder, DeskHost } from './server';
import type { ChatBridge } from './chats';
import type { ModelBridge } from './models';
import type { SharedFleetStart } from './protocol';
import { actOnLead, leadPhoneReview, leadPhoneView, leadRefusal, reviewOff, type LeadBridge, type LeadPhoneReview, type LeadPhoneView } from './fleet-lead';
import type { FleetFolderGrant } from '../fleet/service';
import { leadOffer, startLeadFromPhone, type LeadPhoneOffer, type LeadStarter } from './lead-start';
import { networkRisk } from '../shell';

/** The parts of the app the phone host needs. index.ts supplies them; tests supply fakes. */
/** A separate shared-folder start takes a live PC grant, never a path from the phone. */
export interface FleetBridge {
  tasks(): FleetTask[];
  start(input: FleetStartInput): Promise<FleetTask>;
  startShared?(input: SharedFleetStart, grant: FleetFolderGrant): Promise<FleetTask>;
  control(id: string, action: FleetAction): void;
  /** Adds the owner's guidance; the task reads it on its next turn. Throws a plain message when it can't. */
  steer(id: string, text: string): void;
  /** Answers the question the task is waiting on, then lets it continue. Throws a plain message when it can't. */
  answer(id: string, text: string, revision: string): void;
  /** Answers a running agent's request, once. */
  decide?(id: string, approval: string, approve: boolean): void;
  /** The Fleet lead's current run, if this PC has one. */
  lead?: LeadBridge;
}

/** Only these ordinary fields reach the queue. Folder starts have their own grant and adapter. */
export function startPhoneFleet(input: FleetStartInput, pages: boolean, create: FleetBridge['start']) {
  if (input.readPage && !pages) throw new ProtocolError('denied', 'Turn on web pages in Settings on the PC first.');
  return create({ goal: input.goal, title: input.title, model: input.model, provider: input.provider,
    ...(input.spendCapUsd !== undefined ? { spendCapUsd: input.spendCapUsd } : input.readPage ? { readPage: input.readPage } : {}) });
}

export interface HostDeps {
  fleet?: FleetBridge;
  /** The chats the owner chose to sync. */
  chats?: ChatBridge;
  /** The models that run on this PC. */
  models?: ModelBridge;
  /** What the settings agent waits for. A phone can only answer it. */
  settings?: SettingsBridge;
  /** Work on pull requests. Missing until Pagoda has read what it saved. */
  pulls?(): PullsBridge | undefined;
  name(): string;
  version(): string;
  /** True while someone types or moves the mouse on this PC. */
  inUse?(): boolean;
  threads(): Thread[];
  /** True while a reply streams, a message is being prepared, or a command runs. */
  busy(thread: Thread): boolean;
  /** True when the task folder is inside a folder the owner shared with phones. */
  allows(path: string | undefined): boolean;
  /** Makes a new Plan task in the folder. */
  create(folder: BridgeFolder): Promise<Thread>;
  /** Adds the owner's message and runs the agent until it stops for a review. */
  send(thread: Thread, text: string): Promise<unknown>;
  /** Keeps the message for the task's next step. Throws a plain message when no more can wait. */
  queue?(thread: Thread, text: string): Promise<unknown>;
  /** Accepts the numbered plan and runs Act until the first review. A revision refuses a newer plan than the phone showed. */
  act(thread: Thread, revision?: string): Promise<unknown>;
  /** Runs the desktop's own approval gate for one pending step, then lets the agent continue. */
  decide(thread: Thread, step: ToolStep, approved: boolean, note: string, confirmRisk: boolean): Promise<unknown>;
  stop(thread: Thread): void;
  publish(task: string, event: TaskEvent): void;
}

const pendingStates = new Set(['pending']);

export function taskState(thread: Thread, busy: boolean): TaskSummary['state'] {
  if (thread.steps?.some(step => pendingStates.has(step.status))) return 'waiting';
  if (busy || thread.steps?.some(step => step.status === 'running')) return 'working';
  if (thread.finished) return 'finished';
  return 'idle';
}

export function summary(thread: Thread, busy: boolean): TaskSummary {
  return {
    id: thread.id, title: thread.title, folder: thread.workspace ? basename(thread.workspace) : '',
    mode: thread.mode === 'act' ? 'act' : 'plan', state: taskState(thread, busy), updated: thread.updated,
    pending: thread.steps?.filter(step => pendingStates.has(step.status)).length ?? 0,
  };
}

const diffLimit = 60_000;

function phonePatch({ path, before, after }: WorkspaceChange) {
  const oldFileName = before === null ? '/dev/null' : 'a/' + path;
  const newFileName = after === null ? '/dev/null' : 'b/' + path;
  if (before && after) {
    return createTwoFilesPatch(oldFileName, newFileName, before, after, undefined, undefined,
      { context: 3, timeout: 100, maxEditLength: 4000 });
  }
  // A pure addition or deletion needs no edit search. Format its single hunk directly so a busy
  // machine cannot time out and send an empty preview. Redact the full patch before cutting it.
  const text = before || after || '';
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const count = lines.length;
  const marked = lines.map(line => (before ? '-' : '+') + line);
  if (text && !text.endsWith('\n')) marked.push('\\ No newline at end of file');
  return formatPatch({ oldFileName, newFileName, oldHeader: undefined, newHeader: undefined, hunks: count ? [{
    oldStart: 1, newStart: 1, oldLines: before ? count : 0, newLines: after ? count : 0, lines: marked,
  }] : [] });
}

/** A phone can approve only the same complete, unambiguous preview that it can display. */
function visibleReview(view: StepView) {
  if (view.status !== 'pending' || view.diffTruncated || view.risks?.some(value => !value.trim())) return false;
  if (view.kind === 'run_command') {
    if (view.diff !== undefined || !view.command?.trim() || view.command.length > 16_000) return false;
  } else if (view.kind === 'write_file' || view.kind === 'edit_file') {
    if (view.command !== undefined || !view.diff?.trim() || view.diff.length > diffLimit ||
        !view.diff.includes('--- ') || !view.diff.includes('\n+++ ') || !view.diff.includes('\n@@ ')) return false;
  } else return false;
  return [view.title, view.command, view.diff, ...(view.risks ?? [])].every(value =>
    !value || (!/[\p{Cf}\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]|\r(?!\n)|\[(?:hidden|pairing code)\]/u.test(value) && phoneText(value) === value));
}

export function stepView(step: ToolStep): StepView {
  const command = step.name === 'run_command' ? String(step.params.command ?? '') : undefined;
  const paths = step.changes?.map(change => change.path) ?? (step.params.path !== undefined ? [String(step.params.path)] : []);
  // Every phone that can approve shows the risks, so the network goes there too.
  const risks = [...(step.risks ?? []), ...(step.shell && step.network ? [networkRisk] : [])];
  let diff: string | undefined;
  let truncated = false;
  if (step.changes?.length) {
    diff = '';
    for (const change of step.changes) {
      const patch = phonePatch(change);
      if (!patch) { truncated = true; break; }
      diff += (diff ? '\n' : '') + patch;
      if (diff.length > diffLimit) { truncated = true; break; }
    }
  }
  return {
    id: step.id, kind: step.name, status: step.status,
    title: step.name.startsWith('mcp__') ? 'Review ' + step.params.server + ' on the desktop' : command ?? (step.name === 'ask_user' ? String(step.params.question ?? '') : step.name === 'finish' ? String(step.params.summary ?? '') : paths.join(', ')).slice(0, 500),
    ...(command !== undefined ? { command } : {}),
    ...(risks.length ? { risks } : {}),
    ...(diff !== undefined ? { diff: truncated ? phoneText(diff).slice(0, diffLimit) : diff, ...(truncated ? { diffTruncated: true } : {}) } : {}),
    ...(step.output !== undefined ? { output: phoneText(step.output).slice(-8000) } : {}),
    ...(step.exitCode !== undefined ? { exitCode: step.exitCode } : {}),
  };
}

function messageView(message: Thread['messages'][number]): MessageView {
  return { id: message.id, role: message.role,
    text: message.text.length > 20_000 ? phoneText(message.text).slice(0, 20_000) + '\n[Shortened for the phone]' : message.text, status: message.status ?? 'done' };
}

export function planReady(thread: Thread, busy: boolean) {
  return !busy && currentPlan(thread) !== undefined;
}

/** The plan fields a task view carries: whether Act can start, and which plan it would start. */
function planFields(thread: Thread, busy: boolean) {
  const ready = planReady(thread, busy);
  const revision = ready ? planRevision(thread) : undefined;
  return { planReady: ready, ...(revision ? { planRevision: revision } : {}) };
}

export function snapshot(thread: Thread, busy: boolean): TaskSnapshot {
  return {
    ...summary(thread, busy),
    messages: thread.messages.filter(message => !message.displayOnly || message.role === 'assistant').slice(-60).map(messageView),
    steps: (thread.steps ?? []).slice(-40).map(stepView),
    ...(thread.todos?.length ? { todos: thread.todos.map(todo => ({ text: todo.text, state: todo.state })) } : {}),
    ...(thread.queued?.length ? { queued: thread.queued.map(text => phoneText(text).slice(0, 500)) } : {}),
    ...planFields(thread, busy),
  };
}

/** Connects the phone bridge to the desktop agent. All decisions still go through the desktop's own gate. */
/** The part of a fleet task a phone needs. Keys and workspace paths never appear here. */
export function fleetView(task: FleetTask): FleetTaskView {
  const question = task.question && !task.approval && task.status === 'needs-attention'
    ? phoneText(task.question).slice(0, fleetQuestionLimit) : undefined;
  const ask = task.approval?.ask, step = ask && agentStep(task.approval!.id, ask);
  return {
    id: task.id, title: phoneText(task.title).slice(0, 120), goal: phoneText(task.goal).slice(0, 500), provider: task.provider, model: task.model,
    status: task.status, health: task.health, healthNote: task.healthNote.slice(0, 200), turns: task.turns.length, maxTurns: task.maxTurns,
    updated: task.turns.at(-1)?.at ?? task.createdAt,
    ...(formatBudget(task) ? { budget: formatBudget(task) } : {}),
    // Only a question the task is waiting on; an approval is still decided on the desktop.
    ...(question ? { question } : {}),
    ...(question && question === task.question && task.questionRevision ? { questionRevision: task.questionRevision } : {}),
    ...(ask ? { approval: { id: task.approval!.id, ...(step ? { step } : {}) } } : {}),
    // The plan's id and order only; the project path, scope and commit stay on the PC.
    ...(task.group ? { plan: { id: task.group.id, number: task.group.number, total: task.group.total } } : {}),
  };
}

/** An agent runs an approved command itself, so the phone asks a second time. */
export const agentRisk = 'The agent runs this itself, outside Pagoda’s command sandbox';

/** The whole request, or nothing when a phone can't show all of it. */
export function agentStep(id: string, ask: AgentAsk): StepView | undefined {
  const base = { id, status: 'pending' as const, params: {}, summary: '' };
  let view: StepView | undefined;
  if (ask.command !== undefined && !ask.changes && !ask.partly) view = stepView({ ...base, name: 'run_command', params: { command: ask.command }, risks: [agentRisk] } as ToolStep);
  // Every file it names has to be in the preview.
  else if (ask.kind === 'edit' && ask.command === undefined && ask.changes && ask.paths.every(path => ask.changes!.some(change => change.path === path))) {
    view = stepView({ ...base, name: 'edit_file', changes: ask.changes } as ToolStep);
  }
  return view && visibleReview(view) ? view : undefined;
}

export class PhoneHost implements DeskHost {
  readonly #streams = new Map<string, PhoneStream>();
  readonly #sent = new Map<string, Map<string, string>>();
  constructor(private readonly deps: HostDeps) {}

  name() { return this.deps.name(); }
  version() { return this.deps.version(); }
  inUse() { return this.deps.inUse?.() ?? false; }
  get chats() { return this.deps.chats; }
  get models() { return this.deps.models; }

  /** Only tasks inside a shared folder are visible here. Chats have their own requests and their own choice. */
  private visible(id: string) {
    const matches = this.deps.threads().filter(item => item.id === id);
    const thread = matches.length === 1 ? matches[0] : undefined;
    if (!thread || thread.mode === 'chat' || thread.temporary || !this.deps.allows(thread.workspace)) throw new ProtocolError('not-found', 'This task is not available on your phone.');
    return thread;
  }

  tasks() {
    return this.deps.threads().filter(thread => thread.mode !== 'chat' && !thread.temporary && this.deps.allows(thread.workspace))
      .sort((a, b) => b.updated - a.updated).slice(0, 50).map(thread => summary(thread, this.deps.busy(thread)));
  }

  snapshot(id: string) { const thread = this.visible(id); return snapshot(thread, this.deps.busy(thread)); }

  private run(thread: Thread, work: () => Promise<unknown>) {
    void work().catch(() => {
      if (this.isShared(thread.id)) this.deps.publish(thread.id, { event: 'error', message: 'Pagoda could not finish this step. Check the desktop.' });
    })
      .finally(() => { try { this.changed(thread); } catch { /* A phone update never stops the task. */ } });
  }

  private ready(thread: Thread) {
    if (this.deps.busy(thread)) throw new ProtocolError('busy', 'Pagoda is still working on this task.');
    if (thread.steps?.some(step => step.status === 'pending' || step.status === 'running')) throw new ProtocolError('busy', 'Answer the pending review first.');
  }

  async startTask(folder: BridgeFolder, prompt: string) {
    if (!this.deps.allows(folder.path)) throw new ProtocolError('denied', 'This folder is not shared with your phone.');
    const thread = await this.deps.create(folder);
    if (!this.deps.allows(thread.workspace)) throw new ProtocolError('denied', 'This folder is no longer shared.');
    this.run(thread, () => this.deps.send(thread, prompt));
    return summary(thread, true);
  }

  async send(id: string, text: string) {
    const thread = this.visible(id);
    if (this.deps.queue && (this.deps.busy(thread) || thread.steps?.some(step => step.status === 'pending' || step.status === 'running'))) {
      try { await this.deps.queue(thread, text); } catch (error) {
        throw new ProtocolError('busy', error instanceof Error ? error.message : 'Pagoda is still working on this task.');
      }
      this.changed(thread);
      return;
    }
    this.ready(thread);
    this.run(thread, () => this.deps.send(thread, text));
  }

  async act(id: string, revision?: string) {
    const thread = this.visible(id);
    this.ready(thread);
    if (!planReady(thread, false)) throw new ProtocolError('denied', 'Wait for a numbered plan before starting Act.');
    if (revision !== undefined && revision !== planRevision(thread)) {
      throw new ProtocolError('denied', 'The plan changed. Review the new plan before starting Act.');
    }
    this.run(thread, () => this.deps.act(thread, revision));
  }

  async decide(id: string, stepId: string, approve: boolean, note: string, confirmRisk: boolean) {
    const thread = this.visible(id);
    const matches = thread.steps?.filter(item => item.id === stepId);
    const step = matches?.length === 1 ? matches[0] : undefined;
    if (!step || step.status !== 'pending') throw new ProtocolError('denied', 'This approval is no longer pending.');
    if (this.deps.busy(thread)) throw new ProtocolError('busy', 'Wait for the current response.');
    if (approve && step.name.startsWith('mcp__')) throw new ProtocolError('denied', 'Review the external tool arguments on the desktop.');
    if (approve && step.name === 'run_command' && stopText(commandDangers(String(step.params.command), thread.workspace)))
      throw new ProtocolError('denied', 'Pagoda won’t run this command, even with approval. Reject it to continue.');
    if (approve && !visibleReview(stepView(step))) throw new ProtocolError('denied', 'Review this step on the desktop to see it in full.');
    if (approve && step.risks?.length && !confirmRisk) throw new ProtocolError('denied', 'This command is marked Risky. Confirm it a second time to run it.');
    this.run(thread, () => this.deps.decide(thread, step, approve, note, confirmRisk));
  }

  stop(id: string) { this.deps.stop(this.visible(id)); }

  /** Tasks without a folder, and those whose own folder is shared. A folder on a server can't be shared, so its task stays on the PC. Ending a separate copy does not make its task public. */
  private sharedFleetTasks() {
    return this.fleet().tasks().filter(task => {
      if (task.server) return false;
      const folder = task.group?.source ?? task.worktree?.source ?? task.workspace ?? task.endedSource;
      return folder === undefined || this.deps.allows(folder);
    });
  }

  fleetTasks(): FleetTaskView[] { return this.sharedFleetTasks().slice(0, 50).map(fleetView); }

  async startFleet(input: FleetStartInput): Promise<FleetTaskView> { return fleetView(await this.fleet().start(input)); }

  async startSharedFleet(input: SharedFleetStart, grant: FleetFolderGrant): Promise<FleetTaskView> {
    const fleet = this.fleet();
    if (!fleet.startShared) throw new ProtocolError('unsupported', 'Update Pagoda on the PC to start a task in this folder.');
    if (!this.deps.allows(grant.path) || !grant.current()) throw new ProtocolError('denied', 'This folder is no longer shared.');
    try {
      return fleetView(await fleet.startShared(input, grant));
    } catch {
      throw new ProtocolError('denied', 'Check the folder and task settings on the PC before starting again.');
    }
  }

  get settings() { return this.deps.settings; }
  get pulls() { const pulls = this.deps.pulls?.(); return pulls && new PhonePulls(pulls, phonePatch); }

  hasLead() { return Boolean(this.deps.fleet?.lead); }

  /** The lead's run, only when its project is a folder this phone may use with Fleet. Otherwise it looks the same as no run. */
  leadRun(label: (path: string) => string | undefined, picks?: boolean, review?: boolean): { run?: LeadPhoneView } {
    const run = this.lead().status().run;
    const folder = run && label(run.folder);
    return run && folder !== undefined ? { run: leadPhoneView(run, folder, picks, review) } : {};
  }

  /** The finished work with every change, for a phone the owner lets approve it. */
  async reviewLead(id: string, label: (path: string) => string | undefined, allowed: () => boolean): Promise<LeadPhoneReview | { applied: true }> {
    const lead = this.lead();
    const { run } = lead.status();
    if (!run || run.id !== id || label(run.folder) === undefined) throw new ProtocolError('not-found', 'This run is no longer on the PC.');
    if (!allowed()) throw new ProtocolError('denied', reviewOff);
    let review: Awaited<ReturnType<LeadBridge['review']>>;
    // The lead's reasons can name files or Git errors. They are on the PC's own screen.
    try { review = await lead.review(); } catch {
      if (lead.update && lead.status().run?.clash) throw new ProtocolError('denied', 'Your branch changed some of the same files. Have a worker redo them first.');
      throw new ProtocolError('denied', 'Pagoda can’t prepare this review right now. Open it on the PC.');
    }
    if (!allowed()) throw new ProtocolError('denied', reviewOff);
    return review === 'applied' ? { applied: true } : leadPhoneReview(run.id, review, phonePatch);
  }

  async actOnLead(input: Parameters<typeof actOnLead>[2], label: (path: string) => string | undefined, allowed?: () => boolean) {
    const lead = this.lead();
    const run = lead.status().run;
    const folder = run && label(run.folder);
    if (folder === undefined) throw new ProtocolError('not-found', 'This run is no longer on the PC.');
    await actOnLead(lead, folder, input, allowed && (() => allowed() && label(run!.folder) !== undefined));
  }

  canSteerLead() { return Boolean(this.deps.fleet?.lead?.steer && this.deps.fleet.lead.retry); }

  canUpdateLead() { return Boolean(this.deps.fleet?.lead?.update); }

  canStartLead() { return Boolean(this.deps.fleet?.lead?.startShared); }

  canLookLead() { return this.canStartLead() && Boolean(this.deps.fleet?.lead?.looks); }

  /** The shared projects a goal can start in, with the models the owner chose for each on the PC. */
  async leadProjects(folders: BridgeFolder[]): Promise<LeadPhoneOffer> {
    try { return await leadOffer(this.starter(), folders); } catch (error) { throw leadRefusal(error, 'Check the last run on the PC.'); }
  }

  async startLead(input: Parameters<typeof startLeadFromPhone>[1], grant: FleetFolderGrant, label: (path: string) => string | undefined): Promise<{ run: string }> {
    const starter = this.starter();
    try {
      await startLeadFromPhone(starter, input, grant, path => label(path) !== undefined);
      return { run: starter.status().run!.id };
    } catch (error) { throw leadRefusal(error, 'Start this goal on the PC.'); }
  }

  private starter(): LeadStarter {
    const lead = this.lead();
    if (!lead.startShared || !lead.closing) throw new ProtocolError('unsupported', 'Update Pagoda on the PC to start a goal from your phone.');
    return lead as LeadStarter;
  }

  private lead() {
    const { lead } = this.fleet();
    if (!lead) throw new ProtocolError('unsupported', 'Update Pagoda on the PC to use the Fleet lead.');
    return lead;
  }

  controlFleet(id: string, action: FleetAction) {
    if (!this.sharedFleetTasks().some(task => task.id === id)) throw new ProtocolError('not-found', 'This task is not shared.');
    this.fleet().control(id, action);
  }

  decideFleet(id: string, approval: string, approve: boolean, confirmRisk: boolean) {
    this.onSharedTask(id, (fleet, task) => {
      const ask = task.approval?.ask;
      if (task.approval?.id !== approval) throw new ProtocolError('denied', 'This approval is no longer pending.');
      if (!ask || !fleet.decide) throw new ProtocolError('denied', 'Review this on the PC.');
      const step = approve ? agentStep(approval, ask) : undefined;
      if (approve && !step) throw new ProtocolError('denied', 'Review this step on the desktop to see it in full.');
      if (step?.risks?.length && !confirmRisk) throw new ProtocolError('denied', 'This command is marked Risky. Confirm it a second time to run it.');
      fleet.decide(id, approval, approve);
    }, 'The answer was not sent.');
  }

  steerFleet(id: string, text: string) {
    this.onSharedTask(id, fleet => fleet.steer(id, text), 'The guidance was not added.');
  }

  answerFleet(id: string, text: string, revision?: string) {
    this.onSharedTask(id, (fleet, task) => {
      if (!revision) throw new ProtocolError('denied', 'Update Pagoda on your phone or answer on the PC.');
      if (fleetView(task).questionRevision !== revision) {
        throw new ProtocolError('denied', 'Review the latest question or answer on the PC.');
      }
      fleet.answer(id, text, revision);
    }, 'The answer was not sent.');
  }

  private onSharedTask(id: string, act: (fleet: FleetBridge, task: FleetTask) => void, fallback: string) {
    const fleet = this.fleet();
    const task = this.sharedFleetTasks().find(task => task.id === id);
    if (!task) throw new ProtocolError('not-found', 'This task is not shared.');
    try {
      act(fleet, task);
    } catch (error) {
      // The fleet's reasons are written for the owner, such as "Answer the task's question instead."
      throw error instanceof ProtocolError ? error : new ProtocolError('denied', error instanceof Error ? error.message : fallback);
    }
  }

  private fleet(): FleetBridge {
    if (!this.deps.fleet) throw new ProtocolError('unsupported', 'The task fleet is not running on this PC.');
    return this.deps.fleet;
  }

  /** Streams a reply delta from the desktop's agent to phones following the task. */
  stream(event: StreamEvent) {
    if (!this.isShared(event.threadId)) return;
    for (const kind of ['text', 'thinking'] as const) {
      const key = event.threadId + ':' + event.messageId + ':' + kind;
      const part = (kind === 'text' ? event.delta : event.thinking) ?? '';
      if (!part && !this.#streams.has(key)) continue;
      const filter = this.#streams.get(key) ?? new PhoneStream();
      const delta = filter.push(part, Boolean(event.done));
      if (event.done) this.#streams.delete(key);
      else this.#streams.set(key, filter);
      if (delta) this.deps.publish(event.threadId, { event: kind, message: event.messageId, delta });
    }
    if (event.done) {
      const thread = this.deps.threads().find(item => item.id === event.threadId);
      const message = thread?.messages.find(item => item.id === event.messageId);
      this.deps.publish(event.threadId, { event: 'reply', message: event.messageId, status: message?.status ?? 'done' });
      if (thread) this.changed(thread);
    }
  }

  output(threadId: string, delta: string) {
    // Raw output may split credentials across chunks. The completed step carries filtered output.
    if (!this.isShared(threadId) || !delta) return;
    const key = threadId + ':output';
    const filter = this.#streams.get(key) ?? new PhoneStream();
    this.#streams.set(key, filter);
    const ready = filter.push(delta);
    if (ready) this.deps.publish(threadId, { event: 'output', delta: ready });
  }

  /** Sends the task state and every step that changed since phones last heard about it. */
  changed(thread: Thread) {
    if (!this.isShared(thread.id)) return;
    if (!thread.steps?.some(step => step.name === 'run_command' && step.status === 'running')) this.#streams.delete(thread.id + ':output');
    const busy = this.deps.busy(thread);
    let seen = this.#sent.get(thread.id);
    if (!seen) { if (this.#sent.size > 200) this.#sent.clear(); this.#sent.set(thread.id, seen = new Map()); }
    for (const step of thread.steps ?? []) {
      const signature = step.status + '|' + (step.output?.length ?? -1) + '|' + (step.changes?.length ?? 0) + '|' + (step.exitCode ?? '');
      if (seen.get(step.id) === signature) continue;
      seen.set(step.id, signature);
      this.deps.publish(thread.id, { event: 'step', step: stepView(step) });
    }
    this.deps.publish(thread.id, { event: 'task', task: summary(thread, busy), ...planFields(thread, busy),
      ...(thread.todos?.length ? { todos: thread.todos.map(todo => ({ text: todo.text, state: todo.state })) } : {}) });
  }

  private isShared(id: string) {
    const thread = this.deps.threads().find(item => item.id === id);
    const allowed = Boolean(thread && thread.mode !== 'chat' && !thread.temporary && this.deps.allows(thread.workspace));
    if (!allowed) {
      for (const key of this.#streams.keys()) if (key.startsWith(id + ':')) this.#streams.delete(key);
      this.#sent.delete(id);
    }
    return allowed;
  }
}
