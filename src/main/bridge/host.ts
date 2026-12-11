import { basename } from 'node:path';
import { createTwoFilesPatch } from 'diff';
import { numberedPlan, type StreamEvent, type Thread, type ToolStep } from '../../shared';
import { ProtocolError, type MessageView, type StepView, type TaskEvent, type TaskSnapshot, type TaskSummary } from './protocol';
import type { BridgeFolder, DeskHost } from './server';

/** The parts of the app the phone host needs. index.ts supplies them; tests supply fakes. */
export interface HostDeps {
  name(): string;
  version(): string;
  threads(): Thread[];
  /** True while a reply streams, a message is being prepared, or a command runs. */
  busy(thread: Thread): boolean;
  /** True when the task folder is inside a folder the owner shared with phones. */
  allows(path: string | undefined): boolean;
  /** Makes a new Plan task in the folder. */
  create(folder: BridgeFolder): Promise<Thread>;
  /** Adds the owner's message and runs the agent until it stops for a review. */
  send(thread: Thread, text: string): Promise<unknown>;
  /** Accepts the numbered plan and runs Act until the first review. */
  act(thread: Thread): Promise<unknown>;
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
export function stepView(step: ToolStep): StepView {
  const command = step.name === 'run_command' ? String(step.params.command ?? '') : undefined;
  const paths = step.changes?.map(change => change.path) ?? (step.params.path !== undefined ? [String(step.params.path)] : []);
  let diff: string | undefined;
  if (step.changes?.length) {
    diff = step.changes.map(change => createTwoFilesPatch(change.before === null ? '/dev/null' : 'a/' + change.path,
      change.after === null ? '/dev/null' : 'b/' + change.path, change.before ?? '', change.after ?? '', undefined, undefined, { context: 3 })).join('\n');
  }
  const truncated = diff !== undefined && diff.length > diffLimit;
  return {
    id: step.id, kind: step.name, status: step.status,
    title: command ?? (step.name === 'ask_user' ? String(step.params.question ?? '') : step.name === 'finish' ? String(step.params.summary ?? '') : paths.join(', ')).slice(0, 500),
    ...(command !== undefined ? { command } : {}),
    ...(step.risks?.length ? { risks: step.risks } : {}),
    ...(diff !== undefined ? { diff: truncated ? diff.slice(0, diffLimit) : diff, ...(truncated ? { diffTruncated: true } : {}) } : {}),
    ...(step.output !== undefined ? { output: step.output.slice(-8000) } : {}),
    ...(step.exitCode !== undefined ? { exitCode: step.exitCode } : {}),
  };
}

function messageView(message: Thread['messages'][number]): MessageView {
  return { id: message.id, role: message.role,
    text: message.text.length > 20_000 ? message.text.slice(0, 20_000) + '\n[Shortened for the phone]' : message.text, status: message.status ?? 'done' };
}

export function planReady(thread: Thread, busy: boolean) {
  return thread.mode === 'plan' && !busy && !thread.steps?.some(step => ['pending', 'running'].includes(step.status))
    && thread.messages.some(message => message.role === 'assistant' && message.status === 'done' && numberedPlan(message.text));
}

export function snapshot(thread: Thread, busy: boolean): TaskSnapshot {
  return {
    ...summary(thread, busy),
    messages: thread.messages.filter(message => !message.displayOnly || message.role === 'assistant').slice(-60).map(messageView),
    steps: (thread.steps ?? []).slice(-40).map(stepView),
    ...(thread.todos?.length ? { todos: thread.todos.map(todo => ({ text: todo.text, state: todo.state })) } : {}),
    planReady: planReady(thread, busy),
  };
}

/** Connects the phone bridge to the desktop agent. All decisions still go through the desktop's own gate. */
export class PhoneHost implements DeskHost {
  readonly #sent = new Map<string, Map<string, string>>();
  constructor(private readonly deps: HostDeps) {}

  name() { return this.deps.name(); }
  version() { return this.deps.version(); }

  /** Only tasks inside a shared folder are visible to phones. Chats never are. */
  private visible(id: string) {
    const thread = this.deps.threads().find(item => item.id === id);
    if (!thread || thread.mode === 'chat' || thread.temporary || !this.deps.allows(thread.workspace)) throw new ProtocolError('not-found', 'This task is not available on your phone.');
    return thread;
  }

