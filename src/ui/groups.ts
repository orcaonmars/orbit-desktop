import * as en from './locales/en';
import { interfaceLanguage, message as uiText } from './locale';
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
      : !thread.updated && thread.id.startsWith('import-') ? 'Undated'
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


// Dates and headings are display-only. Keep group keys and sorting stable while changing language.
export function chatGroupLabel(label: string): string {
  switch (label) {
    case 'Pinned': return uiText(en.calendar_copy_5);
    case 'Undated': return uiText(en.calendar_copy_6);
    case 'Today': return uiText(en.calendar_copy_7);
    case 'Yesterday': return uiText(en.label_yesterday);
    case 'Previous 7 days': return uiText(en.calendar_copy_9);
    case 'Previous 30 days': return uiText(en.calendar_copy_10);
  }
  if (interfaceLanguage() !== 'zh-CN') return label;
  const english = new Intl.DateTimeFormat('en', { month: 'long', timeZone: 'UTC' });
  const chinese = new Intl.DateTimeFormat('zh-CN', { month: 'long', timeZone: 'UTC' });
  for (let month = 0; month < 12; month++) {
    const date = new Date(Date.UTC(2020, month, 1));
    if (english.format(date) === label) return chinese.format(date);
  }
  return label;
}
