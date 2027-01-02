import { createHash } from 'node:crypto';
import type { Message, Thread } from '../shared';
import { phoneText } from './bridge/privacy';

export const historyImportBytes = 128_000_000;
/** `older` chats were left out: too long by themselves, or no room beside the newer ones. */
export type HistoryBatch = { chats: Thread[]; duplicates: number; skipped: number; older: number };
type Fields = Record<string, unknown>;
const fields = (value: unknown): value is Fields => !!value && typeof value === 'object' && !Array.isArray(value);
const identifier = (value: unknown): value is string => typeof value === 'string' && value.length <= 256 &&
  !!value.trim() && !/[\ud800-\udfff]/u.test(value);
const opaque = (scope: string, key: string) => createHash('sha256').update('orbit-history:' + scope + ':' + key).digest('hex');
const [arrayStart, arrayEnd, objectStart, objectEnd, comma, quote, slash, colon] =
  Buffer.from('[]{},"\\:');
const tooLarge = 'This history is too large. Choose a smaller conversation file.';
const invalid = 'Pagoda can’t read chats from this file. Choose the zip you downloaded from ChatGPT or Claude, or its conversations.json.';
export const partTooLarge = 'A conversation file in this zip is over 128 MB. Pagoda on Android can import exports up to 512 MB.';
function limit(ok: boolean) { if (!ok) throw new Error(tooLarge); }
/** One chat is over its own limits. The chats after it can still be imported. */
class ChatTooLong extends Error {}
function chatLimit(ok: boolean) { if (!ok) throw new ChatTooLong(); }

/**
 * Frame one bounded array item at a time. Do not build the entire export's object graph.
 * JSON.parse still validates each object; preflight excludes duplicate fields (including
 * escaped spellings), excessive nesting, huge strings and object-heavy metadata first.
 * An item over those limits is never parsed: it is read to its end and comes out as undefined.
 */
function* entries(source: Uint8Array): Generator<Fields | undefined> {
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let i = source[0] === 0xef && source[1] === 0xbb && source[2] === 0xbf ? 3 : 0;
  function space() {
    while (source[i] === 32 || source[i] === 9 || source[i] === 13 || source[i] === 10) i++;
  }
  space();
  if (source[i++] !== arrayStart) throw new Error(invalid);
  space();
  for (let count = 0; source[i] !== arrayEnd; count++) {
    limit(count < 200_000);
    if (count) {
      if (source[i++] !== comma) throw new Error(invalid);
      space();
    }
    if (source[i] !== objectStart) throw new Error(invalid);
    const start = i;
    const keys: Set<string>[] = [];
    let tokens = 0, depth = 0, big = false;
    do {
      if (i >= source.length) throw new Error(invalid);
      const c = source[i++];
      if (c === objectStart || c === arrayStart) { depth++; tokens++; if (!big) keys.push(new Set()); }
      else if (c === objectEnd || c === arrayEnd) { depth--; keys.pop(); }
      else if (c === comma) tokens++;
      else if (c === quote) {
        const first = i - 1;
        while (i < source.length && source[i] !== quote) i += source[i] === slash ? 2 : 1;
        const end = ++i;
        space();
        if (end - first > 16_000_000) big = true;
        else if (!big && source[i] === colon) {
          const name = JSON.parse(decoder.decode(source.subarray(first, end))) as string;
          const scope = keys.at(-1)!;
          if (name.length > 256 || scope.size >= 50_000) big = true;
          if (scope.has(name)) throw new Error(invalid);
          scope.add(name);
        }
      }
      if (depth >= 64 || tokens > 500_000 || i - start > 16_000_000) big = true;
      if (big) keys.length = 0;
    } while (depth);
    yield big ? undefined : JSON.parse(decoder.decode(source.subarray(start, i)));
    space();
  }
  i++;
  space();
  if (i !== source.length) throw new Error(invalid);
}

function localText(value: string) {
  if (/[\ud800-\udfff]/u.test(value)) throw new Error(invalid);
  if (/-----BEGIN [^-]*PRIVATE KEY-----/i.test(value)) return '[hidden]';
  const text = phoneText(value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ''));
  return text.includes('@') ? text.replace(/[\p{L}\p{N}._%+\-]{1,128}@[\p{L}\p{N}.\-]{1,255}/gu, '[hidden]') : text;
}

