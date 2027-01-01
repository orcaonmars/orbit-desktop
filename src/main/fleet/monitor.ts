import { createHash } from 'node:crypto';
import type { FleetHealth } from '../../fleet-types';

/**
 * Pure checks that decide whether a running task is on track. The fleet calls these after
 * every turn and on each tick, then sends the nudge they suggest. Nothing here touches
 * the network or the clock, so every rule can be tested directly.
 */

export const interruptionNote = 'Step interrupted. Check the result before resuming. Changes will wait for review.';
export const interruptionNudge = 'The last step was interrupted. Check its result before proposing any more changes.';

const stopwords = new Set([
  'about', 'above', 'after', 'again', 'against', 'along', 'also', 'although', 'always', 'another', 'around', 'because',
  'before', 'being', 'below', 'between', 'could', 'during', 'each', 'either', 'every', 'from', 'further', 'given',
  'have', 'having', 'here', 'into', 'itself', 'just', 'like', 'make', 'more', 'most', 'must', 'myself', 'never',
  'next', 'none', 'nothing', 'only', 'other', 'others', 'over', 'part', 'please', 'put', 'rather', 'really', 'same',
  'shall', 'should', 'since', 'some', 'still', 'such', 'than', 'that', 'their', 'them', 'then', 'there', 'these',
  'they', 'this', 'those', 'through', 'today', 'under', 'until', 'upon', 'used', 'using', 'very', 'want', 'were',
  'what', 'when', 'where', 'which', 'while', 'will', 'with', 'within', 'without', 'would', 'your', 'yours',
]);

function words(text: string): string[] {
  return text.toLowerCase().match(/[a-z][a-z0-9]{3,}/g) ?? [];
}

/** The most distinctive words of a goal, in the order they first appear. */
export function goalKeywords(goal: string, limit = 12): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const word of words(goal)) {
    if (stopwords.has(word) || seen.has(word)) continue;
    seen.add(word);
    result.push(word);
    if (result.length === limit) break;
  }
  return result;
}

/** Share of the goal's keywords that appear in a reply, from 0 to 1. */
export function relevance(goal: string, reply: string): number {
  const keywords = goalKeywords(goal);
  if (!keywords.length) return 1;
  const present = new Set(words(reply));
  return keywords.filter(word => present.has(word)).length / keywords.length;
}

/** Jaccard similarity of the word sets of two replies, from 0 to 1. */
export function similarity(a: string, b: string): number {
  const first = new Set(words(a));
  const second = new Set(words(b));
  if (!first.size && !second.size) return 1;
  let shared = 0;
  for (const word of first) if (second.has(word)) shared += 1;
  const union = first.size + second.size - shared;
  return union === 0 ? 0 : shared / union;
}

// Some models omit the newline. Only accept the exact uppercase marker at the end of prose.
export const inlineStatus = /[ \t]\*{0,2}STATUS:[ \t]+(CONTINUE|DONE)\*{0,2}\s*$/;

/** Read the final status marker from a task reply. */
export function parseStatus(text: string): 'continue' | 'done' | undefined {
  const trailing = inlineStatus.exec(text);
  if (trailing) return trailing[1] === 'DONE' ? 'done' : 'continue';
  let found: 'continue' | 'done' | undefined;
  for (const match of text.matchAll(/^\s*\**\s*STATUS\s*:\s*\**\s*(CONTINUE|DONE)\b/gim)) {
    found = match[1].toUpperCase() === 'DONE' ? 'done' : 'continue';
  }
  return found;
}

/** Pull the most recent CHECKPOINT section out of a reply, if the model wrote one. */
export function extractCheckpoint(text: string): string | undefined {
  const matches = [...text.matchAll(/^\s*\**\s*CHECKPOINT\s*\**\s*:\s*\**\s*/gim)];
  const last = matches.at(-1);
  if (!last || last.index === undefined) return undefined;
  const body = text.slice(last.index + last[0].length).replace(inlineStatus, '').replace(/^\s*STATUS\s*:.*$/gim, '').trim();
  return body ? body.slice(0, 4000) : undefined;
}

export interface TurnSummary {
  text: string;
  status: 'done' | 'stalled' | 'failed';
}

export interface AssessmentInput {
  goal: string;
  /** Completed turns, oldest first. */
  turns: TurnSummary[];
  running: boolean;
  now: number;
  lastActivity: number;
  stallMs: number;
}

export interface Assessment {
  health: FleetHealth;
  note: string;
}

const minReplyForDrift = 200;
const minReplyForLoop = 80;
const loopSimilarity = 0.9;
const driftRelevance = 0.12;

