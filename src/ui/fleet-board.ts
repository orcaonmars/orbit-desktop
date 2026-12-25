import { budgetUsedNote, spendCapNote, spendUnpricedNote, type FleetTask } from '../fleet-types';
import { projectColors, type ProjectColor } from '../shared';

/** The four parts of the task list, in the order they are shown. */
export const boardGroups = ['needs', 'ready', 'working', 'finished'] as const;
export type BoardGroup = (typeof boardGroups)[number];

/** Why a task waits for its owner. */
export type NeedKind = 'approval' | 'question' | 'cap' | 'time' | 'look';
export function needKind(task: FleetTask): NeedKind | undefined {
  if (task.approval) return 'approval';
  if (task.question) return 'question';
  if (task.status === 'paused') return task.healthNote === spendCapNote || task.healthNote === spendUnpricedNote ? 'cap' : task.healthNote === budgetUsedNote ? 'time' : undefined;
  return task.status === 'needs-attention' && !task.error ? 'look' : undefined;
}

/** Files a task is known to have changed. What its commands changed isn't known. */
export const filesChanged = (task: FleetTask) => task.agent?.changed?.count ?? task.edited?.length ?? 0;

/** A separate copy stays up for review until its owner keeps or discards it. Other work counts as seen once its row was opened. */
export function groupOf(task: FleetTask, opened: readonly string[] = [], open?: string): BoardGroup {
  if (needKind(task)) return 'needs';
  if (task.status === 'needs-attention' || task.status === 'stopped') return 'finished';
  if (task.status !== 'done') return 'working';
  return task.worktree || filesChanged(task) > 0 && (open === task.id || !opened.includes(task.id)) ? 'ready' : 'finished';
}

/** Where each row stands, and since when. It changes with the state of a task, never with its progress. */
export type Places = Map<string, { state: string; at: number }>;

/** The task list in its four parts. `places` is kept between calls, so rows don't trade places while they work. */
export function board(tasks: readonly FleetTask[], places: Places, opened: readonly string[] = [], open?: string): Record<BoardGroup, FleetTask[]> {
  const groups: Record<BoardGroup, FleetTask[]> = { needs: [], ready: [], working: [], finished: [] };
  for (const id of [...places.keys()]) if (!tasks.some(task => task.id === id)) places.delete(id);
  for (const task of tasks) {
    const group = groupOf(task, opened, open);
    const state = group + ':' + (task.approval?.id ?? task.questionRevision ?? '');
    if (places.get(task.id)?.state !== state) places.set(task.id, { state,
      at: group === 'needs' ? task.approval?.requestedAt ?? task.updatedAt : group === 'working' ? task.lastActivity : task.updatedAt });
    groups[group].push(task);
  }
  const at = (task: FleetTask) => places.get(task.id)!.at;
  for (const group of boardGroups) groups[group].sort((a, b) => group === 'needs' ? at(a) - at(b) : at(b) - at(a));
  return groups;
}

/** One line changes at most this often, so it can be read. */
export const summaryMs = 15_000;
export type Lines = Map<string, { state: string; text: string; at: number }>;
export function steadyLine(lines: Lines, id: string, state: string, text: string, now: number): string {
  const last = lines.get(id);
  if (last && last.state === state && (last.text === text || now - last.at < summaryMs)) return last.text;
  lines.set(id, { state, text, at: now });
  return text;
}

/** The same worker always gets the same color, and nothing has to be stored for it. */
export function workerColor(id: string): ProjectColor {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(id)) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  return projectColors[hash % projectColors.length];
}

const openedKey = 'orbit-fleet-opened', openedKept = 200;
export function readOpened(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(openedKey) ?? '[]');
    return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string').slice(-openedKept) : [];
  } catch { return []; }
}
export function withOpened(opened: readonly string[], id: string): string[] {
  const next = [...opened.filter(item => item !== id), id].slice(-openedKept);
  try { localStorage.setItem(openedKey, JSON.stringify(next)); } catch { /* It lasts until the window closes. */ }
  return next;
}
