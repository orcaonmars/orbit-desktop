import { expect, it } from 'vitest';
import { findActions, matchScore } from '../src/ui/palette-search';

const items = [{ label: 'New chat', words: 'start, conversation' }, { label: 'Toggle theme', words: 'dark mode, light mode, night' },
  { label: 'Settings', words: 'preferences, language' }, { label: 'Temporary chat' }, { label: 'Search all chats' }];
const labels = (typed: string) => findActions(items, typed).map(found => found.item.label);

it('keeps the order when nothing is typed', () => expect(labels(' ')).toEqual(items.map(item => item.label)));
it('puts a name that starts with the words first', () => {
  expect(labels('se')).toEqual(['Settings', 'Search all chats']);
  expect(labels('chat')).toEqual(['New chat', 'Temporary chat', 'Search all chats']);
});
it('finds a name by the first letters of its words', () => {
  expect(labels('nch')).toEqual(['New chat']);
  expect(labels('sac')).toEqual(['Search all chats']);
  expect(matchScore('New chat', 'nct')).toBeUndefined();
  expect(matchScore('New chat', 'xyz')).toBeUndefined();
});
it('finds an action by another word for it, and says which', () => {
  expect(findActions(items, 'dark')).toEqual([expect.objectContaining({ item: items[1], alias: 'dark mode' })]);
  expect(findActions(items, 'theme')[0].alias).toBeUndefined();
  expect(findActions([{ label: '切换主题', words: '深色模式, 浅色模式' }], '深色')[0].alias).toBe('深色模式');
});
