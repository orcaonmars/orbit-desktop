import type { Message } from '../shared';
import { estimateTokens, summaryTurnId } from './compaction';

/** Requests one run may make before it pauses and asks. Stop, a time budget or an approval ends it sooner. */
export const stepLimit = 50;
/** The longest run without a time budget of its own. A reply that goes silent ends much earlier, and each reply has its own limit. */
export const runCeilingMs = 2 * 60 * 60_000;
/** What is sent when nobody knows how much the model can hold. Every request is paid for, so this stays well below the largest models. */
export const unknownContext = 60_000;

/**
 * The turns that go out with the next request: the newest ones that fit, always with the summary and the last thing the owner asked.
 * `left` counts the owner's messages and the replies that stay behind.
 */
export function recentTurns(messages: readonly Message[], context?: number, system = '') {
  const head = messages[0]?.id === summaryTurnId ? [messages[0]] : [];
  const rest = messages.slice(head.length);
  // One reply can ask for many results at once. They are all new to the model, so they stay whole and go together.
  let newest = rest.length - 1;
  while (newest > 0 && rest[newest].role === 'tool') newest--;
  const turns = rest.map((turn, index) => turn.role === 'tool' && index < Math.min(rest.length - 8, newest) && turn.text.length > 2000
    ? { ...turn, text: turn.text.slice(0, 2000) + '\n[Older output shortened by Pagoda]' } : turn);
  const asked = turns.map(turn => turn.role).lastIndexOf('user');
  const cost = (turn: Message) => estimateTokens(turn.text + (turn.toolCalls ?? []).map(call => call.arguments).join('')) + 4;
  // Leaves room for the answer and for the tools that are described in the request.
  let room = (context ? context * 0.8 : unknownContext) - estimateTokens(system) - head.reduce((sum, turn) => sum + cost(turn), 0)
    - (asked < 0 ? 0 : cost(turns[asked]));
  let from = turns.length;
  while (from > 0) {
    const next = from - 1 === asked ? 0 : cost(turns[from - 1]);
    // The newest turn always goes: it may be a result the model is waiting for. So does the reply that asked for it.
    if (next > room && from <= newest) break;
    room -= next;
    from--;
  }
  // A result without its request is refused by most services.
  while (from < turns.length && turns[from].role === 'tool') from++;
  const kept = asked >= 0 && asked < from ? [turns[asked], ...turns.slice(from)] : turns.slice(from);
  const left = turns.slice(0, from).filter((turn, index) => index !== asked && turn.role !== 'tool').length;
  return { turns: [...head, ...kept], left };
}
