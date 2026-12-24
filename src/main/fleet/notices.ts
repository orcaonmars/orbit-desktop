import type { FleetTask } from '../../fleet-types';

/** What Orbit tells the owner about a task while its window is in the background. */
export type FleetNotice = { kind: 'done'; title: string; files: number } | { kind: 'needs-you' | 'failed'; title: string; action: string };

/** Longer than Full autonomy takes to answer by itself, so nobody is called for a step that is already approved. */
const settleMs = 2000;
const short = (text: string, limit: number) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > limit ? line.slice(0, limit - 1).trimEnd() + '…' : line;
};

/** The one thing a task waits for. Empty while it needs nobody. */
function waitsFor(task: FleetTask | undefined) {
  if (!task) return '';
  if (task.approval) return 'approval:' + task.approval.id;
  if (task.question) return 'question:' + task.questionRevision;
  return task.status === 'needs-attention' ? 'stopped:' + task.turns.length + ':' + (task.error ?? '') : '';
}

/** The notification's text with its values apart, so it can be shown in the chosen language. */
export function noticeText(notice: FleetNotice): [string, ...string[]] {
  const title = short(notice.title, 60);
  if (notice.kind !== 'done') return [notice.kind === 'failed' ? 'Failed · {0} · {1}' : 'Needs you · {0} · {1}', title, short(notice.action, 120)];
  if (!notice.files) return ['Done · {0}', title];
  return [notice.files === 1 ? 'Done · {0} · 1 file changed' : 'Done · {0} · {1} files changed', title, String(notice.files)];
}

/** Calls the owner once for each thing a task waits for, and once when it is done. */
export class FleetNotices {
  readonly #seen = new Map<string, string>();
  readonly #timers = new Set<ReturnType<typeof setTimeout>>();
  constructor(private readonly find: (id: string) => FleetTask | undefined, private readonly send: (notice: FleetNotice) => void) {}

  /** Tasks that waited before Orbit started are on screen already. */
  load(tasks: readonly FleetTask[]) { for (const task of tasks) this.#seen.set(task.id, waitsFor(task)); }

  done(task: FleetTask) {
    this.send({ kind: 'done', title: task.title, files: task.agent?.changed?.count ?? task.edited?.length ?? 0 });
  }

  observe(tasks: readonly FleetTask[]) {
    const ids = new Set(tasks.map(task => task.id));
    for (const id of this.#seen.keys()) if (!ids.has(id)) this.#seen.delete(id);
    for (const task of tasks) {
      const { id } = task, key = waitsFor(task);
      if (this.#seen.get(id) === key) continue;
      this.#seen.set(id, key);
      if (!key) continue;
      const timer = setTimeout(() => {
        this.#timers.delete(timer);
        const now = this.find(id);
        if (!now || waitsFor(now) !== key) return;
        const failed = !now.approval && !now.question && now.error;
        this.send({ kind: failed ? 'failed' : 'needs-you', title: now.title, action: now.approval?.summary ?? now.question ?? (now.error || now.healthNote) });
      }, settleMs);
      timer.unref?.();
      this.#timers.add(timer);
    }
  }

  close() { for (const timer of this.#timers) clearTimeout(timer); this.#timers.clear(); }
}
