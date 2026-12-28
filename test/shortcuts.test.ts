import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import ShortcutsSheet from '../src/ui/shortcuts-sheet';
import { ariaKeys, keyHint, keysOf, shortcut, shortcuts, type Shortcut } from '../src/ui/shortcuts';

const shortcutRows = Object.values(shortcuts).flatMap(({ keys, label }) => keys.map(name => [name, label] as const));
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
  ['E', true, 'export'], ['F', true, 'search-chats'], ['f', false, 'find'], ['B', true, 'fork'], ['P', true, 'palette'], ['w', false, 'close'], ['Tab', false, 'recent'], ['t', true, 'temporary'], ['b', false, 'sidebar'], ['.', false, 'canvas'], ['u', false, 'attach'],
  ['C', true, 'copy-code'], ['M', true, 'mode'], [':', true, 'copy-reply'], [';', true, 'copy-reply'], [',', false, 'settings'], ['/', false, 'shortcuts'],
])('dispatches Ctrl+%s with optional Shift', (value, shiftKey, action) => {
  expect(shortcut(key(value, { ctrlKey: true, shiftKey }))).toBe(action);
});
it('handles only a plain Up arrow and lists the exact shortcuts sheet keys', () => {
  expect(shortcut(key('ArrowUp'))).toBe('edit-last');
  expect(shortcut(key(' ', { ctrlKey: true, shiftKey: true }))).toBe('voice');
  expect(shortcut(key('ArrowUp', { shiftKey: true }))).toBeUndefined();
  expect(shortcut(key('ArrowUp', { ctrlKey: true }))).toBeUndefined();
  expect(shortcut(key('F2'))).toBe('rename');
  expect(shortcut(key('Delete'))).toBe('delete');
  expect(shortcut(key('Delete', { ctrlKey: true }))).toBeUndefined();
  expect(shortcut(key('F6'))).toBe('regions');
  expect(shortcut(key('F6', { shiftKey: true }))).toBe('regions');
  expect(shortcut(key('Tab'))).toBeUndefined();
  expect(shortcut(key('Enter'))).toBeUndefined();
  expect(shortcut(key('Enter', { ctrlKey: true }))).toBeUndefined();
  expect(shortcutRows.map(([name]) => name)).toEqual([
    'Ctrl+N', 'Ctrl+Shift+N', 'Ctrl+Shift+T', 'Ctrl+Tab', 'Ctrl+K', 'Ctrl+Shift+P', 'Ctrl+F', 'Ctrl+Shift+F', 'Ctrl+L', 'F6', 'Ctrl+B', 'Ctrl+.', 'Ctrl+O', 'Ctrl+W', 'Ctrl+Shift+M', 'Shift+Tab', 'Ctrl+U',
    'Ctrl+Shift+Space', 'Enter', 'Ctrl+Enter', 'Up arrow', 'Ctrl+Shift+C', 'Ctrl+Shift+;', 'F2', 'Del', 'Ctrl+Shift+B', 'Ctrl+Shift+E', 'Ctrl+,', 'Ctrl+/', 'Esc',
  ]);
});

it('uses the Command key on macOS, and writes hints its way', () => {
  expect(shortcut(key('k', { metaKey: true }), true)).toBe('palette');
  expect(shortcut(key('N', { metaKey: true, shiftKey: true }), true)).toBe('new-task');
  expect(shortcut(key('k', { ctrlKey: true }), true)).toBeUndefined();
  expect(shortcut(key('k', { metaKey: true }), false)).toBeUndefined();
  expect(shortcut(key('Escape'), true)).toBe('escape');
  expect(shortcut(key('Backspace', { metaKey: true }), true)).toBe('delete');
  expect(shortcut(key('Backspace'), true)).toBeUndefined();
  // Command and Tab switches apps, so this one keeps Control.
  expect(shortcut(key('Tab', { ctrlKey: true }), true)).toBe('recent');
  expect(keyHint('Ctrl+Shift+T', true)).toBe('⇧⌘T');
  expect(keyHint('Ctrl+Tab', true)).toBe('⌃Tab');
  expect(keyHint('Ctrl+K', false)).toBe('Ctrl+K');
});

it.each([['win32', false], ['darwin', true]] as const)('shows every shortcut on %s, on screen and to screen readers', (platform, mac) => {
  vi.stubGlobal('window', { orbit: { platform } });
  try {
    const sheet = renderToStaticMarkup(createElement(ShortcutsSheet, { close() {} }));
    for (const action of Object.keys(shortcuts) as Shortcut[]) {
      expect(sheet).toContain('<kbd>' + keysOf(action) + '</kbd>');
      expect(ariaKeys(action)).toMatch(/^(?:(?:Control|Meta|Shift)\+)*(?:[A-Z]|F\d|Tab|Enter|Space|Escape|Delete|Backspace|ArrowUp|[.,;/])(?: \S+)?$/);
      if (mac && action !== 'recent') expect(keysOf(action) + ariaKeys(action), action).not.toMatch(/Ctrl|Control/);
    }
  } finally { vi.unstubAllGlobals(); }
});
it('gives every shortcut a hint at its control or in the palette', () => {
  const screen = readFileSync('src/ui/index.tsx', 'utf8');
  for (const action of Object.keys(shortcuts)) {
    // These have no control of their own: the sheet lists them, and the message box says what Enter and Esc do.
    if (['palette', 'regions', 'queue', 'send-now', 'escape'].includes(action)) continue;
    expect(screen, action).toContain("listed('" + action + "'");
  }
  for (const action of ['new-chat', 'palette', 'sidebar', 'temporary', 'canvas', 'voice', 'rename', 'delete', 'attach', 'fork']) expect(screen, action).toContain("aria-keyshortcuts={ariaKeys('" + action + "')}");
  for (const action of ['rename', 'delete', 'attach', 'fork', 'export', 'details']) expect(screen, action).toContain("<kbd aria-hidden=\"true\">{keysOf('" + action + "')}</kbd>");
});
