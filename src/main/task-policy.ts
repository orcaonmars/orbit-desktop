import { currentPlan, type Mode, type Thread, type ToolStep } from '../shared';

const planTools = new Set<string>(['list_files', 'read_file', 'search_files', 'update_todos', 'delegate', 'use_skill', 'render_visualization']);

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