  tasks() {
    return this.deps.threads().filter(thread => thread.mode !== 'chat' && !thread.temporary && this.deps.allows(thread.workspace))
      .sort((a, b) => b.updated - a.updated).slice(0, 50).map(thread => summary(thread, this.deps.busy(thread)));
  }

  snapshot(id: string) { const thread = this.visible(id); return snapshot(thread, this.deps.busy(thread)); }

  private run(thread: Thread, work: () => Promise<unknown>) {
    void work().catch(error => this.deps.publish(thread.id, { event: 'error',
      message: error instanceof Error && !('code' in error) ? error.message : 'Orbit could not finish this step.' }))
      .finally(() => { try { this.changed(thread); } catch { /* A phone update never stops the task. */ } });
  }

  private ready(thread: Thread) {
    if (this.deps.busy(thread)) throw new ProtocolError('busy', 'Orbit is still working on this task.');
    if (thread.steps?.some(step => step.status === 'pending' || step.status === 'running')) throw new ProtocolError('busy', 'Answer the pending review first.');
  }

  async startTask(folder: BridgeFolder, prompt: string) {
    if (!this.deps.allows(folder.path)) throw new ProtocolError('denied', 'This folder is not shared with your phone.');
    const thread = await this.deps.create(folder);
    this.run(thread, () => this.deps.send(thread, prompt));
    return summary(thread, true);
  }

  async send(id: string, text: string) {
    const thread = this.visible(id);
    this.ready(thread);
    this.run(thread, () => this.deps.send(thread, text));
  }

  async act(id: string) {
    const thread = this.visible(id);
    this.ready(thread);
    if (!planReady(thread, false)) throw new ProtocolError('denied', 'Wait for a numbered plan before starting Act.');
    this.run(thread, () => this.deps.act(thread));
  }

  async decide(id: string, stepId: string, approve: boolean, note: string, confirmRisk: boolean) {
    const thread = this.visible(id);
    const step = thread.steps?.find(item => item.id === stepId);
    if (!step || step.status !== 'pending') throw new ProtocolError('denied', 'This approval is no longer pending.');
    if (this.deps.busy(thread)) throw new ProtocolError('busy', 'Wait for the current response.');
    if (approve && step.risks?.length && !confirmRisk) throw new ProtocolError('denied', 'This command is marked Risky. Confirm it a second time to run it.');
    this.run(thread, () => this.deps.decide(thread, step, approve, note, confirmRisk));
  }

  stop(id: string) { this.deps.stop(this.visible(id)); }

  /** Streams a reply delta from the desktop's agent to phones following the task. */
  stream(event: StreamEvent) {
    if (!this.isShared(event.threadId)) return;
    if (event.delta) this.deps.publish(event.threadId, { event: 'text', message: event.messageId, delta: event.delta });
    if (event.thinking) this.deps.publish(event.threadId, { event: 'thinking', message: event.messageId, delta: event.thinking });
    if (event.done) {
      const thread = this.deps.threads().find(item => item.id === event.threadId);
      const message = thread?.messages.find(item => item.id === event.messageId);
      this.deps.publish(event.threadId, { event: 'reply', message: event.messageId, status: message?.status ?? 'done' });
      if (thread) this.changed(thread);
    }
  }

  output(threadId: string, delta: string) {
    if (this.isShared(threadId)) this.deps.publish(threadId, { event: 'output', delta });
  }

  /** Sends the task state and every step that changed since phones last heard about it. */
  changed(thread: Thread) {
    if (!this.isShared(thread.id)) return;
    const busy = this.deps.busy(thread);
    let seen = this.#sent.get(thread.id);
    if (!seen) { if (this.#sent.size > 200) this.#sent.clear(); this.#sent.set(thread.id, seen = new Map()); }
    for (const step of thread.steps ?? []) {
      const signature = step.status + '|' + (step.output?.length ?? -1) + '|' + (step.changes?.length ?? 0) + '|' + (step.exitCode ?? '');
      if (seen.get(step.id) === signature) continue;
      seen.set(step.id, signature);
      this.deps.publish(thread.id, { event: 'step', step: stepView(step) });
    }
    this.deps.publish(thread.id, { event: 'task', task: summary(thread, busy), planReady: planReady(thread, busy),
      ...(thread.todos?.length ? { todos: thread.todos.map(todo => ({ text: todo.text, state: todo.state })) } : {}) });
  }

  private isShared(id: string) {
    const thread = this.deps.threads().find(item => item.id === id);
    return Boolean(thread && thread.mode !== 'chat' && !thread.temporary && this.deps.allows(thread.workspace));
  }
}
