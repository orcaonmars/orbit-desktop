import type { FleetTask } from '../../fleet-types';
import { observe } from './fleet';
import { browserOwner, type FleetBrowser } from './steps';

const closed = 'The private browser closed. Open the page again after checking web access.';

function live(task: FleetTask | undefined): task is FleetTask {
  return Boolean(task?.browse && !task.readPage && task.status !== 'paused' && task.status !== 'stopped' && task.status !== 'done'
    && (task.status !== 'needs-attention' || task.approval || task.question));
}

/** A turn can be waiting on its provider or its checkpoint when the owner changes web access. */
export class FleetBrowsers {
  readonly #sessions = new Map<string, { task: FleetTask; grant: FleetTask['browse']; browser: FleetBrowser; close: () => void }>();
  constructor(private readonly current: () => FleetBrowser | undefined, private readonly report?: (error: unknown) => void) {}

  forTask(task: FleetTask): FleetBrowser | undefined {
    if (!live(task)) return;
    const raw = this.current();
    if (!raw) { this.close(task.id); return; }
    const existing = this.#sessions.get(task.id);
    const grant = task.browse;
    if (existing?.task === task && existing.grant === grant) return existing.browser;
    if (existing) this.close(task.id);
    const owner = browserOwner(task);
    const controller = new AbortController();
    const check = (requested: string) => {
      if (requested !== owner || controller.signal.aborted || !live(task) || task.browse !== grant || !this.current()) throw new Error(closed);
    };
    const guard = (requested: string, operation?: AbortSignal) => {
      check(requested);
      operation?.throwIfAborted();
      return operation ? AbortSignal.any([controller.signal, operation]) : controller.signal;
    };
    const browser: FleetBrowser = {
      open: async (requested, url, operation, tab) => {
        const signal = guard(requested, operation);
        const result = await raw.open(owner, url, signal, tab);
        signal.throwIfAborted();
        check(requested);
        return result;
      },
      act: async (requested, action, ref, text, submit, expected, operation, tab) => {
        const signal = guard(requested, operation);
        const result = await raw.act(owner, action, ref, text, submit, expected, signal, tab);
        signal.throwIfAborted();
        check(requested);
        return result;
      },
      page: requested => { check(requested); return raw.page(owner); },
      close: requested => { if (requested === owner && !controller.signal.aborted) this.close(task.id); },
    };
    this.#sessions.set(task.id, { task, grant, browser, close: () => {
      controller.abort(new Error(closed));
      raw.close(owner);
    } });
    return browser;
  }

  private close(id: string) {
    const session = this.#sessions.get(id);
    this.#sessions.delete(id);
    observe(session?.close, this.report);
  }

  releaseEnded(find: (id: string) => FleetTask | undefined) {
    for (const [id, session] of this.#sessions) {
      const task = find(id);
      if (!live(task) || session.task !== task || session.grant !== task.browse) this.close(id);
    }
  }

  closeAll() {
    for (const id of this.#sessions.keys()) this.close(id);
  }
}
