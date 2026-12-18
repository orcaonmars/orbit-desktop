import type { Thread } from '../shared';

/** "Today 09:05", "Mon 09:05" within the week, else "3 Dec 2026, 09:05". */
export function chatTime(at: number, now = Date.now()) {
  const date = new Date(at);
  const clock = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const day = date.toDateString();
  const referenceDay = new Date(now);
  if (day === referenceDay.toDateString()) return 'Today ' + clock;
  referenceDay.setDate(referenceDay.getDate() - 1);
  if (day === referenceDay.toDateString()) return 'Yesterday ' + clock;
  if (now - at >= 0 && now - at < 6 * 86_400_000) return date.toLocaleDateString('en-GB', { weekday: 'short' }) + ' ' + clock;
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) + ', ' + clock;
}

const valid = (at: unknown): at is number => typeof at === 'number' && Number.isFinite(at) && at > 0;

/** Started and last continued, for chat info and the chat list. Old chats may not know when they started. */
export function chatTimes(thread: Pick<Thread, 'created' | 'updated'>, now = Date.now()) {
  const lines: string[] = [];
  if (valid(thread.created)) lines.push('Started ' + chatTime(thread.created, now));
  if (valid(thread.updated) && (!valid(thread.created) || thread.updated - thread.created >= 60_000)) {
    // Older chats have no start time; "last continued" alone would suggest one.
    lines.push((valid(thread.created) ? 'Last continued ' : 'Last active ') + chatTime(thread.updated, now));
  }
  return lines;
}
