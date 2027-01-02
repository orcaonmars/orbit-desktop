import type { McpServerConfig, McpSession, McpToolResult } from './client';

/** A tool server nobody used for this long is closed. The next call starts it again. */
export const serverIdleMs = 10 * 60_000;
/** More than this at once closes the one that was used longest ago. */
export const maxRunning = 24;

/** Who a running server belongs to. Another task or another project never gets the same one. */
export interface ServerOwner { task: string; project?: string }

interface Running {
  task: string;
  config: string;
  token?: string;
  session: McpSession;
  ready: Promise<void>;
  calls: number;
  used: number;
  idle?: ReturnType<typeof setTimeout>;
}

const keyOf = (server: string, { task, project }: ServerOwner) => JSON.stringify([server, task, project ?? '']);

/** The tool servers that stay open between calls: at most one for each configured server and task. */
export class RunningServers {
  readonly #running = new Map<string, Running>();
  readonly #start: (config: McpServerConfig, token?: string) => McpSession;
  readonly #idleMs: number;

  constructor(start: (config: McpServerConfig, token?: string) => McpSession, idleMs = serverIdleMs) {
    this.#start = start;
    this.#idleMs = idleMs;
  }

  get size() { return this.#running.size; }

  /**
   * Calls a tool on the task's own server, started first if it isn't running. A call that was cut short closes the
   * server, because nobody knows what it is still doing. Such a call is never repeated: it may have done its work.
   */
  async call(server: string, owner: ServerOwner, settings: { config: McpServerConfig; revision: string; token?: string },
    tool: string, args: Record<string, unknown>, limitMs: number, signal?: AbortSignal): Promise<McpToolResult> {
    const key = keyOf(server, owner);
    for (let again = false; ; again = true) {
      signal?.throwIfAborted();
      const found = this.#running.get(key);
      if (found && (!found.session.alive || found.config !== settings.revision || found.token !== settings.token)) this.#close(key, found);
      const kept = this.#running.get(key);
      const entry = kept ?? this.#open(key, owner, settings);
      clearTimeout(entry.idle);
      entry.calls++;
      const stop = () => this.#close(key, entry);
      const timer = setTimeout(stop, limitMs);
      signal?.addEventListener('abort', stop, { once: true });
      try {
        await entry.ready;
        return await entry.session.callTool(tool, args);
      } catch (error) {
        // Only a web server can say that it dropped an old session, and then it did nothing with the call.
        if (kept && !again && entry.session.refused && !signal?.aborted) { this.#close(key, entry); continue; }
        throw error;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', stop);
        entry.calls--;
        entry.used = Date.now();
        if (!entry.session.alive) this.#close(key, entry);
        else if (!entry.calls && this.#running.get(key) === entry) this.#rest(key, entry);
      }
    }
  }

  #open(key: string, owner: ServerOwner, { config, revision, token }: { config: McpServerConfig; revision: string; token?: string }) {
    if (this.#running.size >= maxRunning) {
      const [oldest] = [...this.#running].filter(([, item]) => !item.calls).sort(([, a], [, b]) => a.used - b.used);
      if (oldest) this.#close(...oldest);
    }
    const session = this.#start(config, token);
    const ready = session.start();
    const entry: Running = { task: owner.task, config: revision, token, session, ready, calls: 0, used: Date.now() };
    ready.catch(() => this.#close(key, entry));
    this.#running.set(key, entry);
    return entry;
  }

  #rest(key: string, entry: Running) {
    entry.idle = setTimeout(() => this.#close(key, entry), this.#idleMs);
    entry.idle.unref();
  }

  #close(key: string, entry: Running, now = false) {
    clearTimeout(entry.idle);
    if (this.#running.get(key) === entry) this.#running.delete(key);
    entry.session.close(now);
  }

  /** The task ended, so its servers do too. */
  endTask(task: string) {
    for (const [key, entry] of [...this.#running]) if (entry.task === task) this.#close(key, entry);
  }

  /** Closes every server whose settings changed or that was taken out of the settings. */
  keep(revisions: ReadonlySet<string>) {
    for (const [key, entry] of [...this.#running]) if (!revisions.has(entry.config)) this.#close(key, entry);
  }

  closeAll(now = false) {
    for (const [key, entry] of [...this.#running]) this.#close(key, entry, now);
  }
}
