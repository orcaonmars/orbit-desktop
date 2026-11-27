import { expect, it } from 'vitest';
import { agentInstructions, parseTool, toolNames } from '../src/main/tools';
import { formatTodos, parseTodos, todoProgress, todoReminder, validTodos } from '../src/todos';

it('reads a Markdown checklist with waiting, active and done items', () => {
  const todos = parseTodos('- [x] Read the failing test\n- [~] Fix the parser\n- [ ] Run the suite\n1. [>] Numbered active\n* [X] Star done');
  expect(todos).toEqual([
    { text: 'Read the failing test', state: 'done' },
    { text: 'Fix the parser', state: 'active' },
    { text: 'Run the suite', state: 'pending' },
    { text: 'Numbered active', state: 'active' },
    { text: 'Star done', state: 'done' },
  ]);
  expect(todoProgress(todos)).toEqual({ done: 2, total: 5, active: 'Fix the parser' });
});

it('round-trips through the formatter', () => {
  const todos = parseTodos('- [ ] one\n- [~] two\n- [x] three');
  expect(parseTodos(formatTodos(todos))).toEqual(todos);
});

it('rejects lines that are not checklist items, empty lists and oversized lists', () => {
  expect(() => parseTodos('Just some prose')).toThrow('- [ ] step');
  expect(() => parseTodos('\n\n')).toThrow('at least one');
  expect(() => parseTodos(Array.from({ length: 31 }, (_, i) => '- [ ] step ' + i).join('\n'))).toThrow('30 items');
  expect(() => parseTodos('- [ ] ' + 'x'.repeat(201))).toThrow('200 characters');
});

it('validates saved lists so a damaged history drops only the checklist', () => {
  expect(validTodos([{ text: 'a', state: 'done' }])).toBe(true);
  expect(validTodos([{ text: 'a', state: 'later' }])).toBe(false);
  expect(validTodos([{ text: '', state: 'done' }])).toBe(false);
  expect(validTodos('nope')).toBe(false);
});

it('offers update_todos in Plan and Act but not in chat', () => {
  expect(toolNames('chat', 5)).not.toContain('update_todos');
  expect(toolNames('plan', 5)).toContain('update_todos');
  expect(toolNames('act', 5)).toContain('update_todos');
  const call = parseTool('', [{ id: 'c1', name: 'update_todos', arguments: JSON.stringify({ list: '- [ ] a' }) }], toolNames('plan', 5));
  expect(call).toEqual({ name: 'update_todos', params: { list: '- [ ] a' }, callId: 'c1' });
});

it('keeps the current checklist in the agent instructions', () => {
  const todos = parseTodos('- [x] a\n- [~] b');
  const text = agentInstructions('act', '', 5, todos);
  expect(text).toContain('1 of 2 done');
  expect(text).toContain('- [~] b');
  expect(todoReminder(undefined)).toContain('update_todos');
});
