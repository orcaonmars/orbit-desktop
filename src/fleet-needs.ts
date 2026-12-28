import { budgetUsedNote, spendCapNote, spendUnpricedNote, type FleetTask } from './fleet-types';

/** Why a task waits for its owner. */
export type NeedKind = 'approval' | 'question' | 'cap' | 'time' | 'look';
export function needKind(task: FleetTask): NeedKind | undefined {
  if (task.approval) return 'approval';
  if (task.question) return 'question';
  if (task.status === 'paused') return task.healthNote === spendCapNote || task.healthNote === spendUnpricedNote ? 'cap' : task.healthNote === budgetUsedNote ? 'time' : undefined;
  return task.status === 'needs-attention' && !task.error ? 'look' : undefined;
}
