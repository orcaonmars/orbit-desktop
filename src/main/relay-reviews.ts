import { randomUUID } from 'node:crypto';
import { relayRoute, type RelayReview } from '../relay';
import type { AppData } from '../shared';
import type { RelayAccess } from './relay-chat';
import { RelayCooldowns } from './relay-policy';

const lifetime = 120_000;

/** This gate belongs to the main desktop window. The window never supplies request content. */
export class RelayReviews {
  #pending?: { token: string; finish: (approved: boolean) => void };
  #revision = new AbortController();
  #waits = new RelayCooldowns();
  #edits = 0;

  constructor(private post: (review?: RelayReview) => boolean) {}

  decide(token: unknown, approved: unknown) {
    const pending = this.#pending;
    if (pending && token === pending.token) pending.finish(approved === true);
  }

  invalidate() {
    this.#revision.abort();
    this.#revision = new AbortController();
    this.#pending?.finish(false);
  }

  /** Keep even a same-name credential write from racing the lookup after review. */
  async edit<T>(change: () => Promise<T>) {
    this.#edits++;
    this.invalidate();
    this.#waits.forgetKeys();
    try { return await change(); }
    finally { this.#edits--; this.invalidate(); }
  }

  async save(input: unknown, data: AppData, persist: () => Promise<void>) {
    if (this.#edits) throw new Error('Wait for the model to finish saving.');
    const route = input === null ? undefined : relayRoute(input, data.connections);
    if (input !== null && !route) throw new Error('Check each model and save your order again.');
    return this.edit(async () => {
      const previous = data.relay;
      data.relay = route;
      try { await persist(); }
      catch (error) { data.relay = previous; throw error; }
      return route;
    });
  }

  access(chat: string, read: RelayAccess['read']): RelayAccess | undefined {
    if (this.#edits) return;
    const revision = this.#revision.signal;
    return { revision, read, waits: this.#waits, review: (share, stop) => {
      const signal = AbortSignal.any([revision, stop]);
      if (signal.aborted || this.#pending) return Promise.resolve(false);
      return new Promise<boolean>(resolve => {
        const token = randomUUID();
        const expires = Date.now() + lifetime;
        const cancel = () => finish(false);
        const timer = setTimeout(cancel, lifetime);
        const finish = (approved: boolean) => {
          if (this.#pending?.token !== token) return;
          this.#pending = undefined;
          clearTimeout(timer);
          signal.removeEventListener('abort', cancel);
          try { this.post(); } catch { /* A closed owner cannot receive the dismissal. */ }
          resolve(approved && !signal.aborted && Date.now() < expires);
        };
        this.#pending = { token, finish };
        signal.addEventListener('abort', cancel, { once: true });
        try { if (!this.post({ chat, token, share })) cancel(); } catch { cancel(); }
      });
    } };
  }
}
