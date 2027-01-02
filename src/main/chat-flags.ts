import type { Thread } from '../shared';

/** Pinning only moves a chat in the list, also while it works. An archived task is over, so its tool servers end. */
export function setChatFlag(thread: Thread, action: 'pin' | 'archive', value: unknown, endTask: (id: string) => void) {
  if (typeof value !== 'boolean') throw new Error('Choose on or off.');
  if (action === 'pin') { thread.pinned = value; return; }
  thread.archived = value;
  if (value) endTask(thread.id);
}
