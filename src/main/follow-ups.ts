import { draftSlot } from '../draft-cache';
import { maxQueued, type QueueChange, type Thread } from '../shared';
import type { ComposerDrafts } from './composer-drafts';

type Drafts = Pick<ComposerDrafts, 'chatDrafts' | 'setChat' | 'flush'>;
const joined = (held: string, draft: string) => [held, draft].filter(Boolean).join('\n');
const starts = (draft: string, held: string) => draft === held || draft.startsWith(held + '\n');
const draftOf = (drafts: Drafts, thread: Thread) => drafts.chatDrafts.find(([slot]) => slot === draftSlot(thread.id))?.[1] ?? '';

/** The saved follow-ups of one chat. Pagoda sends these on its own, so a text the owner must decide on never stays here. */
export function setQueue(thread: Thread, values: string[]) {
  const list = values.map(item => item.trim()).filter(Boolean).slice(0, maxQueued);
  if (list.length) thread.queued = list; else delete thread.queued;
  if (thread.queueHeld && !list.includes(thread.queueHeld)) delete thread.queueHeld;
  const phone = thread.queuedByPhone?.filter(item => list.includes(item));
  if (phone?.length) thread.queuedByPhone = phone; else delete thread.queuedByPhone;
}
const waiting = (thread: Thread) => thread.queued ?? [];
const without = (thread: Thread, text: string) => {
  const index = waiting(thread).findIndex(item => item.trim() === text.trim());
  return index < 0 ? waiting(thread) : waiting(thread).filter((_, item) => item !== index);
};

/** A queued follow-up leaves the queue in the same save that adds it to the chat, so a crash never sends it twice. */
export function takeFollowUp(thread: Thread, text: string) {
  setQueue(thread, without(thread, text));
}

/**
 * One change to what waits in a chat. True when the text should go out now, ahead of the rest: the reply on its way then has to stop.
 * A row that was delivered a moment ago is left alone.
 */
export function changeQueue(thread: Thread, change: QueueChange, text: string): boolean {
  const value = text.trim(), known = waiting(thread).includes(value);
  if (change === 'remove') { takeFollowUp(thread, value); return false; }
  if (change === 'hold') {
    // It could not be sent. It goes back in front and waits for the owner, since trying again could send it twice.
    setQueue(thread, [value, ...without(thread, value)]);
    thread.queueHeld = value;
    return false;
  }
  if (change === 'now' && !known) return false;
  // Only a decision about the held row can release it. A second failed send would replace its hold.
  if (thread.queueHeld && (change === 'add-now' || change === 'now' && value !== thread.queueHeld)) {
    throw new Error('Send, edit or remove the unsent message first.');
  }
  if (change === 'now') {
    delete thread.queueHeld;
    setQueue(thread, [value, ...without(thread, value)]);
    return true;
  }
  if (waiting(thread).length >= maxQueued) throw new Error('Up to ' + maxQueued + ' messages can wait. Send or remove one first.');
  setQueue(thread, change === 'add' ? [...waiting(thread), value] : [value, ...waiting(thread)]);
  return change === 'add-now';
}

const writes = new WeakMap<Thread, Promise<void>>();

/** Queue writes in one chat share a save order. A rejected addition goes back to its sender, never to the next task step. */
export async function saveQueueChange(thread: Thread, change: QueueChange | 'phone', text: string, save: () => Promise<void>, stop?: () => void) {
  const previous = writes.get(thread);
  const write = async () => {
    if (previous) await previous.catch(() => undefined);
    const phone = thread.queuedByPhone;
    const interrupt = change === 'phone' ? queueFromPhone(thread, text) : changeQueue(thread, change, text);
    try {
      if (interrupt) stop?.();
      await save();
    } catch (error) {
      // An earlier row may have been delivered during the write. Undo only the addition at its end of the queue.
      const rows = waiting(thread), front = change === 'add-now';
      if ((front || change === 'add' || change === 'phone') && rows.at(front ? 0 : -1) === text.trim()) {
        thread.queuedByPhone = phone;
        setQueue(thread, front ? rows.slice(1) : rows.slice(0, -1));
        // A save from another chat may already have taken a snapshot of the rejected row.
        await save().catch(() => undefined);
      }
      throw error;
    }
  };
  const pending = write();
  writes.set(thread, pending);
  try { await pending; }
  finally { if (writes.get(thread) === pending) writes.delete(thread); }
}

/** A message from a paired phone waits in the same queue as the ones typed here. */
export function queueFromPhone(thread: Thread, text: string) {
  changeQueue(thread, 'add', text);
  thread.queuedByPhone = [...new Set([...thread.queuedByPhone ?? [], text.trim()])];
}

/**
 * Sends what a phone queued once the task rests, also when its window is not open on that task. The window sends the queue of the
 * task it shows by itself, so this waits a moment longer. A stopped or failed reply leaves the queue to the owner.
 */
export class PhoneQueue {
  #timer?: ReturnType<typeof setInterval>;
  #rested = new Map<string, number>();
  constructor(private readonly deps: { threads(): Thread[]; busy(thread: Thread): boolean; send(thread: Thread, text: string): Promise<unknown>;
    /** It could not be sent and waits for the owner now. */
    held(thread: Thread): void }) {}
  watch() {
    if (this.#timer) return;
    this.#timer = setInterval(() => this.check(), 1000);
    this.#timer.unref?.();
  }
  check() {
    const waiting = this.deps.threads().filter(thread => thread.queuedByPhone?.length);
    for (const id of this.#rested.keys()) if (!waiting.some(thread => thread.id === id)) this.#rested.delete(id);
    if (!waiting.length) { clearInterval(this.#timer); this.#timer = undefined; return; }
    for (const thread of waiting) {
      if (writes.has(thread)) { this.#rested.delete(thread.id); continue; }
      const next = thread.queued![0]!, last = thread.messages.at(-1);
      const rests = !thread.queueHeld && last?.role === 'assistant' && last.status === 'done' && !this.deps.busy(thread)
        && !thread.steps?.some(step => step.status === 'pending' || step.status === 'running');
      const count = rests ? (this.#rested.get(thread.id) ?? 0) + 1 : 0;
      this.#rested.set(thread.id, count);
      if (count < 3) continue;
      this.#rested.delete(thread.id);
      void this.deps.send(thread, next).catch(() => { changeQueue(thread, 'hold', next); this.deps.held(thread); });
    }
  }
}

/** The follow-up a running task can take before its next step: after a finished step, and never one that failed to send. */
export function nextFollowUp(thread: Thread) {
  if (writes.has(thread)) return;
  const next = thread.queued?.[0];
  return thread.messages.at(-1)?.role === 'tool' && !thread.queueHeld ? next : undefined;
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
