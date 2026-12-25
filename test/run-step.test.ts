import { expect, it } from 'vitest';
import { countWork, runStep } from '../src/main/run-step';
import type { Message, Thread, ToolStep } from '../src/shared';

const step = (name: ToolStep['name'], params: ToolStep['params'] = {}, turn = 'q'): ToolStep => ({ id: name + Math.random(), name, params, status: 'approved', turn });
const reply = (id: string): Message => ({ id, role: 'assistant', text: 'Done.', status: 'done' });
const task = (...messages: Message[]): Thread => ({ id: 't', title: 'Task', updated: 0, mode: 'act', messages });

it('counts files read in a row, in the same turn only', () => {
  const steps = [step('read_file', { path: 'old' }, 'earlier'), step('read_file', { path: 'a' }), step('list_files'), step('read_file', { path: 'b' }), step('read_file', { path: 'c' })];
  expect(steps.map(item => runStep(steps, item).count)).toEqual([1, 1, 1, 1, 2]);
  expect(runStep([], step('restore')).count).toBe(1);
});

it('leaves what a step writes out of the line', () => {
  const edit = step('edit_file', { path: 'a.txt', find: 'old', replace: 'new' });
  expect(runStep([edit], edit, 5)).toEqual({ name: 'edit_file', params: { path: 'a.txt' }, count: 1, ended: 5 });
});

it('says how long a turn took once, under its last reply', () => {
  const thread = task(reply('a'));
  const first = countWork(thread, 11_000);
  thread.messages.push(reply('b'));
  countWork(thread, 20_400.4, first);
  expect(thread.messages.map(message => message.workedMs)).toEqual([undefined, 20_400]);
  const short = task(reply('a'));
  countWork(short, 9999);
  expect(short.messages[0].workedMs).toBeUndefined();
});

it('keeps the time with the task while a step waits for the owner', () => {
  const thread = task(reply('a'));
  thread.steps = [{ ...step('run_command'), status: 'pending' }];
  countWork(thread, 60_000);
  expect([thread.workedMs, thread.messages[0].workedMs]).toEqual([60_000, undefined]);
  thread.steps[0].status = 'approved';
  countWork(thread, 75_000);
  expect([thread.workedMs, thread.messages[0].workedMs]).toEqual([undefined, 75_000]);
});
