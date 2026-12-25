import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { goalReached, goalState, validGoal } from '../src/goal';
import { applyPlan } from '../src/main/task-policy';
import { decodeHistory } from '../src/main/history-codec';
import { agentInstructions } from '../src/main/tools';
import type { Message, Thread, ToolStep } from '../src/shared';
import GoalRow from '../src/ui/goal-row';

const message = (more: Partial<Message> = {}): Message => ({ id: 'a', role: 'assistant', text: 'So far.', status: 'done', ...more });
const step = (status: ToolStep['status']): ToolStep => ({ id: status, name: 'run_command', params: {}, status });
const task = (more: Partial<Thread> = {}): Thread => ({ id: 't', title: 'Task', updated: 1, mode: 'act', messages: [message()], goal: { text: 'Tidy the guide', ms: 725_000 }, ...more });
const row = (thread: Thread, run?: object) => renderToStaticMarkup(<GoalRow thread={thread} goal={thread.goal!} run={run} stop={() => {}} resume={() => {}} change={async () => true}/>);

it('comes from the plan the owner accepts, and the model is told', () => {
  const thread = task({ mode: 'plan', goal: undefined });
  applyPlan(thread, '# Tidy the guide\n\n1. Read it.\n2. Fix the links.');
  expect(thread.goal).toEqual({ text: 'Tidy the guide', ms: 0 });
  expect(agentInstructions('act', '', 4, undefined, true, 'Tidy the guide')).toContain('The goal the owner set for this work: "Tidy the guide"');
  expect(agentInstructions('act', '', 4)).not.toContain('The goal');
});

it('says whether the work goes on, waits for an answer or is on hold', () => {
  expect(goalState(task(), true)).toBe('working');
  expect(goalState(task({ steps: [step('pending')] }), false)).toBe('waiting');
  expect(goalState(task(), false)).toBe('waiting');
  for (const status of ['cancelled', 'error'] as const) expect(goalState(task({ messages: [message({ status })] }), false)).toBe('paused');
  expect(goalState(task({ messages: [message({ pausedAtLimit: true }), message({ id: 'b' })] }), false)).toBe('paused');
});

it('ends with the work, not while a step is open', () => {
  const todos = [{ text: 'Read it', state: 'done' as const }];
  expect(goalReached({ finished: true })).toBe(true);
  expect(goalReached({ todos })).toBe(true);
  expect(goalReached({ todos, steps: [step('pending')] })).toBe(false);
  expect(goalReached({ todos: [...todos, { text: 'Fix it', state: 'active' }] })).toBe(false);
  expect(goalReached({})).toBe(false);
});

it('offers Pause while it works, Continue on hold, and neither while a step waits', () => {
  expect(row(task(), {})).toMatch(/Working.*12m 05s.*>Pause</);
  expect(row(task({ messages: [message({ status: 'cancelled' })] }))).toMatch(/Paused.*>Continue</);
  const waits = row(task({ steps: [step('pending')] }));
  expect(waits).toContain('Waiting');
  expect(waits).not.toMatch(/>(Pause|Continue)</);
  for (const name of ['Edit the goal', 'Clear the goal']) expect(waits).toContain('aria-label="' + name + '"');
});

it('drops a saved goal it can’t read and keeps the chat', () => {
  expect([undefined, {}, { text: ' ', ms: 1 }, { text: 'a', ms: -1 }, { text: 'a'.repeat(201), ms: 1 }].some(validGoal)).toBe(false);
  const read = (goal: unknown) => decodeHistory(JSON.stringify({ threads: [{ ...task(), goal, workedMs: 5 }] })).data.threads[0];
  expect(read({ text: 'Tidy', ms: 5 }).goal).toEqual({ text: 'Tidy', ms: 5 });
  expect(read({ text: 5 })).toMatchObject({ id: 't' });
  expect(read({ text: 5 }).goal).toBeUndefined();
  expect(read(undefined).workedMs).toBeUndefined();
});
