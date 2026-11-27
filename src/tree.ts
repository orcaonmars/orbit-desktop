import type { ChatNode, ChatTree, Message, Thread } from './shared';

function own<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

export function fromLinear(messages: readonly Message[]): ChatTree {
  const nodes = new Map<string, ChatNode>();
  const children = new Map<string, string[]>();
  const active = new Map<string, string>();
  let parentId: string | null = null;
  for (const message of messages) {
    const key = parentId ?? '';
    nodes.set(message.id, { ...message, parentId });
    children.set(key, [message.id]);
    active.set(key, message.id);
    parentId = message.id;
  }
  return { nodes: Object.fromEntries(nodes), children: Object.fromEntries(children), active: Object.fromEntries(active) };
}

export function treeOf(thread: Thread): ChatTree {
  return thread.nodes && thread.children && thread.active
    ? { nodes: thread.nodes, children: thread.children, active: thread.active }
    : fromLinear(thread.messages);
}

export function activePath(tree: ChatTree): ChatNode[] {
  const result: ChatNode[] = [];
  const seen = new Set<string>();
  let parent: string | null = null;
  for (;;) {
    const key: string = parent ?? '';
    const id: string | undefined = own(tree.active, key);
    if (!id || seen.has(id) || !own(tree.children, key)?.includes(id)) break;
    const message = own(tree.nodes, id);
    if (!message || message.parentId !== parent) break;
    result.push(message);
    seen.add(id);
    parent = id;
  }
  return result;
}

export function addChild(tree: ChatTree, parentId: string | null, message: Message): ChatTree {
  if (!message.id || own(tree.nodes, message.id) || (parentId !== null && !own(tree.nodes, parentId))) {
    throw new Error('This chat changed. Open it again.');
  }
  const key = parentId ?? '';
  return {
    nodes: { ...tree.nodes, [message.id]: { ...message, parentId } },
    children: { ...tree.children, [key]: [...(own(tree.children, key) ?? []), message.id] },
    active: { ...tree.active, [key]: message.id },
  };
}

export function siblingsOf(tree: ChatTree, id: string): string[] {
  const node = own(tree.nodes, id);
  if (!node) return [];
  return own(tree.children, node.parentId ?? '') ?? [];
}

export function selectSibling(tree: ChatTree, id: string): ChatTree {
  const node = own(tree.nodes, id);
  if (!node || !siblingsOf(tree, id).includes(id)) return tree;
  const parent = node.parentId ?? '';
  return own(tree.active, parent) === id ? tree : { ...tree, active: { ...tree.active, [parent]: id } };
}

export function switchSibling(tree: ChatTree, id: string, offset: -1 | 1): ChatTree {
  const node = own(tree.nodes, id);
  if (!node) return tree;
  const siblings = siblingsOf(tree, id);
  const current = siblings.indexOf(id);
  const target = current >= 0 ? siblings[current + offset] : undefined;
  if (!target || !own(tree.nodes, target)) return tree;
  return selectSibling(tree, target);
}

export function allTurns(thread: Thread): Message[] {
  return thread.nodes ? Object.values(thread.nodes) : thread.messages;
}
