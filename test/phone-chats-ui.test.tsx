import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { PhoneChat } from '../src/shared';
import { listedChats, phoneChatProblems, PhoneChats } from '../src/ui/phone-chats';

const chat = (id: string, updated: number, synced = false): PhoneChat => ({ id, title: 'Chat ' + id, updated, synced });

it('shows an off switch and no chat titles until the owner turns it on', () => {
  const html = renderToStaticMarkup(<PhoneChats on={false} busy={false} change={() => undefined}/>);
  expect(html).toContain('role="switch"');
  expect(html).not.toContain('checked');
  expect(html).not.toContain('<ul');
});

it('lists chosen chats first, then the newest, and never hides a chosen one', () => {
  const many = Array.from({ length: 12 }, (_, index) => chat('n' + index, index));
  expect(listedChats([...many, chat('old', -1, true)], '').chats.map(item => item.id).slice(0, 3)).toEqual(['old', 'n11', 'n10']);
  expect(listedChats(many, '')).toMatchObject({ found: 12, chats: { length: 8 } });
  expect(listedChats(many.map(item => ({ ...item, synced: true })), '').chats).toHaveLength(12);
  expect(listedChats(many, ' CHAT N3 ').chats.map(item => item.id)).toEqual(['n3']);
});

it('keeps the search field while a refresh leaves fewer chats than the current filter needs', () => {
  const all = Array.from({ length: 9 }, (_, index) => chat('n' + index, index));
  const few = all.slice(0, 2);
  expect(listedChats(all, '').showSearch).toBe(true);
  expect(listedChats(all, 'n8')).toMatchObject({ found: 1, showSearch: true });
  expect(listedChats(few, 'n8')).toMatchObject({ found: 0, showSearch: true });
  expect(listedChats(few, 'n1')).toMatchObject({ found: 1, showSearch: true });
  expect(listedChats(few, '')).toMatchObject({ found: 2, showSearch: false });
});

it('knows every reason the PC can give, so it can be translated', () => {
  const source = readFileSync(new URL('../src/main/bridge/chats.ts', import.meta.url), 'utf8');
  const reasons = [...source.matchAll(/new Error\('([^']+)'\)/g)].map(match => match[1]);
  expect(new Set(reasons)).toEqual(new Set(phoneChatProblems));
});
