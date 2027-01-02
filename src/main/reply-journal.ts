import { createHash } from 'node:crypto';
import { defaultContinuity, type AppData, type Connection, type Message, type ReplyJournal, type Thread } from '../shared';
import { budgetExpired, deadline, validBudget } from '../time-budget';
import { onThisPc, providerBinding } from './provider';
import { stallRetries } from './continuity';

export const closingReply = Symbol('Pagoda closed');
export const maxLaunches = 2;
export const continueReply = 'Continue the unfinished answer from its exact last character. Return only the missing part. Do not repeat or introduce the answer.';

/** Carry the position of a numbered list without quoting its contents in the retry instruction. */
export function continuationPrompt(partial: string) {
  const lines = partial.slice(-4096).trimEnd().split(/\r?\n/).filter(line => line.trim());
  const item = /^([1-9]\d{0,5})([.)])(?:[ \t]|$)/;
  const current = item.exec(lines.at(-1) ?? '');
  const prior = item.exec(lines.at(-2) ?? '');
  if (!current || !prior || current[2] !== prior[2] || Number(current[1]) !== Number(prior[1]) + 1
      || partial.includes('```') || partial.includes('~~~')) return continueReply;
  const next = Number(current[1]) + 1;
  return continueReply + ' Complete the entire original request in this reply, including all remaining items and any requested ending.'
    + ' List item ' + current[1] + ' has already started. Supply its missing text with any needed leading space or newline.'
    + ' Continue the numbering from ' + next + current[2] + ' through the requested end of the list.';
}

/** Keep the bookmark in the same atomic write as the answer. Never copy a URL, key or transcript into it. */
function source(thread: Thread, connection: Connection, message: Message) {
  return createHash('sha256').update(JSON.stringify([thread.id, thread.messages.at(-2)?.id, message.id,
    connection.id, providerBinding(connection), connection.model, thread.model, thread.projectId, thread.options?.budgetMinutes])).digest('hex');
}

export function bookmark(thread: Thread, connection: Connection, message: Message, retries: number, launches: number,
  deadline?: number, retryAt?: number): ReplyJournal | undefined {
  // Nothing can be sent to an address Pagoda refuses, so there is nothing to continue. The request itself reports the problem.
  try { providerBinding(connection); } catch { return; }
  return { messageId: message.id, source: source(thread, connection, message), retries, launches, deadline, retryAt };
}

/** Accept only the active leaf. Other unfinished nodes are marked as cancelled during decoding. */
export function readBookmark(thread: Thread): ReplyJournal | undefined {
  const entry = thread.resume;
  const tail = thread.messages.at(-1);
  if (!entry || !tail || tail.budgetReached || !thread.connectionId || thread.mode !== 'chat' || thread.temporary || thread.archived || thread.finished ||
      thread.steps?.length || tail.role !== 'assistant' || tail.id !== entry.messageId || !tail.model || tail.toolCalls?.length ||
      tail.displayOnly || !thread.messages.some(message => message.role === 'user') ||
      (tail.status !== 'streaming' && !(entry.stalled === true && tail.status === 'error')) ||
      typeof entry.source !== 'string' || !/^[0-9a-f]{64}$/.test(entry.source) ||
      !Number.isInteger(entry.retries) || entry.retries < 0 || entry.retries > stallRetries ||
      !Number.isInteger(entry.launches) || entry.launches < 0 || entry.launches > maxLaunches ||
      (entry.stalled !== undefined && typeof entry.stalled !== 'boolean') ||
      (entry.stalled && (entry.retries !== stallRetries || tail.status !== 'error')) ||
      (entry.retryAt !== undefined && (!entry.retries || !Number.isSafeInteger(entry.retryAt) || entry.retryAt < 0)) ||
      (entry.deadline !== undefined && (!Number.isSafeInteger(entry.deadline) || entry.deadline <= 0)) ||
      (validBudget(thread.options?.budgetMinutes) !== (entry.deadline !== undefined))) return;
  const { messageId, source, retries, launches, deadline, retryAt } = entry;
  return { messageId, source, retries, launches, deadline, retryAt, stalled: entry.stalled === true };
}

// The user can change the next run's time limit, but Resume must never silently move a prompt.
function budgetSource(thread: Thread, connection: Connection, message: Message) {
  return createHash('sha256').update(JSON.stringify([thread.id, thread.mode, thread.projectId, message.id,
    connection.id, providerBinding(connection), connection.model, thread.model, thread.options?.plan])).digest('hex');
}

export function markBudgetReached(message: Message, thread: Thread, connection?: Connection) {
  message.status = 'error';
  message.budgetReached = true;
  message.error = budgetExpired;
  delete message.retryInSeconds;
  delete message.budgetSource;
  if (connection) {
    message.model = connection.model;
    message.budgetSource = budgetSource(thread, connection, message);
  }
}

/** Continue finishes a stopped reply in place, and only with the model and address that began it. */
export function markStopped(message: Message, thread: Thread, connection: Connection) {
  if (thread.mode !== 'chat' || !message.text || message.photoBatch) return;
  message.model = connection.model;
  message.budgetSource = budgetSource(thread, connection, message);
}

/** The reply a click may carry on with: paused at its time budget, or stopped in a chat. */
export const canResume = (message?: Message) => message?.role === 'assistant' &&
  Boolean(message.budgetReached ? message.status === 'error' : message.status === 'cancelled' && message.text && message.budgetSource);

export function budgetConnection(data: AppData, thread: Thread) {
  const last = thread.messages.at(-1);
  if (!canResume(last) || !last?.budgetSource || !last.model) return;
  const matches = data.connections.filter(item => item.id === thread.connectionId);
  if (matches.length !== 1) return;
  const connection = { ...matches[0], model: last.model };
  try {
    if (last.budgetSource === budgetSource(thread, connection, last)) return connection;
  } catch { /* A removed or invalid endpoint cannot receive the partial reply. */ }
}

