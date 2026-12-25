import { expect, it } from 'vitest';
import type { FleetTask } from '../src/fleet-types';
import type { Thread } from '../src/shared';
import { Away, awayMs, type Back } from '../src/ui/away';
import { chatRecap, fleetRecap, recapLimit } from '../src/ui/recap';

it('waits three minutes, and only for work that was running', () => {
  const away = new Away(), mark = { asked: 'q1', steps: 2 };
  away.leave('a', mark, 0);
  expect(away.back('a', awayMs - 1)).toBeUndefined();
  away.leave('a', undefined, 0);
  expect(away.back('a', awayMs * 9)).toBeUndefined();
  away.leave('a', mark, 1000);
  expect(away.back('b', awayMs * 2)).toBeUndefined();
  expect(away.back('a', awayMs + 1000)).toEqual({ mark, ms: awayMs, at: awayMs + 1000 });
});

it('never tells about the same request twice in a row', () => {
  const away = new Away();
  const trip = (asked: string, from: number) => { away.leave('a', { asked }, from); return Boolean(away.back('a', from + awayMs)); };
  expect([trip('q1', 0), trip('q1', 1e6), trip('q2', 2e6), trip('q2', 3e6)]).toEqual([true, false, true, false]);
});

const back = (mark: Partial<Back['mark']> = {}, minutes = 12): Back => ({ mark: { asked: 'q', steps: 1, ...mark }, ms: minutes * 60_000 + 5_000, at: 1 });
const chat = (last: object, steps: object[] = []) => ({ id: 't', title: 'Tide notes', steps: [{ id: 'old', name: 'read_file', params: {}, status: 'failed' }, ...steps],
  messages: [{ id: 'q', role: 'user', text: 'Go', status: 'done' }, { id: 'r', role: 'assistant', text: '', status: 'done', ...last }] }) as unknown as Thread;
const edit = (path: string) => ({ id: path, name: 'edit_file', params: { path }, status: 'approved', checkpoint: true, changes: [{ path, before: 'a', after: 'b' }] });

it('counts what a chat did meanwhile and says how it stands', () => {
  const work = [edit('a.md'), edit('b.md'), { id: 'x', name: 'run_command', params: {}, status: 'failed' }];
  expect(chatRecap(chat({ text: 'The **times** are fixed.\n\nBoth files agree.' }, work), back(), false))
    .toBe('While you were away (12 min): 3 steps, 2 files changed, 1 failed. It is done. The times are fixed. Both files agree.');
  expect(chatRecap(chat({ text: 'Hello.' }), back({}, 75), false)).toBe('While you were away (1 h 15 min): It is done. Hello.');
  expect(chatRecap(chat({ status: 'error', error: 'No key.' }), back(), false)).toBe('While you were away (12 min): It failed. No key.');
  expect(chatRecap(chat({ status: 'cancelled', text: 'Half' }), back(), false)).toBe('While you were away (12 min): It stopped. Half');
  expect(chatRecap(chat({}, [edit('a.md')]), back(), true)).toBe('While you were away (12 min): 1 step, 1 file changed. It is still working.');
  expect(chatRecap(chat({}), back(), true)).toBe('');
  expect(chatRecap(chat({ text: 'Next' }, [{ id: 'w', name: 'run_command', params: {}, status: 'pending' }]), back(), false)).toBe('While you were away (12 min): It needs you.');
});

it('stays on one line of 400 characters at most', () => {
  const line = chatRecap(chat({ text: 'word\n\n'.repeat(500) }, [edit('a.md')]), back(), false);
  expect(line.length).toBeLessThanOrEqual(recapLimit);
  expect(line).not.toContain('\n');
  expect(line.endsWith('…')).toBe(true);
});

it('counts only the tasks that were running before', () => {
  const task = (id: string, status: string, extra: object = {}) => ({ id, status, turns: [], ...extra }) as unknown as FleetTask;
  const tasks = [task('a', 'done'), task('b', 'running', { question: 'Which?' }), task('c', 'running'), task('d', 'needs-attention', { error: 'No key.' }), task('e', 'stopped'), task('new', 'done')];
  expect(fleetRecap(tasks, back({ tasks: ['a', 'b', 'c', 'd', 'e'] }))).toBe('While you were away (12 min): 1 needs you, 1 done, 1 failed, 1 stopped, 1 still working.');
  expect(fleetRecap(tasks, back({ tasks: ['gone'] }))).toBe('');
});
