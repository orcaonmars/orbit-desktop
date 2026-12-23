import { draftSlot } from '../draft-cache';
import { maxQueued, type Thread } from '../shared';
import type { ComposerDrafts } from './composer-drafts';

type Drafts = Pick<ComposerDrafts, 'chatDrafts' | 'setChat' | 'flush'>;
const joined = (held: string, draft: string) => [held, draft].filter(Boolean).join('\n');
const starts = (draft: string, held: string) => draft === held || draft.startsWith(held + '\n');
const draftOf = (drafts: Drafts, thread: Thread) => drafts.chatDrafts.find(([slot]) => slot === draftSlot(thread.id))?.[1] ?? '';

/** The saved follow-ups of one chat. Orbit sends these on its own, so a text the owner must decide on never stays here. */
export function setQueue(thread: Thread, values: string[]) {
  const list = values.map(item => item.trim()).filter(Boolean).slice(0, maxQueued);
  if (list.length) thread.queued = list; else delete thread.queued;
}

/** A queued follow-up leaves the queue in the same save that adds it to the chat, so a crash never sends it twice. */
export function takeFollowUp(thread: Thread, text: string) {
  if (thread.queued?.[0]?.trim() === text) setQueue(thread, thread.queued.slice(1));
}

/** The owner sent the text by hand, so it doesn't come back to the message box. */
export function sentByHand(thread: Thread, text: string) {
  if (thread.heldFollowUp && starts(text, thread.heldFollowUp)) delete thread.heldFollowUp;
}

/**
 * Move a follow-up that was not sent back to the message box. One save takes it out of the queue and holds it in the chat;
 * it is let go only once the draft is on disk. A crash at any point keeps the text and never sends it.
 */
export async function returnFollowUp(thread: Thread, text: string, draft: string, drafts: Drafts, save: () => Promise<void>, draftsReadOnly: () => boolean) {
  const index = thread.queued?.findIndex(item => item.trim() === text.trim()) ?? -1;
  // Already part of the chat: it was sent, and only a copy goes back to the message box.
  if (index < 0) return;
  setQueue(thread, thread.queued!.filter((_, item) => item !== index));
  if (!thread.temporary) thread.heldFollowUp = joined(text.trim(), thread.heldFollowUp ?? '');
  const saved = save();
  // At once, so later typing is never replaced by this older draft.
  if (!thread.temporary) drafts.setChat(draftSlot(thread.id), draft);
  await saved;
  await release([thread], drafts, save, draftsReadOnly);
}

/** On opening, a text still held goes to the message box, unless its draft was already saved. */
export async function restoreFollowUps(threads: Thread[], drafts: Drafts, save: () => Promise<void>, draftsReadOnly: () => boolean) {
  const held = threads.filter(thread => thread.heldFollowUp);
  for (const thread of held) {
    const draft = draftOf(drafts, thread);
    if (!starts(draft, thread.heldFollowUp!)) drafts.setChat(draftSlot(thread.id), joined(thread.heldFollowUp!, draft).slice(0, 64_000));
  }
  await release(held, drafts, save, draftsReadOnly);
}

async function release(threads: Thread[], drafts: Drafts, save: () => Promise<void>, draftsReadOnly: () => boolean) {
  const kept = threads.filter(thread => thread.heldFollowUp && starts(draftOf(drafts, thread), thread.heldFollowUp));
  // Drafts that can't be saved this time leave the text held in the chat.
  if (!kept.length || draftsReadOnly()) return;
  await drafts.flush();
  for (const thread of kept) delete thread.heldFollowUp;
  await save();
}
