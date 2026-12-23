import type { Mode } from '../shared';
import { assess, inlineStatus, nudgeFor, nudges, parseStatus, type TurnSummary } from './fleet/monitor';
import { defaultContinuity, stallChoices, type ContinuitySettings } from '../shared';

/**
 * Continuity for chats and agent runs, built on the same rules as fleet tasks (`fleet/monitor.ts`).
 * Plan and Act replies are asked to end with a STATUS line, so a run that stops early can continue
 * on its own. Plain chat is not asked for a status line, so it only gets the stall watchdog.
 */

/** A reply that sends no text for this long is treated as stalled, unless the owner chose another limit. */
export const stallMs = defaultContinuity.stallSeconds * 1000;
/** How many times one user message may be retried after a stall before Orbit stops. */
export const stallRetries = 2;
/** How many automatic continuations one user message may trigger, in addition to the normal turn limit. */
export const continuationLimit = 6;

/** Added to the system prompt for Plan and Act, never for plain chat. */
export const continuityInstruction = [
  'Work toward the goal one concrete step at a time.',
  'End every reply with one line: STATUS: CONTINUE if the goal is not finished and you have more steps to take, or STATUS: DONE when it is fully met.',
].join(' ');

export function instructionFor(mode: Mode): string | undefined {
  return mode === 'chat' ? undefined : continuityInstruction;
}

/** Removes the trailing STATUS line so the person never sees the control word. */
export function stripStatus(text: string): string {
  return text.replace(inlineStatus, '').replace(/\n?^\s*\**\s*STATUS\s*:\s*\**\s*(CONTINUE|DONE)\b.*$/gim, '').trimEnd();
}

/** Reads continuity settings from a saved file or from the settings screen. Anything else is rejected. */
export function continuityOptions(value: unknown): ContinuitySettings | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const { autoContinue, stallSeconds, resendHosted } = value as Record<string, unknown>;
  if (typeof autoContinue !== 'boolean') return undefined;
  if (!(stallChoices as readonly unknown[]).includes(stallSeconds)) return undefined;
  return { autoContinue, stallSeconds: stallSeconds as number, ...(resendHosted === true ? { resendHosted } : {}) };
}

/** The text of the latest user message, which is the goal a run is judged against. */
export function lastGoal(messages: readonly { role: string; text: string; displayOnly?: boolean }[]): string {
  return messages.filter(message => message.role === 'user' && !message.displayOnly).at(-1)?.text ?? '';
}

export interface ContinuationInput {
  /** The user's message that started this run. */
  goal: string;
  /** Replies finished so far in this run, oldest first. */
  replies: TurnSummary[];
  /** The reply that just finished, before its STATUS line was removed. */
  latest: string;
  /** Automatic continuations already used for this user message. */
  used: number;
  /** Whether the run may continue at all (turn budget left, not cancelled). */
  allowed: boolean;
}

export type ContinuationDecision =
  | { action: 'stop'; note?: undefined }
  | { action: 'continue'; nudge: string; health: 'healthy' | 'looping' | 'drifting' | 'finished' };

/** Decide whether a finished reply should be followed by an automatic continuation, and with what instruction. */
export function continuationFor(input: ContinuationInput): ContinuationDecision {
  const status = parseStatus(input.latest);
  if (!input.allowed || status !== 'continue' || input.used >= continuationLimit) return { action: 'stop' };
  const assessment = assess({ goal: input.goal, turns: input.replies, running: false, now: 0, lastActivity: 0, stallMs });
  if (assessment.health === 'finished') return { action: 'stop' };
  const health = assessment.health === 'looping' || assessment.health === 'drifting' ? assessment.health : 'healthy';
  return { action: 'continue', nudge: nudgeFor(health, true), health };
}

/** Resolves after `ms`, or as soon as the signal aborts. Never rejects, so a stop during the wait is handled by the caller. */
export function pauseFor(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise(resolve => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
  });
}

/** The instruction used after a stalled attempt. */
export const stalledNudge = nudges.stalled;

/** Tracks how long a stream has been silent. The caller aborts the attempt when `stalled()` becomes true. */
export class StallWatch {
  private last: number;
  private fired = false;
  private paused = false;

  constructor(private readonly now: () => number = () => performance.now(), private readonly limit = stallMs) {
    this.last = now();
  }

  touch() { this.last = this.now(); }

  /** A provider that says it is waiting (for example after a rate limit) is not stalled. */
  pause(on: boolean) {
    this.paused = on;
    if (!on) this.touch();
  }

  /** Returns true once, the first time the silence passes the limit. */
  check(): boolean {
    if (this.fired || this.paused || this.now() - this.last <= this.limit) return false;
    this.fired = true;
    return true;
  }

  get stalled() { return this.fired; }
}