function visible(value: unknown) {
  if (!fields(value) || !fields(value.author) || !fields(value.content)) return;
  const { author: { role }, recipient, channel, metadata, content: { content_type: kind, parts } } = value;
  if ((role !== 'user' && role !== 'assistant') || (recipient != null && recipient !== 'all') ||
      (channel != null && channel !== 'final') || (kind !== 'text' && kind !== 'multimodal_text') || !Array.isArray(parts)) return;
  if (metadata != null && (!fields(metadata) || ['is_visually_hidden_from_conversation', 'is_user_system_message', 'is_hidden']
    .some(key => Object.hasOwn(metadata, key) && metadata[key] !== false))) return;
  // Asset descriptors, file pointers and generated tool output are not text.
  const text = parts.filter(part => typeof part === 'string').join('');
  chatLimit(text.length <= 256_000);
  if (text.trim()) return { role, text, time: value.create_time } as const;
}

function conversation(entry: Fields, now: number): Thread | undefined {
  const { mapping, current_node: current } = entry;
  if (!fields(mapping)) return;
  let cursor = current;
  if (current == null) {
    const leaves = new Set(Object.keys(mapping));
    for (const node of Object.values(mapping)) if (fields(node) && identifier(node.parent)) leaves.delete(node.parent);
    if (leaves.size !== 1) return;
    cursor = leaves.values().next().value;
  }
  const visited = new Set<string>();
  const path = [];
  let chars = 0;
  while (cursor != null) {
    if (!identifier(cursor) || visited.has(cursor) || !Object.hasOwn(mapping, cursor)) return;
    const node = mapping[cursor];
    if (!fields(node)) return;
    visited.add(cursor);
    const turn = visible(node.message);
    if (turn) {
      chars += turn.text.length;
      path.push({ ...turn, key: cursor });
      chatLimit(chars <= 2_000_000 && path.length <= 10_000);
    }
    cursor = node.parent;
  }
  if (!path.length || (current == null && visited.size !== Object.keys(mapping).length)) return;
  path.reverse();
  const source = entry.conversation_id ?? entry.id;
  if (source != null && !identifier(source)) return;
  // Keep the same source digest as the phone reader. Without an export ID only ordered
  // visible text counts, not titles, file names, metadata or JSON property order.
  const digest = createHash('sha256');
  if (!source) for (const turn of path) digest.update(turn.role.toUpperCase() + ':' + turn.text.length + ':' + turn.text);
  const key = source ? opaque('chat', source) : opaque('path', digest.digest('hex'));
  const time = (s: unknown) => typeof s === 'number' && s >= 0 && s * 1000 <= now ? Math.floor(s * 1000) : 0;
  return imported(key, entry.title, path.map(turn => ({ ...turn, time: time(turn.time) })),
    Math.max(time(entry.create_time), time(entry.update_time)), entry.is_archived === true);
}

type Turn = { key: string; role: 'user' | 'assistant'; text: string; time: number };

function imported(key: string, name: unknown, path: Turn[], updated: number, archived: boolean): Thread | undefined {
  const messages: Message[] = [];
  for (const turn of path) {
    const text = localText(turn.text);
    if (!text.trim()) continue;
    updated = Math.max(updated, turn.time);
    // Local reference only: no provider context, retries, unfinished replies or approvals.
    messages.push({ id: opaque(key, turn.key), role: turn.role, text, status: 'done', displayOnly: true, inherited: true });
  }
  if (!messages.length) return;
  const label = typeof name === 'string' && name.length <= 4096 ? localText(name) : '';
  const title = label.replace(/\s+/g, ' ').trim().slice(0, 100).replace(/[\ud800-\udbff]$/, '') || 'Imported chat';
  return { id: 'import-' + key, title, mode: 'chat', messages, updated, archived };
}

/** Half of an emoji, left by an app that cut a text short, must not fail the whole import. */
const whole = (text: string) => text.replace(/[\ud800-\udfff]/gu, '\ufffd');

/** Claude's export. Thinking, tool steps and the text of attached files stay behind. */
function claudeTurn(message: Fields, index: number, date: (value: unknown) => number): Turn | undefined {
  const role = message.sender === 'human' ? 'user' : message.sender === 'assistant' ? 'assistant' : undefined;
  if (!role) return;
  const blocks = Array.isArray(message.content) ? message.content.filter(fields) : [];
  // The flat text of newer exports also holds thinking and stand-ins for tools. Older ones have nothing else.
  const text = blocks.length
    ? blocks.map(block => block.type === 'text' && typeof block.text === 'string' ? block.text : '').filter(part => part.trim()).join('\n\n')
    : typeof message.text === 'string' ? message.text : '';
  chatLimit(text.length <= 256_000);
  if (text.trim()) return { key: index + ':' + String(message.uuid ?? ''), role, text: whole(text.trim()), time: date(message.created_at) };
}

