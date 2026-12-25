import { message as uiText } from './locale';
import * as en from './locales/en';

/** Every shortcut, in the order the sheet lists them. The first keys are the ones shown beside a control. */
export const shortcuts = {
  'new-chat': { keys: ['Ctrl+N'], label: en.new_chat },
  'new-task': { keys: ['Ctrl+Shift+N'], label: en.l10n_new_plan_act_task },
  temporary: { keys: ['Ctrl+Shift+T'], label: en.temporary_chat },
  recent: { keys: ['Ctrl+Tab'], label: en.keys_recent_chats },
  palette: { keys: ['Ctrl+K', 'Ctrl+Shift+P'], label: en.palette_find_action },
  find: { keys: ['Ctrl+F'], label: en.find_in_chat },
  'search-chats': { keys: ['Ctrl+Shift+F'], label: en.keys_search_chats },
  focus: { keys: ['Ctrl+L'], label: en.review_copy_30 },
  regions: { keys: ['F6'], label: en.keys_regions },
  sidebar: { keys: ['Ctrl+B'], label: en.l10n_toggle_sidebar },
  canvas: { keys: ['Ctrl+.'], label: en.canvas },
  details: { keys: ['Ctrl+O'], label: en.details_keys },
  close: { keys: ['Ctrl+W'], label: en.keys_close_view },
  mode: { keys: ['Ctrl+Shift+M'], label: en.mode_menu_keys },
  'plan-act': { keys: ['Shift+Tab'], label: en.mode_cycle_keys },
  attach: { keys: ['Ctrl+U'], label: en.add_photos_and_files },
  voice: { keys: ['Ctrl+Shift+Space'], label: en.voice_typing },
  queue: { keys: ['Enter'], label: en.l10n_queue_a_follow_up_during_a_reply },
  'send-now': { keys: ['Ctrl+Enter'], label: en.queue_send_now_keys },
  'edit-last': { keys: ['Up arrow'], label: en.l10n_edit_last_message },
  'copy-code': { keys: ['Ctrl+Shift+C'], label: en.l10n_copy_last_code_block },
  'copy-reply': { keys: ['Ctrl+Shift+;'], label: en.l10n_copy_last_reply },
  rename: { keys: ['F2'], label: en.rename_chat },
  delete: { keys: ['Del'], label: en.keys_delete_chat },
  fork: { keys: ['Ctrl+Shift+B'], label: en.fork_chat },
  export: { keys: ['Ctrl+Shift+E'], label: en.l10n_export_markdown },
  settings: { keys: ['Ctrl+,'], label: en.settings },
  shortcuts: { keys: ['Ctrl+/'], label: en.keyboard_shortcuts },
  escape: { keys: ['Esc'], label: en.l10n_stop_the_reply_or_close_the_dialog },
} as const satisfies Record<string, { keys: readonly string[]; label: string }>;
export type Shortcut = keyof typeof shortcuts;

/** macOS uses the Command key where the other systems use Ctrl. */
export const onMac = () => typeof window !== 'undefined' && window.orbit?.platform === 'darwin';
/** Command and Tab belong to macOS itself, so this one keeps Control there. */
const control = 'Ctrl+Tab';

/** Keys in a hint, as the system writes them. */
export function keyHint(keys: string, mac = onMac()) {
  if (keys === 'Up arrow') return uiText(en.l10n_up_arrow);
  if (!mac) return keys;
  if (keys === control) return '⌃Tab';
  return keys.replace('Ctrl+Shift+', '⇧⌘').replace('Ctrl+', '⌘').replace(/^Del$/, '⌘⌫');
}
export const keysOf = (action: Shortcut, mac = onMac()) => keyHint(shortcuts[action].keys[0], mac);

/** The same keys for assistive technology. */
export const ariaKeys = (action: Shortcut, mac = onMac()) => shortcuts[action].keys.map(keys => mac && keys === 'Del' ? 'Meta+Backspace' : keys
  .replace('Ctrl', mac && keys !== control ? 'Meta' : 'Control').replace(/Del$/, 'Delete').replace(/Esc$/, 'Escape').replace(/Up arrow$/, 'ArrowUp')).join(' ');

/** The keys as printed, read back from the ones a control names for assistive technology. */
export const hintFrom = (aria: string | null) => aria ? keyHint(aria.split(' ')[0]!.replace(/^Control|^Meta/, 'Ctrl').replace('Delete', 'Del').replace('Escape', 'Esc')) : '';

type Key = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey' | 'isComposing'>;
const names: Record<string, string> = { ' ': 'Space', ':': ';', escape: 'Esc', delete: 'Del', arrowup: 'Up arrow' };
const byKeys = new Map((Object.keys(shortcuts) as Shortcut[]).flatMap(action => shortcuts[action].keys.map(keys => [keys.toLowerCase(), action] as const)));

/** What the pressed keys mean. Only the message box itself decides about Enter and Tab, which press and move everywhere else. */
export function shortcut(event: Key, mac = onMac()): Shortcut | undefined {
  if (event.isComposing || event.altKey) return undefined;
  const key = event.key.toLowerCase(), command = mac ? event.metaKey : event.ctrlKey;
  if (key === 'enter') return undefined;
  if (key === 'tab') return event.ctrlKey && !event.metaKey ? 'recent' : undefined;
  if (mac ? event.ctrlKey : event.metaKey) return undefined;
  if (key === 'f6') return command ? undefined : 'regions';
  if (mac && key === 'backspace') return command && !event.shiftKey ? 'delete' : undefined;
  return byKeys.get(((command ? 'Ctrl+' : '') + (event.shiftKey ? 'Shift+' : '') + (names[key] ?? key)).toLowerCase());
}
