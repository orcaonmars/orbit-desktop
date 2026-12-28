import { useState } from 'react';
import type { FleetTask } from '../fleet-types';
import type { Thread } from '../shared';
import { mergeChanges } from '../work-changes';
import type { Back } from './away';
import { groupOf } from './fleet-board';
import { dateLocale, message as uiText } from './locale';
import * as en from './locales/en';
import { plainText } from './plain-text';

export const recapLimit = 400;
const cut = (text: string, limit: number) => text.length > limit ? text.slice(0, limit - 1).trimEnd() + '…' : text;
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
const list = (parts: string[]) => new Intl.ListFormat(dateLocale(), { type: 'unit', style: 'short' }).format(parts);
const away = (ms: number) => {
  const minutes = Math.floor(ms / 60_000), hours = Math.floor(minutes / 60);
  return hours ? uiText(en.recap_hours, hours, minutes % 60) : uiText(en.recap_minutes, minutes);
};

/** What happened in a chat since it was last looked at: counts, how it stands, and how the reply begins. */
export function chatRecap(thread: Thread, { mark, ms }: Back, running: boolean): string {
  const steps = (thread.steps ?? []).slice(mark.steps ?? 0), ran = steps.filter(step => step.status !== 'pending' && step.status !== 'blocked');
  const files = mergeChanges(ran.filter(step => step.checkpoint)).length, failed = ran.filter(step => step.status === 'failed').length;
  const counts = list([
    ...(ran.length ? [ran.length === 1 ? uiText(en.recap_step) : uiText(en.recap_steps, ran.length)] : []),
    ...(files ? [files === 1 ? uiText(en.changes_count_single) : uiText(en.changes_count_many, files)] : []),
    ...(failed ? [uiText(en.drive_action_failed, failed)] : []),
  ]);
  // The line over the message box says so already.
  if (running && !counts) return '';
  const last = thread.messages.at(-1), waits = steps.some(step => step.status === 'pending');
  const state = waits ? uiText(en.recap_needs_you) : running ? uiText(en.recap_working)
    : last?.status === 'error' ? uiText(en.recap_failed) : last?.status === 'done' && last.role === 'assistant' ? uiText(en.recap_done) : uiText(en.recap_stopped);
  const said = !waits && !running && last?.role === 'assistant' ? oneLine(last.status === 'error' ? last.error ?? '' : plainText(last.text)) : '';
  const start = counts ? uiText(en.recap_away_did, away(ms), counts) : uiText(en.recap_away, away(ms));
  return cut([start, state, cut(said, 160)].filter(Boolean).join(' '), recapLimit);
}

/** How the tasks that were running stand now. Nothing when they are gone. */
export function fleetRecap(tasks: readonly FleetTask[], { mark, ms }: Back): string {
  const mine = tasks.filter(task => mark.tasks?.includes(task.id));
  const count = (wanted: (task: FleetTask) => boolean, text: Parameters<typeof uiText>[0]) => { const found = mine.filter(wanted).length; return found ? [uiText(text, found)] : []; };
  const needs = (task: FleetTask) => groupOf(task) === 'needs', working = (task: FleetTask) => groupOf(task) === 'working';
  const parts = [...count(needs, mine.filter(needs).length === 1 ? en.recap_count_needs_one : en.recap_count_needs), ...count(task => task.status === 'done', en.recap_count_done),
    ...count(task => task.status === 'needs-attention' && !needs(task), en.drive_action_failed), ...count(task => task.status === 'stopped', en.recap_count_stopped),
    ...count(working, en.recap_count_working)];
  return parts.length ? uiText(en.recap_away_did, away(ms), list(parts)) : '';
}

// One line for someone who comes back. It says how things stood then and doesn't change afterwards.
const line = (text: string) => text ? <p className="recap" role="status">{text}</p> : null;
export default function ChatRecap({ thread, back, running, asked }: { thread: Thread; back: Back; running: boolean; asked?: string }) {
  // A new request moves on from it.
  const [then] = useState(() => ({ asked, text: chatRecap(thread, back, running) }));
  return line(then.asked === asked ? then.text : '');
}
export function FleetRecap({ tasks, back }: { tasks: readonly FleetTask[]; back: Back }) {
  return line(useState(() => fleetRecap(tasks, back))[0]);
}