/**
 * An edited question leaves two messages with the same parent, or two without one. Then only the path to the open message counts, or to
 * the last one, so other versions are never mixed in. Older exports have no parents and are already in order.
 */
function claudePath(entry: Fields, all: Fields[]): Fields[] | undefined {
  const parents = new Set(all.map(message => identifier(message.parent_message_uuid) ? message.parent_message_uuid : undefined));
  if (parents.size === all.length || parents.size === 1 && parents.has(undefined)) return all;
  const byKey = new Map(all.map(message => [message.uuid, message]));
  const path = new Set<Fields>();
  let cursor = (identifier(entry.current_leaf_message_uuid) ? byKey.get(entry.current_leaf_message_uuid) : undefined) ?? all.at(-1);
  while (cursor) {
    if (path.has(cursor)) return;
    path.add(cursor);
    cursor = identifier(cursor.parent_message_uuid) ? byKey.get(cursor.parent_message_uuid) : undefined;
  }
  return [...path].reverse();
}

function claudeConversation(entry: Fields, now: number): Thread | undefined {
  if (!identifier(entry.uuid) || !Array.isArray(entry.chat_messages)) return;
  const date = (value: unknown) => {
    const at = typeof value === 'string' ? Date.parse(value) : NaN;
    return at >= 0 && at <= now ? at : 0;
  };
  const shown = claudePath(entry, entry.chat_messages.filter(fields));
  chatLimit(!shown || shown.length <= 10_000);
  const path = shown
    ?.map((message, index) => claudeTurn(message, index, date)).filter(turn => turn !== undefined);
  if (!path?.length) return;
  chatLimit(path.reduce((sum, turn) => sum + turn.text.length, 0) <= 2_000_000);
  // Many of these chats never got a name. Their first words say more than "Imported chat" does.
  const name = typeof entry.name === 'string' && entry.name.trim() ? whole(entry.name)
    : path.find(turn => turn.role === 'user')?.text.split('\n')[0].slice(0, 60).replace(/[\ud800-\udbff]$/, '');
  // The phone gives the same chat the same key.
  return imported(opaque('Claude', entry.uuid), name, path, Math.max(date(entry.created_at), date(entry.updated_at)), false);
}

/** An export is one file that can't be split, so when its text doesn't fit, the newest chats are kept instead of none. */
function newest(chats: Thread[], turnLimit = 50_000, charLimit = 10_000_000) {
  let turns = 0, chars = 0;
  const end = chats.findIndex((chat, index) => {
    turns += chat.messages.length;
    for (const turn of chat.messages) chars += turn.text.length;
    return index >= 5000 || turns > turnLimit || chars > charLimit;
  });
  return end < 0 ? chats : chats.slice(0, end);
}

export function readHistoryExport(source: Uint8Array | Iterable<Uint8Array>, existing: readonly string[], now = Date.now()): HistoryBatch {
  const seen = new Set(existing);
  let chats: Thread[] = [];
  let skipped = 0, duplicates = 0, older = 0, chars = 0;
  try {
    const trim = () => {
      const kept = newest(chats.sort((a, b) => b.updated - a.updated));
      older += chats.length - kept.length;
      chats = kept;
      chars = 0;
    };
    for (const bytes of source instanceof Uint8Array ? [source] : source) {
      limit(bytes.byteLength <= historyImportBytes);
      for (const entry of entries(bytes)) {
        let chat: Thread | undefined;
        try {
          chatLimit(entry !== undefined);
          chat = Object.hasOwn(entry!, 'chat_messages') ? claudeConversation(entry!, now) : conversation(entry!, now);
        } catch (error) {
          if (!(error instanceof ChatTooLong)) throw error;
          older++;
          continue;
        }
        if (!chat) { skipped++; continue; }
        if (seen.has(chat.id)) { duplicates++; continue; }
        seen.add(chat.id);
        chats.push(chat);
        for (const turn of chat.messages) chars += turn.text.length;
        // Keeps memory bounded without sorting after every chat.
        if (chars > 10_000_000 || chats.length > 10_000) trim();
      }
    }
    trim();
  } catch (error) {
    // Decoder and syntax errors can echo the source. Never forward their details.
    throw new Error(error instanceof Error && [tooLarge, partTooLarge].includes(error.message) ? error.message : invalid);
  }
  return { chats, skipped, duplicates, older };
}
