import { createHash, randomUUID } from 'node:crypto';
import type { Message, Thread } from '../shared';
import { LibraryFileImportProblem } from './library-file-import-problem';

export const importLimits = { bytes: 80_000_000, messages: 2000, messageLength: 100_000 } as const;

type Source = 'Claude Code' | 'Codex';
type Line = Record<string, unknown>;

const object = (value: unknown): Line => value && typeof value === 'object' && !Array.isArray(value) ? value as Line : {};

/** Text the agents add to user turns for themselves: environment, instructions, reminders and command echoes. */
const hiddenOpeners = ['<environment_context>', '<user_instructions>', '<permissions instructions>', '# AGENTS.md instructions',
  '<command-name>', '<command-message>', '<local-command-stdout>', '<local-command-stderr>', '<local-command-caveat>', 'Caveat: The messages below'];

function visibleText(text: string) {
  const stripped = text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').replace(/\r\n/g, '\n').trim();
  if (!stripped || hiddenOpeners.some(opener => stripped.startsWith(opener))) return '';
  return stripped.slice(0, importLimits.messageLength);
}

/** The text parts of a message's content, skipping tool calls, tool results, images and thinking. */
function textOf(content: unknown, kinds: readonly string[]): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map(object).filter(part => kinds.includes(String(part.type)) && typeof part.text === 'string')
    .map(part => part.text as string).join('\n\n');
}

function time(value: unknown) {
  const at = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(at) ? at : undefined;
}

/**
 * Reads a Claude Code or Codex session file (JSON Lines) into an Orbit chat with the conversation's
 * text. Tool calls, tool output and the agents' own context are left out; the chat can be continued
 * with any model.
 */
export function parseAgentSession(text: string, now = Date.now()): Thread {
  if (text.length > importLimits.bytes) throw new LibraryFileImportProblem('libraryFileImport.sessionTooLarge');
  const lines: Line[] = [];
  for (const raw of text.replace(/^﻿/, '').split(/\r?\n/)) {
    if (!raw.trim()) continue;
    try { lines.push(object(JSON.parse(raw))); } catch { /* A torn last line from a running session is skipped. */ }
  }
  const codex = lines.some(line => line.type === 'session_meta' || line.type === 'response_item');
  const claude = !codex && lines.some(line => (line.type === 'user' || line.type === 'assistant') && object(line.message).role);
  if (!codex && !claude) throw new LibraryFileImportProblem('libraryFileImport.sessionFormat');
  const source: Source = codex ? 'Codex' : 'Claude Code';

  const messages: Message[] = [];
  let sessionId = '';
  let last = 0, start = 0;
  const add = (role: 'user' | 'assistant', value: string, at: number | undefined) => {
    const body = visibleText(value);
    if (!body) return;
    if (at) { last = Math.max(last, at); start = start ? Math.min(start, at) : at; }
    const previous = messages.at(-1);
    // Agents split one reply across several lines; they read as one message here.
    if (previous?.role === role && role === 'assistant') {
      previous.text = (previous.text + '\n\n' + body).slice(0, importLimits.messageLength);
      return;
    }
    if (messages.length < importLimits.messages) messages.push({ id: randomUUID(), role, text: body, status: 'done' });
  };

  for (const line of lines) {
    if (codex) {
      const payload = object(line.payload);
      if (line.type === 'session_meta' && typeof payload.id === 'string') sessionId ||= payload.id;
      if (line.type !== 'response_item' || payload.type !== 'message') continue;
      if (payload.role === 'user') add('user', textOf(payload.content, ['input_text']), time(line.timestamp));
      else if (payload.role === 'assistant') add('assistant', textOf(payload.content, ['output_text']), time(line.timestamp));
    } else {
      if (typeof line.sessionId === 'string') sessionId ||= line.sessionId;
      if (line.isSidechain === true || line.isMeta === true) continue;
      const message = object(line.message);
      if (line.type === 'user' && message.role === 'user') add('user', textOf(message.content, ['text']), time(line.timestamp));
      else if (line.type === 'assistant' && message.role === 'assistant') add('assistant', textOf(message.content, ['text']), time(line.timestamp));
    }
  }
  if (!messages.some(message => message.role === 'user')) throw new LibraryFileImportProblem('libraryFileImport.sessionEmpty');
  const first = messages.find(message => message.role === 'user')!.text.split('\n')[0].trim();
  const key = sessionId && /^[\w-]{1,100}$/.test(sessionId) ? sessionId : createHash('sha256').update(text).digest('hex').slice(0, 32);
  return {
    // The same session always gets the same id, so importing it twice adds it once.
    id: 'import-' + (codex ? 'codex-' : 'claude-') + key,
    title: (source + ': ' + first).slice(0, 100),
    mode: 'chat',
    messages,
    ...(start ? { created: start } : {}),
    updated: last || now,
  };
}
