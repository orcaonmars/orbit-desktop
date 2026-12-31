import type { ChatNode, ChatTree, Message, Thread, ToolStep } from './shared';
import { activePath } from './tree';

/** What a rewind puts back: the conversation, the workspace files, or both. */
export type RewindScope = 'chat' | 'files' | 'both';
export const rewindScopes: readonly RewindScope[] = ['chat', 'files', 'both'];

export function isRewindScope(value: unknown): value is RewindScope {
  return typeof value === 'string' && (rewindScopes as readonly string[]).includes(value);
}

function own<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/** The latest user message on a conversation path. Steps remember it so a rewind can place them. */
export function currentTurn(messages: readonly Message[]): string | undefined {
  return [...messages].reverse().find(message => message.role === 'user' && !message.displayOnly)?.id;
}

/** True when `id` is `ancestor` or sits somewhere below it in the tree. */
function within(tree: ChatTree, id: string, ancestor: string) {
  const seen = new Set<string>();
  let current: ChatNode | undefined = own(tree.nodes, id);
  while (current && !seen.has(current.id)) {
    if (current.id === ancestor) return true;
    seen.add(current.id);
    current = current.parentId === null ? undefined : own(tree.nodes, current.parentId);
  }
  return false;
}

/** The message a step belongs to: its recorded turn, or for older steps the tool result that answered it. */
function stepAnchor(tree: ChatTree, step: ToolStep): string | undefined {
  if (step.turn && own(tree.nodes, step.turn)) return step.turn;
  if (!step.callId) return undefined;
  return Object.values(tree.nodes).find(node => node.role === 'tool' && node.toolId === step.callId)?.id;
}

/**
 * The file checkpoints to undo when rewinding to just before `messageId`, newest first.
 * Steps are kept in the order they ran, so everything from the first step made for this
 * message (or a reply below it, on any version) onwards happened after it was sent.
 */
export function rewindCheckpoints(tree: ChatTree, steps: readonly ToolStep[], messageId: string): string[] {
  if (!own(tree.nodes, messageId)) return [];
  const start = steps.findIndex(step => {
    const anchor = stepAnchor(tree, step);
    return anchor !== undefined && within(tree, anchor, messageId);
  });
  if (start < 0) return [];
  return steps.slice(start).filter(step => step.checkpoint).map(step => step.id).reverse();
}

/** The commit each file was at when the first of these steps changed it. Steps without one ran outside a repository. */
export function commitsBefore(steps: readonly ToolStep[], ids: readonly string[]): Map<string, string> {
  const undone = new Set(ids), seen = new Set<string>(), commits = new Map<string, string>();
  for (const step of steps) {
    if (!undone.has(step.id)) continue;
    for (const { path } of step.changes ?? []) {
      if (seen.has(path)) continue;
      seen.add(path);
      if (step.head) commits.set(path, step.head);
    }
  }
  return commits;
}

/** Messages a chat rewind to `messageId` removes from view: the message and everything after it. */
export function rewoundMessages(tree: ChatTree, messageId: string): ChatNode[] {
  const path = activePath(tree);
  const index = path.findIndex(message => message.id === messageId);
  return index < 0 ? [] : path.slice(index);
}

/**
 * Ends the conversation just before a user message. The dropped turns stay in the tree as an
 * earlier version, so the next message you send sits beside them rather than replacing them.
 */
export function rewindChat(tree: ChatTree, messageId: string): { tree: ChatTree; text: string } {
  const message = activePath(tree).find(item => item.id === messageId);
  if (!message || message.role !== 'user') throw new Error('Choose one of your messages in this chat.');
  const active = { ...tree.active };
  delete active[message.parentId ?? ''];
  return { tree: { ...tree, active }, text: message.text };
}

/** Why a rewind can't run right now, or undefined when it can. */
export function rewindBlocked(input: { streaming: boolean; steps?: readonly ToolStep[] }): string | undefined {
  if (input.streaming) return 'Wait for the reply to finish, or stop it, before rewinding.';
  if (input.steps?.some(step => step.status === 'pending' || step.status === 'running')) return 'Finish the pending review before rewinding.';
  return undefined;
}

/** Older files would replace work that isn't Orbit's. The chat and the files stay as they are, and the window offers a branch. */
export interface RewindRefusal { why: 'committed' | 'edited'; files: string[] }

/** What each choice would do, shown before it is made. */
export interface RewindEffects {
  /** This message and those after it, without tool results. */
  messages: number;
  /** Files a restore would put back. */
  files: number;
}

export function rewindEffects(tree: ChatTree, steps: readonly ToolStep[], messageId: string): RewindEffects {
  const undone = new Set(rewindCheckpoints(tree, steps, messageId));
  return {
    messages: rewoundMessages(tree, messageId).filter(turn => turn.role !== 'tool' && !turn.displayOnly).length,
    files: new Set(steps.filter(step => undone.has(step.id)).flatMap(step => step.changes?.map(change => change.path) ?? [])).size,
  };
}

/** What belongs to one chat and its work, and never to a copy of it. */
const ownState = ['forkOrigin', 'resume', 'queued', 'queueHeld', 'queuedByPhone', 'heldFollowUp', 'phoneSync', 'goal', 'todos', 'finished', 'workedMs', 'usedTokens', 'archived', 'pinned'] as const;

/** An empty chat with the same model, folder and settings, for work that goes on from a summary. */
export function continuedChat(thread: Thread, id: string, now: number): Thread {
  const { messages: _messages, nodes: _nodes, children: _children, active: _active, steps: _steps, summary: _summary, plan: _plan, artifactEdits: _edits, ...settings } = thread;
  const copy: Thread = { ...structuredClone(settings), id, title: ('Continued: ' + thread.title).slice(0, 100), created: now, updated: now, messages: [], steps: [] };
  for (const key of ownState) delete copy[key];
  return copy;
}

/**
 * A copy of the conversation as it was just before a message, to go another way from there. The files stay as they are,
 * so the copy has none of the checkpoints: those belong to the chat whose steps made the changes.
 */
export function branchBefore(thread: Thread, messageId: string, id: string, now: number): { thread: Thread; text: string } {
  if (thread.temporary) throw new Error('Choose a saved chat to branch from.');
  const { tree, text } = rewindChat({ nodes: thread.nodes ?? {}, children: thread.children ?? {}, active: thread.active ?? {} }, messageId);
  const copy = structuredClone(thread);
  for (const key of ownState) delete copy[key];
  Object.assign(copy, structuredClone(tree), { id, title: ('Fork of ' + thread.title).slice(0, 100), created: now, updated: now });
  // A file can remain visible without carrying the original chat's sharing decision.
  for (const message of Object.values(copy.nodes ?? {})) { delete message.uploadReceipt; delete message.photoSources; delete message.firstPhoto; }
  copy.messages = activePath({ nodes: copy.nodes!, children: copy.children!, active: copy.active! });
  const kept = new Set(copy.messages.map(message => message.id));
  copy.steps = copy.steps?.filter(step => step.turn !== undefined && kept.has(step.turn)).map(({ checkpoint: _checkpoint, ...step }) => step);
  return { thread: copy, text };
}
