import { afterEach, expect, it, vi } from 'vitest';
import type { Thread } from '../src/shared';
import { groupChats } from '../src/ui/groups';

function chat(id: string, date: Date, flags: Partial<Thread> = {}): Thread {
  return { id, title: id, messages: [], mode: 'chat', updated: date.getTime(), ...flags };
}

afterEach(() => vi.unstubAllEnvs());

it('groups every boundary in order with pinned first and archived and temporary hidden', () => {
  const now = new Date(2026, 10, 21, 10);
  const day = (daysAgo: number) => new Date(2026, 10, 21 - daysAgo, 23, 59);
  const chats = [chat('future', day(-1)), chat('today', day(0)), chat('yesterday', day(1)),
    chat('week start', day(2)), chat('week end', day(7)), chat('month start', day(8)),
    chat('month end', day(30)), chat('october', day(31)), chat('older october', day(32)),
    chat('older month', new Date(2026, 8, 15)), chat('older year', new Date(2025, 10, 21)),
    chat('pin', new Date(2024, 4, 1), { pinned: true }), chat('archived', day(0), { archived: true }),
    chat('temporary', day(0), { temporary: true })];
  expect(groupChats(chats.reverse(), now).map(({ label, chats: rows }) => [label, rows.map(row => row.id)])).toEqual([
    ['Pinned', ['pin']], ['Today', ['future', 'today']], ['Yesterday', ['yesterday']],
    ['Previous 7 days', ['week start', 'week end']], ['Previous 30 days', ['month start', 'month end']],
    ['October', ['october', 'older october']], ['September', ['older month']], ['2025', ['older year']],
  ]);
});

it('groups recent December dates by age after New Year, then by year', () => {
  const now = new Date(2027, 0, 1);
  const chats = [chat('December 31', new Date(2026, 11, 31, 23, 59)), chat('Nov 30', new Date(2026, 10, 30))];
  expect(groupChats(chats, now).map(group => group.label)).toEqual(['Yesterday', '2026']);
});

it.each([[2026, 2, 9], [2026, 10, 2]])('compares calendar dates across daylight saving time', (year, month, day) => {
  vi.stubEnv('TZ', 'America/Vancouver');
  const now = new Date(year, month, day, 0, 1);
  const prior = new Date(year, month, day - 1, 23, 59);
  const week = new Date(year, month, day - 7, 0, 1);
  expect(groupChats([chat('Yesterday', prior), chat('Week boundary', week)], now).map(group => group.label))
    .toEqual(['Yesterday', 'Previous 7 days']);
});
