import { createHash } from 'node:crypto';
import type { ChatTree, Message, PhoneChat, Thread } from '../../shared';
import { activePath, addChild, treeOf } from '../../tree';
import { phoneText } from './privacy';
import { chatSyncLimits, ProtocolError, type ChatMessageView, type ChatPut, type ChatPutResult, type ChatSummary, type ChatView } from './protocol';

/** The chat side of the phone link: only chats the owner chose, and only their words. */
export interface ChatBridge {
  list(): ChatSummary[];
  get(chat: string): ChatView;
  put(input: ChatPut): Promise<ChatPutResult>;
}

export interface ChatSyncDeps {
  threads(): Thread[];
  /** True while a reply is being prepared or streams. */
  busy(thread: Thread): boolean;
  add(thread: Thread): void;
  drop(thread: Thread): void;
  save(): Promise<void>;
  /** Shows a changed chat in the window. */
  changed(thread: Thread): void;
  now?(): number;
}

const idPattern = /^[A-Za-z0-9_-]{1,128}$/;
const allowed = (thread: Thread) => thread.mode === 'chat' && !thread.temporary && !thread.workspace && idPattern.test(thread.id);

/** What both apps count as part of the conversation. Tools, notes, comparisons and unfinished replies stay where they are. */
function shared(message: Message) {
  return (message.role === 'user' || message.role === 'assistant') && !message.displayOnly && !message.notice
    && message.status !== 'streaming' && Boolean(words(message).trim());
}

/** Files never travel. Their names do, in the form an Orbit chat backup uses. */
const files = (message: Message) => (message.attachments ?? []).map(file => '[file: ' + file.name + ']').join('\n\n');
const words = (message: Message) => [message.text, files(message)].filter(Boolean).join('\n\n');
/** The PC never sends a hidden key, so a phone that echoes the hidden form did not change the message. */
const same = (mine: Message, theirs: ChatMessageView) => phoneText(words(mine)) === phoneText(theirs.text);

function view(message: Message): ChatMessageView {
  const text = words(message);
  const shown = phoneText(text);
  return { id: message.id, role: message.role as 'user' | 'assistant', text: shown,
    ...(message.status === 'cancelled' || message.status === 'error' ? { stopped: true as const } : {}),
    ...(message.role === 'assistant' && message.model ? { model: phoneText(message.model).slice(0, 256) } : {}),
    ...(shown === text ? {} : { hidden: true as const }) };
}

function chatView(thread: Thread): ChatView {
  const title = phoneText(thread.title).slice(0, chatSyncLimits.title) || 'Chat';
  const messages = thread.messages.filter(shared).map(view);
  const revision = createHash('sha256').update(JSON.stringify([title, messages])).digest('hex').slice(0, 32);
  return { id: thread.id, title, updated: thread.updated, revision, messages };
}

function fits(messages: ChatMessageView[]) {
  let bytes = 0;
  return messages.length <= chatSyncLimits.messages && messages.every(message => {
    bytes += Buffer.byteLength(JSON.stringify(message));
    return idPattern.test(message.id) && message.text.length <= chatSyncLimits.text && bytes <= chatSyncLimits.bytes;
  });
}

const changedChat = () => new ProtocolError('denied', 'This version of the chat does not fit the one on the PC.');

/** Shows the branch that ends at `id`, when it continues from `from`. */
function show(tree: ChatTree, from: string | null, id: string): ChatTree {
  const active = { ...tree.active };
  let node = Object.hasOwn(tree.nodes, id) ? tree.nodes[id] : undefined;
  for (let left = Object.keys(tree.nodes).length; node && left > 0; left--) {
    active[node.parentId ?? ''] = node.id;
    if (node.parentId === from) return { ...tree, active };
    node = node.parentId === null ? undefined : tree.nodes[node.parentId];
  }
  throw changedChat();
}

/** Ends the shown conversation at `last`, unless only local notes follow it. */
function endAt(tree: ChatTree, last: string | null): ChatTree {
  const path = activePath(tree);
  const start = last === null ? 0 : path.findIndex(message => message.id === last) + 1;
  if (!path.slice(start).some(shared)) return tree;
  const active = { ...tree.active };
  delete active[last ?? ''];
  return { ...tree, active };
}

/**
 * Brings the phone's conversation into the chat. Messages that differ start a new branch, so what the PC had
 * stays behind the version arrows. Files, tool results and hidden text of messages both sides know are kept.
 */
