import { expect, it } from 'vitest';
import { setChatFlag } from '../src/main/chat-flags';
import type { Thread } from '../src/shared';

const chat = (): Thread => ({ id: 'task', title: 'Task', updated: 0, mode: 'act', messages: [] });

it('leaves the tool servers of a pinned task running and ends those of an archived one', () => {
  const ended: string[] = [], thread = chat();
  for (const value of [true, false]) {
    setChatFlag(thread, 'pin', value, id => ended.push(id));
    expect(thread.pinned).toBe(value);
  }
  expect(ended).toEqual([]);
  setChatFlag(thread, 'archive', true, id => ended.push(id));
  expect(ended).toEqual(['task']);
  setChatFlag(thread, 'archive', false, id => ended.push(id));
  expect(thread.archived).toBe(false);
  expect(ended).toEqual(['task']);
});

it('takes only on or off', () => {
  const thread = chat();
  expect(() => setChatFlag(thread, 'pin', 'yes', () => {})).toThrow('Choose on or off.');
  expect(thread.pinned).toBeUndefined();
});