/** Any saved thread waiting for its worker must survive another crash during startup. */
export function discardBookmark(thread: Thread) {
  const tail = thread.messages.at(-1);
  if (tail?.id === thread.resume?.messageId && tail && (tail.status === 'streaming' || thread.resume?.stalled && tail.status === 'error' && !tail.budgetReached)) {
    tail.status = 'error';
    tail.error = 'This reply was interrupted. Check the connection and retry when ready.';
    delete tail.retryInSeconds;
  }
  delete thread.resume;
}

/** Two chats at a time. Pagoda can start to close while a question is open; the bookmark then waits for the next opening. */
export async function recoverEach(threads: Thread[], { closing, ask, resume }: {
  closing: () => boolean; ask: (thread: Thread) => Promise<unknown>; resume: (thread: Thread) => Promise<void>;
}) {
  const pending = [...threads];
  const worker = async () => {
    while (pending.length && !closing()) {
      const thread = pending.shift()!;
      await ask(thread);
      if (closing()) return;
      await resume(thread);
    }
  };
  await Promise.all([worker(), worker()]);
}

/** Resume only this conversation on its original connection. Never use the newly selected default. */
export function recovery(data: AppData, thread: Thread, now: number) {
  const entry = readBookmark(thread);
  const message = thread.messages.at(-1);
  if (!entry || !message || !(data.continuity ?? defaultContinuity).autoContinue) return;
  const matches = data.connections.filter(item => item.id === thread.connectionId);
  if (matches.length !== 1 || !message.model) return;
  const connection = { ...matches[0], model: message.model };
  try {
    if (entry.source !== source(thread, connection, message)) return;
  } catch { return; }
  if (!onThisPc(connection) && !data.continuity?.resendHosted) {
    // The service may already have counted this request. Only the owner sends it again.
    if (connection.kind !== 'codex') message.usage ??= { costUnknown: true };
    return;
  }
  if (entry.deadline !== undefined) {
    if (entry.deadline <= now) { markBudgetReached(message, thread, connection); return; }
    const cap = deadline(thread.options?.budgetMinutes, now);
    if (!cap || entry.deadline > cap) return;
  }
  if (entry.launches >= maxLaunches || (entry.stalled && entry.launches > 0)) {
    message.status = 'error';
    message.error = 'Pagoda paused after repeated interruptions. Try again when your model is ready.';
    if (thread.resume) thread.resume.stalled = false;
    return;
  }
  return { connection, entry: { ...entry, launches: entry.launches + 1 } };
}

/** A resumed sentence sometimes restarts with its last few words, lowercasing the first letter. */
function endingPhrases(previous: string): string[] {
  const phrases: string[] = [];
  // Keep this bounded and conservative. A single repeated word or a code fragment can be intentional.
  if (previous.includes('~~~') || previous.includes('```')) return phrases;
  const tail = previous.slice(-192);
  const words = /(?:^|\s)([A-Za-z]+(?: [A-Za-z]+)+)$/.exec(tail)?.[1];
  if (!words || words.length < 12) return phrases;
  const item = /(?:^|\n)(\d{1,6}[.)] [A-Za-z]+(?: [A-Za-z]+)+)$/.exec(tail)?.[1];
  if (item) phrases.push(item);
  for (let end = words; end.length >= 12 && end.includes(' '); end = end.slice(end.indexOf(' ') + 1)) {
    phrases.push(end);
    if (/^[A-Z]/.test(end)) phrases.push(end[0].toLowerCase() + end.slice(1));
  }
  return phrases;
}

/** Prefer a complete replay of the answer. Otherwise check for a repeated phrase across chunks. */
export function joinContinuation(previous: string, write: (delta: string) => void) {
  let matched = 0;
  let comparing = Boolean(previous);
  let endings: string[] | undefined;
  let pending = '';
  return (delta: string, final = false) => {
    if (comparing) {
      const size = Math.min(previous.length - matched, delta.length);
      if (previous.startsWith(delta.slice(0, size), matched)) {
        matched += size;
        if (matched < previous.length && !final) return;
        delta = matched < previous.length ? previous.slice(0, matched) : delta.slice(size);
      } else {
        delta = previous.slice(0, matched) + delta;
        endings = endingPhrases(previous);
      }
      comparing = false;
    }
    if (endings) {
      const incoming = pending + delta;
      // Wait for a word boundary. Never trim a partial match or an intentional leading space.
      const phrase = endings.find(end => (!final && end.startsWith(incoming))
        || (incoming.startsWith(end) && /[\s.,!?]/.test(incoming.charAt(end.length))));
      if (phrase && incoming.length <= phrase.length) { pending = incoming; return; }
      delta = phrase ? incoming.slice(phrase.length) : incoming;
      endings = undefined;
      pending = '';
    }
    if (delta) write(delta);
  };
}

/** Save the first visible token and then at most one pending checkpoint per second. */
export function checkpointWriter(save: () => Promise<void>, enabled: () => boolean) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = -Infinity;
  const flush = () => {
    timer = undefined;
    if (!enabled()) return;
    last = Date.now();
    // The authoritative save at the end of a turn still propagates disk failures.
    void save().catch(() => undefined);
  };
  return {
    changed() {
      if (timer || !enabled()) return;
      const delay = last + 1000 - Date.now();
      if (delay <= 0) flush();
      else timer = setTimeout(flush, delay);
    },
    dispose() { clearTimeout(timer); },
  };
}
