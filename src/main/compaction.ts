import type { Message, TaskSummary } from '../shared';

export type { TaskSummary };

const wide = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/g;
/** A rough count that errs high: about four characters per token for English and code, and one for each Chinese, Japanese or Korean character. */
export function estimateTokens(text: string) {
  const full = text.match(wide)?.length ?? 0;
  return Math.ceil((text.length - full) / 3.6 + full);
}

export function estimateContext(system: string, turns: readonly Pick<Message, 'text'>[]) {
  return estimateTokens(system) + turns.reduce((sum, turn) => sum + estimateTokens(turn.text) + 4, 0);
}

export const autoCompactAt = 0.8;

export function shouldCompact(used: number | undefined, limit: number | undefined) {
  return Boolean(used && limit && used >= limit * autoCompactAt);
}

export const summaryTurnId = 'orbit-summary';

/** Messages the model still sees after a summary: the summary, then everything after the cut. */
export function contextTurns(messages: readonly Message[], summary?: TaskSummary): Message[] {
  // Exclude passive cards before estimating tokens or choosing the turns that fit.
  const cut = summary ? messages.findIndex(message => message.id === summary.upTo) : -1;
  if (!summary || cut < 0) return messages.filter(message => !message.displayOnly);
  const rest = messages.slice(cut + 1).filter(message => !message.displayOnly);
  while (rest[0]?.role === 'tool') rest.shift();
  return [{ id: summaryTurnId, role: 'user', status: 'done',
    text: 'Summary of the earlier part of this task, written by Pagoda to save context:\n\n' + summary.text }, ...rest];
}

/**
 * Picks where to cut. The most recent turns stay word for word; everything before them is summarized.
 * Returns undefined when there is too little to gain.
 */
export function compactionCut(messages: readonly Message[], summary?: TaskSummary, keep = 6) {
  const start = summary ? messages.findIndex(message => message.id === summary.upTo) + 1 : 0;
  // Reserve the latest real turns, but return indices in the unchanged transcript.
  const turns: number[] = [];
  for (let i = start; i < messages.length; i++) if (!messages[i].displayOnly) turns.push(i);
  let count = turns.length - keep;
  // Never cut between a tool request and its result.
  while (count > 0 && messages[turns[count]]?.role === 'tool') count--;
  if (count < 4) return undefined;
  const last = turns[count - 1];
  return { from: start, to: last + 1, upTo: messages[last].id };
}

export function transcriptForSummary(messages: readonly Message[], previous?: TaskSummary, limit = 120_000) {
  const lines: string[] = [];
  if (previous) lines.push('Earlier summary:\n' + previous.text);
  for (const message of messages) {
    if (message.displayOnly || message.status === 'error') continue;
    const who = message.role === 'user' ? 'Owner' : message.role === 'assistant' ? 'Agent' : 'Tool result';
    const text = message.role === 'tool' && message.text.length > 3000
      ? message.text.slice(0, 1500) + '\n[shortened]\n' + message.text.slice(-1000) : message.text;
    lines.push(who + ':\n' + text);
  }
  let transcript = lines.join('\n\n');
  if (transcript.length > limit) transcript = '[The oldest part is left out]\n' + transcript.slice(-limit);
  return transcript;
}

export const summaryInstructions = [
  'You write handover notes for a coding agent that will continue this task with no other memory of it.',
  'Write plain Markdown under these headings: Goal, Decisions, Files changed, Files read, Commands run and results, Open problems, Next step.',
  'Keep exact file paths, function names, error messages and the owner\'s requests. Leave out greetings and anything already undone.',
  'Do not invent progress. Mark anything not verified as not verified. Stay under 600 words.',
].join('\n');

/** Keeps a saved summary only while its cut point is still on the conversation path the owner is viewing. */
export function activeSummary(messages: readonly Message[], summary?: TaskSummary) {
  return summary && messages.some(message => message.id === summary.upTo) ? summary : undefined;
}

export function validSummary(value: unknown): value is TaskSummary {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  return typeof item.text === 'string' && item.text.length > 0 && item.text.length <= 20_000
    && typeof item.upTo === 'string' && item.upTo.length > 0 && item.upTo.length <= 128
    && Number.isFinite(item.created) && Number.isSafeInteger(item.replaced) && (item.replaced as number) >= 0;
}
