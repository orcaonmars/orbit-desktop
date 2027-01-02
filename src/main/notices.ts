import type { FleetTask } from '../fleet-types';
import { currentTurn } from '../rewind';
import type { NoticeSound, NoticeTarget, OwnerNotice, Thread, ToolStep } from '../shared';
import { mergeChanges, workSteps } from '../work-changes';
import { stripStatus } from './continuity';
import { nativeText } from './native-text';

/** Pagoda calls the owner for three things only. */
export type NoticeKind = 'needs-you' | 'done' | 'failed';
/** A text of Pagoda's own with its values apart, or words that are shown as they are. */
export type NoticeBody = string | [string, ...string[]];
export interface Notice { kind: NoticeKind; target: NoticeTarget; title: string; body: NoticeBody }

/** Longer than most answers take, so nobody is called for a question they are reading. */
export const settleMs = 6_000;
/** A shorter run ends while its owner is still there. */
export const longRunMs = 20_000;

const titles = { 'needs-you': 'Needs you: {0}', done: 'Done: {0}', failed: 'Failed: {0}' } as const;
const short = (text: string, limit: number) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > limit ? line.slice(0, limit - 1).trimEnd() + '…' : line;
};
/** Markdown and the closing status line read as noise in a notification. */
const plain = (text: string) => stripStatus(text).replace(/```[^]*?(?:```|$)/g, ' ').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^[#>\s-]+|[*_`|]/gm, ' ');

export const changedFiles = (count: number): NoticeBody => count === 1 ? ['1 file changed'] : ['{0} files changed', String(count)];

export function question({ name, params }: Pick<ToolStep, 'name' | 'params'>): NoticeBody {
  if (name === 'run_command') return ['Run `{0}`?', short(String(params.command ?? ''), 120)];
  if (typeof params.path === 'string' && params.path) return ['Change {0}?', short(params.path, 120)];
  return ['Allow this step?'];
}

/** What a chat or task has to say when its reply ends. Nothing after a short run, after Stop, or while a step waits for an answer. */
export function threadNotice(thread: Thread, ranMs: number): Notice | undefined {
  const last = thread.messages.at(-1), target = { thread: thread.id }, { title } = thread;
  if (ranMs < longRunMs || last?.role !== 'assistant' || thread.steps?.some(step => step.status === 'pending')) return;
  if (last.status === 'error') return { kind: 'failed', target, title, body: last.error ?? '' };
  if (last.status !== 'done') return;
  if (thread.messages.at(-2)?.pausedAtLimit) return { kind: 'needs-you', target, title, body: last.text };
  const files = mergeChanges(workSteps(thread.steps ?? [], 'turn', currentTurn(thread.messages))).length;
  return { kind: 'done', target, title, body: files ? changedFiles(files) : plain(last.text) };
}

/** The one thing a Fleet task waits for. Empty while it needs nobody. */
function waitsFor(task: FleetTask | undefined) {
  if (!task) return '';
  if (task.approval) return 'approval:' + task.approval.id;
  if (task.question) return 'question:' + task.questionRevision;
  return task.status === 'needs-attention' ? 'stopped:' + task.turns.length + ':' + (task.error ?? '') : '';
}

/** Watches Fleet: calls the owner once for each thing a task waits for, and once when a long task ends. */
export class FleetNotices {
  readonly #seen = new Map<string, string>();
  readonly #since = new Map<string, number>();
  readonly #timers = new Set<ReturnType<typeof setTimeout>>();
  constructor(private readonly find: (id: string) => FleetTask | undefined, private readonly send: (notice: Notice) => void,
    private readonly answered: (target: NoticeTarget) => void = () => {}) {}

  /** Tasks that waited before Pagoda started are on screen already. */
  load(tasks: readonly FleetTask[]) { for (const task of tasks) this.#seen.set(task.id, waitsFor(task)); }

  #long(id: string) {
    const since = this.#since.get(id);
    this.#since.delete(id);
    return since !== undefined && Date.now() - since >= longRunMs;
  }

  done(task: FleetTask) {
    const files = task.agent?.changed?.count ?? task.edited?.length ?? 0;
    if (this.#long(task.id)) this.send({ kind: 'done', target: { task: task.id }, title: task.title, body: files ? changedFiles(files) : plain(task.turns.at(-1)?.text ?? '') });
  }

  observe(tasks: readonly FleetTask[]) {
    const ids = new Set(tasks.map(task => task.id));
    for (const id of [...this.#seen.keys(), ...this.#since.keys()]) if (!ids.has(id)) { this.#seen.delete(id); this.#since.delete(id); }
    for (const task of tasks) {
      const { id } = task, key = waitsFor(task), target = { task: id };
      if (task.status === 'running' && !this.#since.has(id)) this.#since.set(id, Date.now());
      else if (task.status === 'stopped') this.#since.delete(id);
      if (this.#seen.get(id) === key) continue;
      if (this.#seen.get(id)) this.answered(target);
      this.#seen.set(id, key);
      if (!key) continue;
      const failed = !task.approval && !task.question && Boolean(task.error);
      if (failed && !this.#long(id)) continue;
      const timer = setTimeout(() => {
        this.#timers.delete(timer);
        const now = this.find(id);
        if (!now || waitsFor(now) !== key) return;
        this.send({ kind: failed ? 'failed' : 'needs-you', target, title: now.title,
          body: now.approval ? now.approval.kind === 'run_command' ? question({ name: 'run_command', params: now.approval.params as ToolStep['params'] }) : now.approval.summary
            : now.question ?? (now.error || now.healthNote) });
      }, settleMs);
      timer.unref?.();
      this.#timers.add(timer);
    }
  }

  close() { for (const timer of this.#timers) clearTimeout(timer); this.#timers.clear(); }
}

/** What the window and the system do for a notice. */
export interface NoticeDesk {
  focused(): boolean;
  /** A system notification, or nothing where there is none. Windows holds it back during a focus session. */
  system(text: { title: string; body: string; silent: boolean }, open: () => void): { close(): void } | undefined;
  /** The same words inside the window. Without a notice, the one for this place goes away. */
  inside(target: NoticeTarget, notice?: OwnerNotice): void;
  beep(): void;
  open(target: NoticeTarget): void;
  sound(): NoticeSound;
}

const placeOf = (target: NoticeTarget) => 'task' in target ? 'task:' + target.task : 'thread:' + target.thread;

/** Shows one notice for each chat or task at a time, and only while the owner is looking elsewhere. */
export class Notices {
  #viewed = '';
  readonly #shown = new Map<string, { kind: NoticeKind; target: NoticeTarget; close(): void }>();
  constructor(private readonly desk: NoticeDesk) {}

  #views(target: NoticeTarget) { return this.desk.focused() && ('task' in target ? this.#viewed === 'fleet' : this.#viewed === target.thread); }

  /** What the window shows now: a chat or task by its id, "fleet" for the task list, or nothing of either. */
  viewing(place: string) { this.#viewed = place; this.seen(); }

  /** Takes away what the owner is looking at now. */
  seen() { for (const { target } of [...this.#shown.values()]) if (this.#views(target)) this.#clear(target); }

  /** Its question was answered somewhere else, such as on the phone. */
  answered(target: NoticeTarget) { if (this.#shown.get(placeOf(target))?.kind === 'needs-you') this.#clear(target); }

  #clear(target: NoticeTarget) {
    const place = placeOf(target), shown = this.#shown.get(place);
    this.#shown.delete(place);
    shown?.close();
  }

  show({ kind, target, title, body }: Notice) {
    if (this.#views(target)) return;
    // A newer notice about the same work replaces the older one.
    this.#clear(target);
    const text = { title: nativeText(titles[kind], short(title, 60)), body: typeof body === 'string' ? short(body, 200) : nativeText(...body) }, sound = this.desk.sound();
    let close: (() => void) | undefined;
    if (this.desk.focused()) {
      this.desk.inside(target, { target, ...text });
      if (sound === 'always') this.desk.beep();
      close = () => this.desk.inside(target);
    } else {
      const toast = this.desk.system({ ...text, silent: sound === 'never' }, () => { this.#clear(target); this.desk.open(target); });
      close = toast && (() => toast.close());
    }
    if (close) this.#shown.set(placeOf(target), { kind, target, close });
  }
}
