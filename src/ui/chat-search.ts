import type { Thread } from '../shared';

const isHighSurrogate = (code: number): boolean => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff;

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
      let start = Math.max(0, offset - 42);
      if (start > 0 && isLowSurrogate(message.text.charCodeAt(start)) && isHighSurrogate(message.text.charCodeAt(start - 1))) {
        start -= 1;
      }
      let end = Math.min(message.text.length, offset + filter.length + 48);
      if (
        end < message.text.length &&
        isHighSurrogate(message.text.charCodeAt(end - 1)) &&
        isLowSurrogate(message.text.charCodeAt(end))
      ) {
        end += 1;
      }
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

/** The session picker never offers an unsaved draft, temporary chat or unrelated action. */
export function resumeMatches(threads: readonly Thread[], query: string): ChatMatch[] {
  const saved = threads.filter(thread => !thread.temporary && (thread.messages.length || thread.workspace))
    .sort((a, b) => b.updated - a.updated);
  if (query.trim()) return chatSearch(saved, query);
  return saved.filter(thread => !thread.archived).slice(0, 50).map(({ id, title }) => ({ id, title }));
}
