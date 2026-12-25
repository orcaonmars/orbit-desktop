import * as en from './locales/en';

export type Shortcut = 'palette' | 'new-chat' | 'new-task' | 'focus' | 'escape' | 'sidebar' | 'attach' | 'temporary' | 'canvas'
  | 'voice' | 'settings' | 'shortcuts' | 'copy-reply' | 'copy-code' | 'edit-last' | 'export' | 'fork';

export const shortcutRows = [
  ['Ctrl+N', en.new_chat], ['Ctrl+Shift+N', en.l10n_new_plan_act_task], ['Ctrl+Shift+T', en.temporary_chat],
  ['Ctrl+K', en.search], ['Ctrl+L', en.review_copy_30], ['Ctrl+B', en.l10n_toggle_sidebar], ['Ctrl+.', en.canvas],
  ['Ctrl+U', en.add_photos_and_files], ['Ctrl+Shift+C', en.l10n_copy_last_reply], ['Ctrl+Shift+;', en.l10n_copy_last_code_block],
  ['Ctrl+,', en.settings], ['Ctrl+/', en.keyboard_shortcuts], ['Esc', en.l10n_stop_the_reply_or_close_the_dialog],
  ['Ctrl+Shift+E', en.l10n_export_markdown], ['Ctrl+Shift+F', en.fork_chat], ['Tab', en.l10n_queue_a_follow_up_during_a_reply],
  ['Up arrow', en.l10n_edit_last_message], ['Ctrl+Shift+Space', en.voice_typing],
] as const satisfies readonly (readonly [string, string])[];

/** macOS uses the Command key where the other systems use Ctrl. */
export const onMac = () => typeof window !== 'undefined' && window.orbit?.platform === 'darwin';
/** Key names in a hint, as the system writes them. */
export const keyHint = (text: string, mac = onMac()) => mac ? text.replace(/Ctrl[+ ]Shift[+ ]/g, '⇧⌘').replace(/Ctrl[+ ]/g, '⌘') : text;

type Key = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey' | 'isComposing'>;
export function shortcut(event: Key, mac = onMac()): Shortcut | undefined {
  const command = mac ? event.metaKey : event.ctrlKey;
  if (event.isComposing || event.altKey || (mac ? event.ctrlKey : event.metaKey)) return undefined;
  const key = event.key.toLowerCase();
  if (key === 'escape' && !command) return 'escape';
  if (!command) return key === 'arrowup' && !event.shiftKey ? 'edit-last' : undefined;
  if (event.shiftKey && key === ' ') return 'voice';
  if (event.shiftKey && key === 'e') return 'export';
  if (event.shiftKey && key === 'f') return 'fork';
  if (event.shiftKey && key === 'c') return 'copy-reply';
  if (event.shiftKey && (key === ';' || key === ':')) return 'copy-code';
  if (key === 'n') return event.shiftKey ? 'new-task' : 'new-chat';
  if (event.shiftKey && key === 't') return 'temporary';
  if (!event.shiftKey && key === 'k') return 'palette';
  if (!event.shiftKey && key === 'l') return 'focus';
  if (!event.shiftKey && key === 'b') return 'sidebar';
  if (!event.shiftKey && key === 'u') return 'attach';
  if (!event.shiftKey && key === '.') return 'canvas';
  if (!event.shiftKey && key === ',') return 'settings';
  if (!event.shiftKey && key === '/') return 'shortcuts';
  return undefined;
}
