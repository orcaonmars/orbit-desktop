import { goalLength } from '../goal';
import { withAccess } from '../access';
import { acceptPlan, planGoal, planLength, planTodos } from '../plan';
import type { Permission } from '../preferences';
import { currentPlan, numberedPlan, type Mode, type Thread, type ToolStep } from '../shared';
import { isMcpToolName } from './mcp/names';

const planTools = new Set<string>(['list_files', 'read_file', 'search_files', 'update_todos', 'delegate', 'use_skill', 'render_visualization']);

const reviewable = new Set(['list_files', 'read_file', 'search_files', 'write_file', 'edit_file', 'run_command',
  'browse_page', 'browser_action', 'delegate', 'drive_app']);

/** A page can influence later replies, even after the tab closes or the history is summarized. */
export function pageGuard(thread: Pick<Thread, 'steps'>) {
  const review = thread.steps?.some(step => step.status === 'approved' &&
    (step.name === 'browse_page' || step.name === 'browser_action')) ?? false;
  return {
    review,
    offers: (name: string) => !review || reviewable.has(name) || isMcpToolName(name),
    permission: (value: Permission): Permission => review && value === 'allow' ? 'ask' : value,
    mayRun: (decision: ToolStep['decision']) => !review || decision === 'once',
  };
}

/** Apply the mode boundary again at dispatch. A stored approval cannot turn Plan into Act. */
export function taskToolInMode(mode: Mode, tool: ToolStep['name']) {
  return mode === 'act' || (mode === 'plan' && planTools.has(tool));
}

/** Hooks execute local code, even when the tool they're checking only reads. */
export function taskHookTrust(thread: Pick<Thread, 'mode' | 'options'>) {
  return thread.mode === 'act' ? thread.options?.trusted : undefined;
}

/** Identify the exact plan and task controls shown when Start Act was requested. */
export function actPlan(thread: Thread) {
  const text = currentPlan(thread);
  let index = thread.messages.length - 1;
  while (thread.messages[index]?.displayOnly) index--;
  const reply = thread.messages[index];
  if (!text || !reply || !thread.workspace || !thread.workspaceId) return;
  return { text, reply, workspace: thread.workspace, workspaceId: thread.workspaceId, options: thread.options };
}

export function stillCurrentPlan(thread: Thread, accepted: NonNullable<ReturnType<typeof actPlan>>) {
  const current = actPlan(thread);
  return !!current && current.reply === accepted.reply && current.text === accepted.text &&
    current.workspace === accepted.workspace && current.workspaceId === accepted.workspaceId && current.options === accepted.options;
}

/** True while the chat still has the name Pagoda gave it. */
export function madeTitle({ title, messages }: Pick<Thread, 'title' | 'messages'>) {
  const first = messages.find(message => message.role === 'user')?.text.split(/\r?\n/)[0];
  return title === 'New task' || Boolean(first) && title === first!.slice(0, 54);
}

/** Moves the task to Act on the plan and returns the message that starts the work. */
export function applyPlan(thread: Thread, written: string, choice: PlanChoice = {}) {
  const text = choice.text ?? written;
  // A name the owner gave the chat stays.
  if (madeTitle(thread)) thread.title = planGoal(thread, text);
  // For this task only. The folder keeps what the owner chose for it.
  if (choice.access) thread.options = withAccess(thread.options, choice.access);
  thread.mode = 'act';
  thread.plan = text;
  thread.goal = { text: planGoal(thread, text).slice(0, goalLength), ms: 0 };
  const todos = planTodos(text);
  // A checklist from planning is about reading the project, not about this work.
  if (todos) thread.todos = todos; else delete thread.todos;
  return acceptPlan(text, text !== written);
}

/** What the plan card may send along with a yes. */
export interface PlanChoice { access?: 'ask' | 'edit'; text?: string }
export function planChoice(value: unknown): PlanChoice {
  if (value === undefined) return {};
  const { access, text, ...rest } = (value && typeof value === 'object' ? value : { bad: 1 }) as Record<string, unknown>;
  if (Object.keys(rest).length || access !== undefined && access !== 'ask' && access !== 'edit') throw new Error('Choose how the plan should run.');
  if (text === undefined) return { ...(access ? { access } : {}) };
  if (typeof text !== 'string' || text.length > planLength || !numberedPlan(text)) throw new Error('Keep at least one numbered step in the plan.');
  return { ...(access ? { access } : {}), text: text.trim() };
}
