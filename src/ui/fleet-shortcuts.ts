import * as en from './locales/en';

/** Keys that work on the task list. They mean a task, so they do nothing while someone types. */
export const fleetKeys = {
  next: { keys: ['J'], label: en.board_key_next },
  previous: { keys: ['K'], label: en.board_key_previous },
  open: { keys: ['Enter'], label: en.board_key_open },
  peek: { keys: ['Space'], label: en.board_key_peek },
  approve: { keys: ['A'], label: en.board_key_approve },
  review: { keys: ['R'], label: en.board_key_review },
  stop: { keys: ['Ctrl+X'], label: en.board_key_stop },
} as const satisfies Record<string, { keys: readonly string[]; label: string }>;
export type FleetAction = Exclude<keyof typeof fleetKeys, 'open'>;

/** A second press within this time takes the task off the list. */
export const removeMs = 2_000;

type Press = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey' | 'repeat' | 'isComposing' | 'defaultPrevented'>;
/** What a key does to the task list. Enter presses the focused title by itself. */
export function fleetAction(event: Press, mac = false): FleetAction | undefined {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey) return undefined;
  const key = event.key.toLowerCase(), command = mac ? event.metaKey : event.ctrlKey;
  if (event.ctrlKey || event.metaKey) return command && event.ctrlKey !== event.metaKey && key === 'x' && !event.repeat ? 'stop' : undefined;
  if (key === 'j') return 'next';
  if (key === 'k') return 'previous';
  if (event.repeat) return undefined;
  return key === ' ' ? 'peek' : key === 'a' ? 'approve' : key === 'r' ? 'review' : undefined;
}
