/**
 * Plain status words for continuity, shared by chats and fleet tasks.
 * Kept free of Node and React imports so the main process, the renderer and the tests can all use it.
 */

/** The note stored on a reply that Orbit restarted after a silent stretch. */
export function restartNote(stallSeconds: number): string {
  return `No response for ${stallSeconds} seconds. Orbit is asking the model to continue.`;
}

/** The first wait before a retry; each later retry waits twice as long. */
export const retryBaseMs = 30_000;
/** No retry waits longer than this. */
export const retryCapMs = 5 * 60_000;

/** Wait before retry number `attempt` (1 for the first retry): 30 s, 60 s, 2 min, 4 min, then 5 min. */
export function retryDelayMs(attempt: number): number {
  const n = Math.max(1, Math.floor(attempt));
  return Math.min(retryCapMs, retryBaseMs * 2 ** (n - 1));
}

export type WatchLabel = 'Watching' | 'Restarted' | 'Needs you' | 'Paused' | 'Done' | 'Off';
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
  /** Silent replies that Orbit restarted for this reply. */
  restarts?: number;
  /** Automatic continuations this reply triggered. */
  continuation?: number;
  /** The reply stopped because the step limit was reached. */
  pausedAtLimit?: boolean;
  budgetReached?: boolean;
  /** The provider stopped the reply at its output limit. */
  outputLimit?: boolean;
  resumed?: boolean;
  /** The stored error text, shown as the detail when the reply failed. */
  error?: string;
  /** Seconds until Orbit retries a reply it restarted. */
  retryInSeconds?: number;
  /** The silence limit in seconds, so the detail can say it plainly. */
  stallSeconds: number;
}

/**
 * The status of the latest reply in a chat. Returns nothing for a plain reply that needed no watching,
 * so ordinary conversation stays quiet.
 */
export function replyWatch(facts: ReplyFacts): WatchView | undefined {
  const restarts = facts.restarts ?? 0;
  const steps = facts.continuation ?? 0;
  if (facts.status === 'streaming') {
    if (!facts.enabled) return { label: 'Off', detail: 'Auto-continue is off. A silent reply will not restart.', tone: 'quiet' };
    if (facts.resend === false) return { label: 'Off', detail: 'Orbit won’t resend this on its own, because the service may charge again.', tone: 'quiet' };
    if (facts.retryInSeconds) return { label: 'Restarted', detail: 'Retrying in ' + facts.retryInSeconds + ' s.', tone: 'active' };
    if (facts.resumed) return { label: 'Restarted', detail: 'Continuing your interrupted reply.', tone: 'active' };
    if (restarts > 0) return { label: 'Restarted', detail: `Silent for ${facts.stallSeconds} seconds, so Orbit restarted it.`, tone: 'active' };
    return { label: 'Watching', detail: `Orbit restarts this reply if it goes silent for ${facts.stallSeconds} seconds.`, tone: 'active' };
  }
  if (facts.budgetReached) return { label: 'Needs you', detail: 'Time budget reached. Resume for another run.', tone: 'attention' };
  if (facts.status === 'error' && facts.error === restartNote(facts.stallSeconds)) {
    const wait = facts.retryInSeconds ? ` Retrying in ${facts.retryInSeconds} s.` : '';
    return { label: 'Restarted', detail: `Silent for ${facts.stallSeconds} seconds, so Orbit restarted it.${wait}`, tone: 'active' };
  }
  if (facts.status === 'error') return { label: 'Needs you', detail: facts.error ?? 'The reply stopped with an error. Send a message to try again.', tone: 'attention' };
  if (facts.status === 'cancelled') return { label: 'Paused', detail: 'You stopped this reply. Send a message to continue.', tone: 'quiet' };
  if (facts.pausedAtLimit) return { label: 'Needs you', detail: 'Paused after several steps. Send a message to continue.', tone: 'attention' };
  if (facts.outputLimit) return { label: 'Needs you', detail: 'The model reached its output limit, so this reply ends early. Send a message to continue.', tone: 'attention' };
  if (facts.resumed) return { label: 'Done', detail: 'Finished the interrupted reply.', tone: 'quiet' };
  if (restarts > 0 || steps > 0) {
    const parts = [steps > 0 ? `${steps} automatic ${steps === 1 ? 'step' : 'steps'}` : '', restarts > 0 ? `${restarts} ${restarts === 1 ? 'restart' : 'restarts'}` : ''].filter(Boolean);
    return { label: 'Done', detail: `Finished after ${parts.join(' and ')}.`, tone: 'quiet' };
  }
  return undefined;
}

/** The task states the fleet screen already tracks, in the same plain words. */
export type FleetWatchStatus = 'queued' | 'waiting-key' | 'running' | 'paused' | 'needs-attention' | 'done' | 'stopped';

export function fleetWatch(status: FleetWatchStatus, restarts = 0): WatchView {
  switch (status) {
    case 'running':
      return restarts > 0
        ? { label: 'Restarted', detail: 'Orbit restarted this task after a silent step.', tone: 'active' }
        : { label: 'Watching', detail: 'Orbit is watching this task and will restart it if it stalls.', tone: 'active' };
    case 'queued':
    case 'waiting-key':
      return { label: 'Watching', detail: status === 'queued' ? 'Waiting to start.' : 'Waiting for a free key.', tone: 'quiet' };
    case 'needs-attention':
      return { label: 'Needs you', detail: 'Orbit needs an answer or a decision before it can go on.', tone: 'attention' };
    case 'paused':
      return { label: 'Paused', detail: 'Paused. Resume to continue.', tone: 'quiet' };
    case 'stopped':
      return { label: 'Paused', detail: 'Stopped. Resume to start again.', tone: 'quiet' };
    case 'done':
      return { label: 'Done', detail: 'Finished.', tone: 'quiet' };
  }
}
