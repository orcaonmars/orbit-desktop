import type { Thread } from '../shared';

export interface ChatMatch {
  id: string;
  title: string;
  messageId?: string;
  snippet?: { before: string; match: string; after: string };
}

export function chatSearch(threads: readonly Thread[], input: string): ChatMatch[] {
  const query = input.trim();
  if (!query) return [];
  const archived = /^archived:/i.test(query);
  const filter = (archived ? query.slice(9).trim() : query).toLowerCase();
  const result: ChatMatch[] = [];
  for (const chat of threads) {
    if (chat.temporary || Boolean(chat.archived) !== archived) continue;
    const entry: ChatMatch = { id: chat.id, title: chat.title };
    const message = filter ? chat.messages.find(turn => turn.role !== 'tool' && turn.text.toLowerCase().includes(filter)) : undefined;
    if (message) {
      const offset = message.text.toLowerCase().indexOf(filter);
      const start = Math.max(0, offset - 42);
      const end = Math.min(message.text.length, offset + filter.length + 48);
      entry.messageId = message.id;
      entry.snippet = {
        before: (start ? '…' : '') + message.text.slice(start, offset),
        match: message.text.slice(offset, offset + filter.length),
        after: message.text.slice(offset + filter.length, end) + (end < message.text.length ? '…' : ''),
      };
    }
    if (message || chat.title.toLowerCase().includes(filter)) result.push(entry);
    if (result.length === 50) break;
  }
  return result;
}
