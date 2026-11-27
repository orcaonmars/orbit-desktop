export type TodoState = 'pending' | 'active' | 'done';
export interface Todo { text: string; state: TodoState }

export const todoLimits = { items: 30, text: 200 } as const;

const marks: Record<string, TodoState> = { ' ': 'pending', '': 'pending', x: 'done', X: 'done', '~': 'active', '>': 'active', '-': 'active' };

/**
 * Reads a Markdown checklist the agent sends with `update_todos`.
 * `- [ ] step` is waiting, `- [~] step` or `- [>] step` is in progress and `- [x] step` is done.
 */
export function parseTodos(source: string): Todo[] {
  if (typeof source !== 'string') throw new Error('Send the list as Markdown checklist text.');
  const todos: Todo[] = [];
  for (const line of source.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = /^\s*(?:[-*+]|\d+[.)])?\s*\[([ xX~>-]?)\]\s+(.+?)\s*$/.exec(line);
    if (!match) throw new Error('Write each item as "- [ ] step", "- [~] step" or "- [x] step".');
    const text = match[2].replace(/\s+/g, ' ');
    if (text.length > todoLimits.text) throw new Error('Keep each item under ' + todoLimits.text + ' characters.');
    todos.push({ text, state: marks[match[1]] });
  }
  if (!todos.length) throw new Error('The list needs at least one item.');
  if (todos.length > todoLimits.items) throw new Error('Keep the list to ' + todoLimits.items + ' items or fewer.');
  return todos;
}

export function formatTodos(todos: readonly Todo[]) {
  return todos.map(todo => '- [' + (todo.state === 'done' ? 'x' : todo.state === 'active' ? '~' : ' ') + '] ' + todo.text).join('\n');
}

export function todoProgress(todos: readonly Todo[]) {
  const done = todos.filter(todo => todo.state === 'done').length;
  return { done, total: todos.length, active: todos.find(todo => todo.state === 'active')?.text };
}

export function validTodos(value: unknown): value is Todo[] {
  return Array.isArray(value) && value.length <= todoLimits.items && value.every(item =>
    item && typeof item === 'object' && typeof item.text === 'string' && item.text.length > 0 && item.text.length <= todoLimits.text
    && (item.state === 'pending' || item.state === 'active' || item.state === 'done'));
}

/** Added to the agent's instructions each turn so the list stays in view after long tool output. */
export function todoReminder(todos: readonly Todo[] | undefined) {
  if (!todos?.length) return 'For work with three or more steps, keep a checklist with update_todos and update it as each step finishes.';
  const { done, total } = todoProgress(todos);
  return 'Your current checklist (' + done + ' of ' + total + ' done). Update it with update_todos when a step starts or finishes:\n' + formatTodos(todos);
}
