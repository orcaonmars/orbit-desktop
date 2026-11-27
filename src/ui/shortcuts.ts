export type Shortcut = 'palette' | 'new-chat' | 'new-task' | 'focus' | 'escape' | 'sidebar' | 'attach' | 'temporary' | 'canvas'
  | 'voice' | 'settings' | 'shortcuts' | 'copy-reply' | 'copy-code' | 'edit-last';

export const shortcutRows: [string, string][] = [
  ['Ctrl+N', 'New chat'], ['Ctrl+Shift+N', 'New Plan/Act task'], ['Ctrl+Shift+T', 'Temporary chat'],
  ['Ctrl+K', 'Search'], ['Ctrl+L', 'Focus composer'], ['Ctrl+B', 'Toggle sidebar'], ['Ctrl+.', 'Canvas'],
  ['Ctrl+U', 'Add photos and files'], ['Ctrl+Shift+C', 'Copy last reply'], ['Ctrl+Shift+;', 'Copy last code block'],
  ['Ctrl+,', 'Settings'], ['Ctrl+/', 'Keyboard shortcuts'], ['Esc', 'Stop the reply or close the dialog'],
  ['Up arrow', 'Edit last message'], ['Ctrl+Shift+Space', 'Voice typing'],
];

type Key = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey' | 'isComposing'>;
export function shortcut(event: Key): Shortcut | undefined {
  if (event.isComposing || event.altKey || event.metaKey) return undefined;
  const key = event.key.toLowerCase();
  if (key === 'escape' && !event.ctrlKey) return 'escape';
  if (!event.ctrlKey) return key === 'arrowup' && !event.shiftKey ? 'edit-last' : undefined;
  if (event.shiftKey && key === ' ') return 'voice';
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
