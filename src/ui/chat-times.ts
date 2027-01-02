import * as en from './locales/en';
import { clockTime, dateLocale, message as uiText } from './locale';
import type { Thread } from '../shared';

/** "Today 09:05", "Mon 09:05" within the week, else "3 Dec 2026, 09:05". */
export function chatTime(at: number, now = Date.now()) {
  const date = new Date(at);
  const clock = clockTime(date);
  const day = date.toDateString();
  const referenceDay = new Date(now);
  if (day === referenceDay.toDateString()) return uiText(en.calendar_copy_0, clock);
  referenceDay.setDate(referenceDay.getDate() - 1);
  if (day === referenceDay.toDateString()) return uiText(en.calendar_copy_1, clock);
  if (now - at >= 0 && now - at < 6 * 86_400_000) return date.toLocaleDateString(dateLocale(), { weekday: 'short' }) + ' ' + clock;
  return date.toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' }) + ', ' + clock;
}

const valid = (at: unknown): at is number => typeof at === 'number' && Number.isFinite(at) && at > 0;

/** Started and last continued, for chat info and the chat list. Old chats may not know when they started. */
export function chatTimes(thread: Pick<Thread, 'created' | 'updated'>, now = Date.now()) {
  const lines: string[] = [];
  if (valid(thread.created)) lines.push(uiText(en.calendar_copy_2, chatTime(thread.created, now)));
  if (valid(thread.updated) && (!valid(thread.created) || thread.updated - thread.created >= 60_000)) {
    // Older chats have no start time; "last continued" alone would suggest one.
    lines.push(uiText(valid(thread.created) ? en.calendar_copy_3 : en.calendar_copy_4, chatTime(thread.updated, now)));
  }
  return lines;
}
