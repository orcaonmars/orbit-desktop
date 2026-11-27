import type { ChatTree, Message } from './shared';
import { addChild, selectSibling, siblingsOf } from './tree';

function originalReply(tree: ChatTree, id: string) {
  const original = Object.hasOwn(tree.nodes, id) ? tree.nodes[id] : undefined;
  const parent = original?.parentId && tree.nodes[original.parentId];
  if (original?.role !== 'assistant' || !parent || parent.role !== 'user'
    || tree.active[parent.id] !== original.id) throw new Error('Choose a reply to a message in this chat.');
  return original;
}

export function comparisonParent(tree: ChatTree, id: string) {
  return originalReply(tree, id).parentId!;
}

export function addComparedReply(tree: ChatTree, originalId: string, reply: Message) {
  return selectSibling(addChild(tree, comparisonParent(tree, originalId), reply), originalId);
}

export function keepComparedReply(tree: ChatTree, originalId: string, chosenId: string) {
  originalReply(tree, originalId);
  if (!siblingsOf(tree, originalId).includes(chosenId) || tree.nodes[chosenId]?.role !== 'assistant') {
    throw new Error('Choose a reply in this comparison.');
  }
  return selectSibling(tree, chosenId);
}

export function replyModels(current: string, listed: readonly string[]) {
  return [...new Set([current, ...listed])].filter(Boolean);
}