/** Decide how a task looks right now. Stalls are checked first, then completion, loops and drift. */
export function assess(input: AssessmentInput): Assessment {
  if (input.running && input.now - input.lastActivity > input.stallMs) {
    const seconds = Math.round((input.now - input.lastActivity) / 1000);
    return { health: 'stalled', note: `No reply for ${seconds} seconds. Retrying with the checkpoint.` };
  }
  const last = input.turns.at(-1);
  if (last?.status === 'done' && parseStatus(last.text) === 'done') {
    return { health: 'finished', note: 'The model reported the goal as complete.' };
  }
  const recent = input.turns.filter(turn => turn.status === 'done').slice(-3);
  if (recent.length === 3 && recent.every(turn => turn.text.length >= minReplyForLoop)) {
    const [a, b, c] = recent.map(turn => turn.text);
    if (similarity(a, b) >= loopSimilarity && similarity(b, c) >= loopSimilarity) {
      return { health: 'looping', note: 'The last three replies repeat each other.' };
    }
  }
  const latest = recent.slice(-2);
  if (latest.length === 2 && latest.every(turn => turn.text.length >= minReplyForDrift)
    && latest.every(turn => relevance(input.goal, turn.text) < driftRelevance)) {
    return { health: 'drifting', note: 'The last two replies do not mention the goal.' };
  }
  return { health: 'healthy', note: '' };
}

/** One tool step, kept only as digests so nothing a task read stays in memory. */
/** `wrote`: the step changed or tried to change a file. */
export interface StepMark { call: string; result: string; failed: boolean; wrote?: true }

const digest = (value: string) => createHash('sha256').update(value).digest('base64');
const sorted = (_key: string, value: unknown) => value && typeof value === 'object' && !Array.isArray(value)
  ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : 1)) : value;
/** Clock times and durations change on every run of the same failing test. Counts stay, because fewer failures is progress. */
const timeless = (value: string) => value.replace(/\d+(?:[.,]\d+)?\s?(?:ms|s|secs?|seconds?|mins?|minutes?)\b/gi, '').replace(/\d{1,2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?/g, '');

export function markStep(name: string, params: object, result: string): StepMark {
  return { call: digest(name + JSON.stringify(params, sorted)), result: digest(timeless(result)), failed: name === 'run_command' && !result.startsWith('Command completed.'),
    ...(name === 'write_file' || name === 'edit_file' ? { wrote: true as const } : {}) };
}

/** One reply that asked for several steps counts as one, so a wide look around isn't taken for going in circles. */
export function joinSteps(steps: readonly StepMark[]): StepMark | undefined {
  if (steps.length < 2) return steps[0];
  return { call: digest(steps.map(step => step.call).join()), result: digest(steps.map(step => step.result).join()), failed: steps.some(step => step.failed),
    ...(steps.some(step => step.wrote) ? { wrote: true as const } : {}) };
}

/** How many past steps the checks below look at. */
export const stepWindow = 12;

/** Why recent steps look stuck, or nothing. A repeated call only counts when its result is the same too. */
export function stuckSteps(steps: StepMark[]): string | undefined {
  const same = (a?: StepMark, b?: StepMark) => Boolean(a && b && a.call === b.call && a.result === b.result);
  const [a, b, c, d] = steps.slice(-4).reverse();
  if (same(a, b) && same(b, c)) return 'The same step ran three times with the same result.';
  if (same(a, c) && same(b, d) && !same(a, b)) return 'Two steps keep alternating with the same results.';
  if (a?.failed && steps.slice(0, -1).some(step => same(step, a))) return 'The same command failed twice in the same way.';
}

/** Steps in a row without a change before a lead worker is warned. After a warning, as many again end it. */
export const idleWindow = 8;
export const idleNote = 'The last ' + idleWindow + ' steps changed no file.';

/**
 * A worker that should change files but has only looked around for a whole window of steps. Each step was different, so
 * the checks above see nothing, yet the task isn't moving. The window is shorter than `stepWindow`, so a second time comes before the warning expires. Only for lead workers, whose task is one reviewable change.
 */
export function idleSteps(steps: StepMark[]): string | undefined {
  if (steps.length >= idleWindow && !steps.slice(-idleWindow).some(step => step.wrote)) return idleNote;
}

export const nudges = {
  idle: 'You have looked around enough. Make the change your part needs now, or finish and say what is missing.',
  stuck: 'Do not repeat it. Say what you learned from it, then take a different step. If you cannot continue, ask the owner or finish with what is missing.',
  start: 'Begin with the first concrete step toward the goal.',
  goOn: 'Continue toward the goal.',
  next: 'Continue with the next concrete step toward the goal.',
  looping: 'You repeated the same output. Do not restate it. Choose a different next step toward the goal, take it, and say what changed.',
  drifting: 'Your last replies drifted away from the goal. Return to it and give only the next step that moves the goal forward.',
  stalled: 'Your previous attempt stopped responding. Continue from the checkpoint with the next concrete step.',
  missingStatus: 'End your reply with a line that reads STATUS: CONTINUE or STATUS: DONE. Use DONE only when the goal is fully met.',
} as const;

/** The instruction to send next, given the task's health. */
export function nudgeFor(health: FleetHealth, hadStatus: boolean): string {
  if (health === 'looping') return nudges.looping;
  if (health === 'drifting') return nudges.drifting;
  if (health === 'stalled') return nudges.stalled;
  if (!hadStatus) return nudges.missingStatus;
  return nudges.next;
}