export function mergeMessages(thread: Thread, incoming: ChatMessageView[]): ChatTree {
  let tree = treeOf(thread);
  const path = activePath(tree);
  let last: string | null = null, position = 0, at = 0;
  for (; at < incoming.length; at++) {
    let next = position;
    while (next < path.length && !shared(path[next])) next++;
    const mine = path[next], theirs = incoming[at];
    if (!mine || mine.id !== theirs.id) break;
    if (mine.role !== theirs.role) throw changedChat();
    if (!same(mine, theirs)) {
      // The same message grew or was corrected on the phone. Its files stay when their names are still at the end.
      const names = files(mine), kept = names !== '' && theirs.text.endsWith(names);
      const node = { ...tree.nodes[mine.id], text: kept ? theirs.text.slice(0, -names.length).trimEnd() : theirs.text };
      if (!kept) delete node.attachments;
      tree = { ...tree, nodes: { ...tree.nodes, [mine.id]: node } };
    }
    last = mine.id;
    position = next + 1;
  }
  // Tool results and notes after the last common message stay in front of what follows.
  if (at < incoming.length && !path.slice(position).some(shared)) last = path.at(-1)?.id ?? null;
  for (const message of incoming.slice(at)) {
    if (Object.hasOwn(tree.nodes, message.id)) {
      if (tree.nodes[message.id].role !== message.role) throw changedChat();
      tree = show(tree, last, message.id);
      if (!same(tree.nodes[message.id], message)) throw changedChat();
    } else {
      tree = addChild(tree, last, { id: message.id, role: message.role, text: message.text, status: message.stopped ? 'cancelled' : 'done',
        ...(message.model ? { model: message.model } : {}) });
    }
    last = message.id;
  }
  return endAt(tree, last);
}

export class ChatSync implements ChatBridge {
  #saving: Promise<unknown> = Promise.resolve();
  constructor(private readonly deps: ChatSyncDeps) {}

  private shared() {
    return this.deps.threads().filter(thread => thread.phoneSync && allowed(thread));
  }

  private find(chat: string) {
    const thread = this.shared().find(item => item.id === chat);
    if (!thread) throw new ProtocolError('not-found', 'This chat is not synced with this PC.');
    return thread;
  }

  /** Chats the owner can choose, for the Phone page. */
  choices(): PhoneChat[] {
    return this.deps.threads().filter(thread => allowed(thread) && (!thread.archived || thread.phoneSync))
      .map(thread => ({ id: thread.id, title: thread.title, updated: thread.updated, synced: Boolean(thread.phoneSync),
        ...(thread.phoneSync && !fits(chatView(thread).messages) ? { tooLong: true as const } : {}) }));
  }

  async choose(id: string, on: boolean) {
    const thread = this.deps.threads().find(item => item.id === id);
    if (!thread || !allowed(thread)) throw new Error('Only saved chats can sync with your phone.');
    if (Boolean(thread.phoneSync) === on) return;
    if (on && this.shared().length >= chatSyncLimits.chats) throw new Error('Sync at most 50 chats. Turn one off first.');
    if (on && !fits(chatView(thread).messages)) throw new Error('This chat is too long to sync.');
    const before = thread.phoneSync;
    thread.phoneSync = on || undefined;
    try { await this.deps.save(); }
    catch (error) { thread.phoneSync = before; throw error; }
  }

  list(): ChatSummary[] {
    return this.shared().slice(0, chatSyncLimits.chats).map(chatView).filter(chat => fits(chat.messages))
      .map(({ messages, ...chat }) => ({ ...chat, count: messages.length }));
  }

  get(chat: string): ChatView {
    const result = chatView(this.find(chat));
    if (!fits(result.messages)) throw new ProtocolError('denied', 'This chat is too long to sync.');
    return result;
  }

  /** One at a time, so two phones can't both build on the same version. */
  put(input: ChatPut): Promise<ChatPutResult> {
    const work = this.#saving.then(() => this.save(input));
    this.#saving = work.catch(() => undefined);
    return work;
  }

  private async save(input: ChatPut): Promise<ChatPutResult> {
    if (!fits(input.messages)) throw new ProtocolError('denied', 'This chat is too long to sync.');
    const chats = this.shared();
    const current = chats.find(thread => thread.id === input.chat);
    if (!current) {
      if (input.base !== undefined) throw new ProtocolError('not-found', 'This chat is not synced with this PC.');
      // A chat has the same id on both devices, so one that isn't chosen here must not be copied or replaced.
      if (this.deps.threads().some(thread => thread.id === input.chat)) throw new ProtocolError('denied', 'Choose this chat on the PC to sync it.');
      if (chats.length >= chatSyncLimits.chats) throw new ProtocolError('denied', 'This PC already syncs 50 chats.');
    }
    const now = (this.deps.now ?? Date.now)();
    const thread: Thread = current ?? { id: input.chat, title: input.title, mode: 'chat', created: now, updated: now, messages: [], phoneSync: true };
    if (current) {
      const { revision } = chatView(current);
      if (revision !== input.base) return { conflict: true, revision };
      if (this.deps.busy(current)) throw new ProtocolError('busy', 'A reply is still running in this chat on the PC.');
    }
    const { title, updated, messages, nodes, children, active } = thread;
    const tree = mergeMessages(thread, input.messages);
    Object.assign(thread, tree);
    const merged = thread.messages = activePath(tree);
    if (phoneText(thread.title) !== input.title) thread.title = input.title;
    thread.updated = now;
    if (!current) this.deps.add(thread);
    try { await this.deps.save(); }
    catch (error) {
      if (!current) this.deps.drop(thread);
      else if (thread.messages === merged) Object.assign(thread, { title, updated, messages, nodes, children, active });
      throw error;
    }
    this.deps.changed(thread);
    return { revision: chatView(thread).revision };
  }
}
