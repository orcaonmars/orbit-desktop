import type { Thread } from '../shared';

export interface ChatGroup {
  label: string;
  chats: Thread[];
}

function dayNumber(date: Date): number {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
}

export function groupChats(threads: readonly Thread[], now: Date): ChatGroup[] {
  const grouped = new Map<string, Thread[]>();
  const today = dayNumber(now);
  const month = new Intl.DateTimeFormat('en', { month: 'long' });

  const dated = threads.filter(thread => !thread.archived && !thread.temporary)
    .sort((a, b) => a.updated === b.updated ? 0 : b.updated - a.updated);
  for (const thread of dated) {
    const date = new Date(thread.updated);
    const age = today - dayNumber(date);
    const label = thread.pinned ? 'Pinned'
      : age <= 0 ? 'Today'
      : age === 1 ? 'Yesterday'
      : age <= 7 ? 'Previous 7 days'
      : age <= 30 ? 'Previous 30 days'
      : date.getFullYear() === now.getFullYear() ? month.format(date)
      : String(date.getFullYear());
    const group = grouped.get(label);
    if (group) group.push(thread);
    else grouped.set(label, [thread]);
  }
  const groups = Array.from(grouped, ([label, chats]) => ({ label, chats }));
  const pinned = groups.findIndex(group => group.label === 'Pinned');
  if (pinned > 0) groups.unshift(...groups.splice(pinned, 1));
  return groups;
}
