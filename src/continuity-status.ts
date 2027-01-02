/**
 * Plain status words for continuity, shared by chats and fleet tasks.
 * Kept free of Node and React imports so the main process, the renderer and the tests can all use it.
 */

/** The note stored on a reply that Pagoda restarted after a silent stretch. */
export function restartNote(stallSeconds: number): string {
  return `No reply for ${stallSeconds} seconds. Pagoda is asking the model to continue.`;
}

/** How many times one user message may be retried after a stall before Pagoda stops. */
export const stallRetries = 2;
/** The first wait before a retry; each later retry waits twice as long. */
export const retryBaseMs = 30_000;
/** No retry waits longer than this. */
export const retryCapMs = 5 * 60_000;

/** Wait before retry number `attempt` (1 for the first retry): 30 s, 60 s, 2 min, 4 min, then 5 min. */
export function retryDelayMs(attempt: number): number {
  const n = Math.max(1, Math.floor(attempt));
  return Math.min(retryCapMs, retryBaseMs * 2 ** (n - 1));
}

export type WatchLabel = 'Watching' | 'Restarted' | 'Needs you' | 'Done' | 'Off';
export type WatchTone = 'quiet' | 'active' | 'attention';

export interface WatchView {
  label: WatchLabel;
  detail: string;
  tone: WatchTone;
}

/** What a chat reply has recorded so far. Fields mirror the stored message. */
export interface ReplyFacts {
  enabled: boolean;
  /** False when a hosted service answers and the owner has not agreed to resend there. */
  resend?: boolean;
  status?: 'streaming' | 'done' | 'cancelled' | 'error';
  /** Silent replies that Pagoda restarted for this reply. */
  restarts?: number;
  /** Automatic continuations this reply triggered. */
  continuation?: number;
  /** The reply stopped because the step limit was reached. */
  pausedAtLimit?: boolean;
  budgetReached?: boolean;
  /** The provider stopped the reply at its output limit. */
  outputLimit?: boolean;
  /** Older messages that were not sent, because they didn't fit. */
  leftOut?: number;
  resumed?: boolean;
  /** The stored error text, shown as the detail when the reply failed. */
  error?: string;
  /** Seconds until Pagoda retries a reply it restarted. */
  retryInSeconds?: number;
  /** The silence limit in seconds, so the detail can say it plainly. */
  stallSeconds: number;
}

/** Each label has one tone. */
const view = (label: WatchView['label'], detail: string): WatchView =>
  ({ label, detail, tone: label === 'Needs you' ? 'attention' : label === 'Off' || label === 'Done' ? 'quiet' : 'active' });

/**
 * The status of the latest reply in a chat. Returns nothing for a plain reply that needed no watching,
 * so ordinary conversation stays quiet.
 */
export function replyWatch(facts: ReplyFacts): WatchView | undefined {
  const restarts = facts.restarts ?? 0;
  const steps = facts.continuation ?? 0;
  if (facts.status === 'streaming') {
    if (!facts.enabled) return view('Off', 'Auto-continue is off. A silent reply will not restart.');
    // Nothing to report yet. If the reply goes silent, it ends with its own message and Try again.
    if (facts.resend === false) return;
    if (facts.retryInSeconds) return view('Restarted', 'Retrying in ' + facts.retryInSeconds + ' s.');
    if (facts.resumed) return view('Restarted', 'Continuing your interrupted reply.');
    if (restarts > 0) return view('Restarted', `Silent for ${facts.stallSeconds} seconds, so Pagoda restarted it.`);
    return view('Watching', `Pagoda restarts this reply if it goes silent for ${facts.stallSeconds} seconds.`);
  }
  if (facts.budgetReached) return view('Needs you', 'Time budget reached. Resume for another run.');
  if (facts.status === 'error' && facts.error === restartNote(facts.stallSeconds)) {
    const wait = facts.retryInSeconds ? ` Retrying in ${facts.retryInSeconds} s.` : '';
    return view('Restarted', `Silent for ${facts.stallSeconds} seconds, so Pagoda restarted it.${wait}`);
  }
  if (facts.status === 'error') return view('Needs you', facts.error ?? 'The reply stopped with an error. Send a message to try again.');
  // A stopped reply says so below its text, next to Continue.
  if (facts.status === 'cancelled') return;
  if (facts.pausedAtLimit) return view('Needs you', 'Paused after several steps. Send a message to continue.');
  if (facts.outputLimit) return view('Needs you', 'The model reached its output limit, so this reply ends early. Send a message to continue.');
  if (facts.resumed) return view('Done', 'Finished the interrupted reply.');
  if (restarts > 0 || steps > 0) {
    const parts = [steps > 0 ? `${steps} automatic ${steps === 1 ? 'step' : 'steps'}` : '', restarts > 0 ? `${restarts} ${restarts === 1 ? 'restart' : 'restarts'}` : ''].filter(Boolean);
    return view('Done', `Finished after ${parts.join(' and ')}.`);
  }
  if (facts.leftOut) return view('Done', `Older messages not sent, too long: ${facts.leftOut}.`);
  return undefined;
}
