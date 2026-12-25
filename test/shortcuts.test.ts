import { expect, it } from 'vitest';
import { keyHint, shortcut, shortcutRows } from '../src/ui/shortcuts';
const key = (value: string, modifiers: Partial<Parameters<typeof shortcut>[0]> = {}) => ({
  key: value, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, isComposing: false, ...modifiers,
});
it.each([['k', 'palette'], ['n', 'new-chat'], ['l', 'focus']])('dispatches Ctrl+%s', (value, action) => {
  expect(shortcut(key(value, { ctrlKey: true }))).toBe(action);
});
it('dispatches new task and escape without treating composition as a shortcut', () => {
  expect(shortcut(key('N', { ctrlKey: true, shiftKey: true }))).toBe('new-task');
  expect(shortcut(key('Escape'))).toBe('escape');
  expect(shortcut(key('N', { ctrlKey: true, isComposing: true }))).toBeUndefined();
  expect(shortcut(key('N', { ctrlKey: true, altKey: true }))).toBeUndefined();
});

it.each([
  ['E', true, 'export'], ['F', true, 'fork'], ['t', true, 'temporary'], ['b', false, 'sidebar'], ['.', false, 'canvas'], ['u', false, 'attach'],
  ['C', true, 'copy-reply'], [':', true, 'copy-code'], [';', true, 'copy-code'], [',', false, 'settings'], ['/', false, 'shortcuts'],
])('dispatches Ctrl+%s with optional Shift', (value, shiftKey, action) => {
  expect(shortcut(key(value, { ctrlKey: true, shiftKey }))).toBe(action);
});
it('handles only a plain Up arrow and lists the exact shortcuts sheet keys', () => {
  expect(shortcut(key('ArrowUp'))).toBe('edit-last');
  expect(shortcut(key(' ', { ctrlKey: true, shiftKey: true }))).toBe('voice');
  expect(shortcut(key('ArrowUp', { shiftKey: true }))).toBeUndefined();
  expect(shortcut(key('ArrowUp', { ctrlKey: true }))).toBeUndefined();
  expect(shortcutRows.map(([name]) => name)).toEqual([
    'Ctrl+N', 'Ctrl+Shift+N', 'Ctrl+Shift+T', 'Ctrl+K', 'Ctrl+L', 'Ctrl+B', 'Ctrl+.', 'Ctrl+U',
    'Ctrl+Shift+C', 'Ctrl+Shift+;', 'Ctrl+,', 'Ctrl+/', 'Esc', 'Ctrl+Shift+E', 'Ctrl+Shift+F', 'Tab', 'Up arrow', 'Ctrl+Shift+Space',
  ]);
});

it('uses the Command key on macOS, and writes hints its way', () => {
  expect(shortcut(key('k', { metaKey: true }), true)).toBe('palette');
  expect(shortcut(key('N', { metaKey: true, shiftKey: true }), true)).toBe('new-task');
  expect(shortcut(key('k', { ctrlKey: true }), true)).toBeUndefined();
  expect(shortcut(key('k', { metaKey: true }), false)).toBeUndefined();
  expect(shortcut(key('Escape'), true)).toBe('escape');
  expect(keyHint('Temporary chat (Ctrl+Shift+T)', true)).toBe('Temporary chat (⇧⌘T)');
  expect(keyHint('Ctrl N', true)).toBe('⌘N');
  expect(keyHint('Ctrl+K', false)).toBe('Ctrl+K');
});
