import { randomUUID } from 'node:crypto';
import type { Message, ToolCall } from '../shared';

/** The calls of the latest reply that have no result yet. Providers refuse a request while one is missing. */
export function openCalls(messages: readonly Message[]): { message: Message; calls: ToolCall[] } | undefined {
  const answered = new Set<string>();
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message.role === 'tool') { if (message.toolId) answered.add(message.toolId); continue; }
    if (message.displayOnly) continue;
    const calls = message.role === 'assistant' ? (message.toolCalls ?? []).filter(call => !answered.has(call.id)) : [];
    return calls.length ? { message, calls } : undefined;
  }
}

/**
 * Makes several calls of one reply safe to keep: each has an ID of its own, so its result can't go to another call.
 * A call with arguments nobody can read is kept empty and never runs.
 */
export function separateCalls(calls: readonly ToolCall[]): { calls: ToolCall[]; unreadable: Set<string> } {
  const seen = new Set<string>(), unreadable = new Set<string>();
  return { unreadable, calls: calls.map(raw => {
    const call = raw.id && raw.id.length <= 128 && !seen.has(raw.id) ? { ...raw } : { ...raw, id: 'call_' + randomUUID() };
    seen.add(call.id);
    try { JSON.parse(call.arguments); } catch { call.arguments = '{}'; unreadable.add(call.id); }
    return call;
  }) };
}

/** How much of each result is kept, so that many results of one reply still fit in the next request. */
export const resultRoom = (count: number) => count < 2 ? 60_000 : Math.max(8_000, Math.min(60_000, Math.floor(120_000 / count)));
const shortened = '\n[Shortened by Pagoda, because this reply asked for several results at once. Ask for less at a time to see the rest.]';
export function fitResult(text: string, count: number) {
  const room = resultRoom(count);
  return text.length <= room || count < 2 ? text.slice(0, room) : text.slice(0, room - shortened.length) + shortened;
}

export const notRun = {
  stopped: 'Not run, because the task stopped first. Ask for it again if it is still needed.',
  rejected: 'Not run, because the owner said no to an earlier step in this reply. Ask for it again only if it still makes sense.',
  unreadable: 'Not run, because its arguments could not be read. Send the call again with valid JSON.',
  finish: 'Not finished yet. Read the results of the other calls in this reply, then call finish by itself.',
} as const;
