import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { AppData, HistoryPreview, Thread } from '../shared';
import type { HistoryBatch } from './history-import';
import { HistoryImportProblem } from './history-import-problem';

const reviewLifetime = 300_000;
const failed = 'Pagoda couldn’t finish reading this history. Try a smaller conversation file.';

export function historyWorker(source: string, ids: string[], signal: AbortSignal): Promise<HistoryBatch | undefined> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return resolve(undefined);
    const worker = new Worker(join(__dirname, '../history-reader/index.cjs'), {
      workerData: { source, ids }, resourceLimits: { maxOldGenerationSizeMb: 192 },
    });
    let settled = false;
    const cancel = () => done();
    function done(batch?: HistoryBatch, error?: string) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      void worker.terminate().catch(() => undefined);
      if (error) reject(new Error(error));
      else resolve(batch);
    }
    const timer = setTimeout(() => done(undefined, failed), 45_000);
    signal.addEventListener('abort', cancel, { once: true });
    worker.once('message', result => done(result.batch, result.error));
    worker.once('error', () => done(undefined, failed));
    worker.once('exit', () => done(undefined, failed));
  });
}

type Pick = (ids: string[], signal: AbortSignal) => Promise<HistoryBatch | undefined>;
type Selection = { request: string; controller: AbortController;
  review?: { token: string; chats: Thread[]; current: (owner: AppData) => boolean; expires: number; timer: NodeJS.Timeout } };

/** One expiring, single-use preview. IPC never takes a path or chat content from the renderer. */
export class HistoryReview {
  private selection?: Selection;
  private pending?: Promise<void>;
  get saving() { return this.pending; }

  cancel(request?: string) {
    const selected = this.selection;
    if (!selected || request !== undefined && request !== selected.request) return;
    this.selection = undefined;
    selected.controller.abort();
    clearTimeout(selected.review?.timer);
  }

  async choose(request: string, data: AppData, pick: Pick): Promise<HistoryPreview | undefined> {
    if (this.pending) throw new HistoryImportProblem('historyImport.savePending');
    this.cancel();
    const selected: Selection = { request, controller: new AbortController() };
    this.selection = selected;
    const ids = new Set(data.threads.map(thread => thread.id));
    const current = (owner: AppData) => owner === data && ids.size === data.threads.length &&
      data.threads.every(thread => ids.has(thread.id));
    try {
      const batch = await pick([...ids].filter(id => id.startsWith('import-')), selected.controller.signal);
      if (this.selection !== selected || !batch) return;
      if (!current(data)) throw new HistoryImportProblem('historyImport.previewExpired');
      const { chats, duplicates, skipped, older } = batch;
      const token = chats.length ? randomUUID() : undefined;
      if (token) {
        selected.review = { token, chats, current, expires: Date.now() + reviewLifetime,
          timer: setTimeout(() => this.cancel(request), reviewLifetime).unref() };
      }
      return { token, count: chats.length, duplicates, skipped, older, latest: chats[0]?.updated,
        messages: chats.reduce((n, chat) => n + chat.messages.length, 0) };
    } finally {
      if (!selected.review && this.selection === selected) this.cancel();
    }
  }

  async confirm(token: string, data: AppData, save: (next: AppData) => Promise<void>): Promise<Thread[]> {
    const review = this.selection?.review;
    if (!review || token !== review.token) throw new HistoryImportProblem('historyImport.previewExpired');
    this.cancel();
    if (Date.now() >= review.expires || !review.current(data)) throw new HistoryImportProblem('historyImport.previewExpired');
    const chats = review.chats;
    // Publish only after the atomic profile replacement. Normal writes wait for this
    // result, then snapshot live state, so concurrent edits cannot drop or leak a batch.
    this.pending = save({ ...data, threads: [...data.threads, ...chats] }).then(() => {
      data.threads.push(...chats);
    });
    try { await this.pending; return chats; }
    finally { this.pending = undefined; }
  }
}
