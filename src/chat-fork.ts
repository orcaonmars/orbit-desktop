import type { ChatForkOrigin, Message, Thread } from './shared';
import { optionsFor } from './preferences';
import { activePath, allTurns, fromLinear, treeOf } from './tree';
import { canForkMessage } from './fork-message';
export { canForkMessage } from './fork-message';

const validId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 128 &&
  value.trim() === value && !/[\p{Cc}\p{Cf}]/u.test(value);

/** Optional local history metadata. It contains only chat/message IDs, never a copied title or private data. */
export function readForkOrigin(value: unknown, ownId: string): ChatForkOrigin | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const { parentChatId, parentMessageId } = value as Partial<ChatForkOrigin>;
  if (validId(parentChatId) && parentChatId !== ownId && validId(parentMessageId)) return { parentChatId, parentMessageId };
}

function copiedTurn(message: Message): Message {
  const { id, role, text, status, model, provider, attachments, picture, search, photoBatch } = message;
  // An inherited file stays visible on this PC, but its old sharing receipt cannot be used here.
  // Past isolated reviews and incomplete/internal replies are visible history, not executable context.
  const displayOnly = message.displayOnly || photoBatch || Boolean(message.notice || message.toolCalls?.length) || status === 'error' || status === 'cancelled' || status === 'streaming';
  return {
    id, role, text, inherited: true, status, model, provider,
    ...(attachments?.length ? { attachments: structuredClone(attachments) } : {}),
    ...(picture ? { picture: structuredClone(picture) } : {}),
    ...(search ? { search: structuredClone(search) } : {}),
    ...(photoBatch ? { photoBatch: true } : {}),
    ...(displayOnly ? { displayOnly: true } : {}),
  };
}

/** Fork the current visible path up to and including the chosen message. No hidden nodes or approvals travel. */
export function forkAtMessage(source: Thread, messageId: string, id: string, now: number, title = 'Branch of ' + source.title): Thread {
  if (source.temporary || source.mode !== 'chat' || !validId(id) || id === source.id) throw new Error('Choose a saved chat to fork.');
  const path = activePath(treeOf(source)), at = path.findIndex(message => message.id === messageId);
  if (at < 0 || !canForkMessage(path[at]) || path.at(-1)?.status === 'streaming' ||
      source.steps?.some(step => step.status === 'pending' || step.status === 'running')) throw new Error('Choose a finished message in this chat.');
  const tree = fromLinear(path.slice(0, at + 1).filter(message => message.role !== 'tool').map(copiedTurn));
  const previous = optionsFor(source.options);
  const options = { budgetMinutes: previous.budgetMinutes, output: previous.output, effort: previous.effort,
    disabled: previous.disabled, policy: Object.fromEntries(Object.entries(previous.policy ?? {}).map(([name, permission]) => [name, permission === 'allow' ? 'ask' as const : permission])) };
  const { projectId, persona, connectionId, model, systemPrompt } = source;
  return { id, title: title.trim().slice(0, 100), mode: 'chat', created: now, updated: now, messages: activePath(tree), ...tree,
    projectId, persona, connectionId, model, systemPrompt, options, forkOrigin: { parentChatId: source.id, parentMessageId: messageId } };
}

export interface ForkRow {
  id: string;
  title: string;
  depth: number;
  orphaned: boolean;
  source?: { chatId: string; title: string; messageId: string; messageNumber?: number };
}

/** Build only the selected chat's family, even with missing, duplicate or circular imported ancestry. */
export function forkFamily(chats: readonly Thread[], currentId: string): ForkRow[] {
  const saved = new Map<string, Thread>(), duplicates = new Set<string>();
  for (const chat of chats) {
    if (chat.temporary || chat.mode !== 'chat' || !validId(chat.id)) continue;
    if (saved.has(chat.id)) duplicates.add(chat.id);
    else saved.set(chat.id, chat);
  }
  for (const id of duplicates) saved.delete(id);
  if (!saved.has(currentId)) return [];

  const edges = new Map<string, ChatForkOrigin>(), known = new Map<string, Set<string>>();
  for (const chat of saved.values()) {
    const origin = readForkOrigin(chat.forkOrigin, chat.id), parent = origin && saved.get(origin.parentChatId);
    if (!origin || !parent) continue;
    let anchors = known.get(parent.id);
    if (!anchors) { anchors = new Set(allTurns(parent).filter(canForkMessage).map(message => message.id)); known.set(parent.id, anchors); }
    if (anchors.has(origin.parentMessageId)) edges.set(chat.id, origin);
  }
  // A damaged cycle cannot join unrelated chats. Detach every member of the cycle and keep their actual contents.
  const done = new Set<string>();
  for (const id of saved.keys()) {
    const path: string[] = [], seen = new Map<string, number>();
    let next: string | undefined = id;
    while (next && !done.has(next)) {
      const cycle = seen.get(next);
      if (cycle !== undefined) { for (const member of path.slice(cycle)) edges.delete(member); break; }
      seen.set(next, path.length); path.push(next);
      next = edges.get(next)?.parentChatId;
    }
    for (const member of path) done.add(member);
  }
  let root = currentId;
  while (edges.has(root)) root = edges.get(root)!.parentChatId;

  const children = new Map<string, Thread[]>();
  for (const [id, origin] of edges) {
    const siblings = children.get(origin.parentChatId) ?? [];
    siblings.push(saved.get(id)!);
    children.set(origin.parentChatId, siblings);
  }
  for (const siblings of children.values()) siblings.sort((a, b) => (a.created ?? a.updated) - (b.created ?? b.updated) || a.id.localeCompare(b.id));
  const stack = [{ chat: saved.get(root)!, depth: 0 }], rows: ForkRow[] = [];
  while (stack.length) {
    const { chat, depth } = stack.pop()!;
    const origin = edges.get(chat.id), parent = origin && saved.get(origin.parentChatId);
    const number = origin && parent ? parent.messages.findIndex(message => message.id === origin.parentMessageId) + 1 : 0;
    rows.push({ id: chat.id, title: chat.title, depth, orphaned: Boolean(chat.forkOrigin && !parent),
      ...(parent && origin ? { source: { chatId: parent.id, title: parent.title, messageId: origin.parentMessageId, ...(number ? { messageNumber: number } : {}) } } : {}) });
    for (const child of [...children.get(chat.id) ?? []].reverse()) stack.push({ chat: child, depth: depth + 1 });
  }
  return rows;
}
