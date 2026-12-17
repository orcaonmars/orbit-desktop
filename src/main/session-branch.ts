import type { AppData, Attachment, Message, Thread } from '../shared';
import { activePath, allTurns, fromLinear } from '../tree';
import { Workspace } from './workspace';

// File lookups can outlive a turn, another review, a settings change or the entire task.
export function sessionGuard(source: Thread, stillIdle: () => boolean) {
  const { workspace, workspaceId, mode, messages, options, steps } = source;
  const last = messages.at(-1), count = steps?.length;
  return () => stillIdle() && source.mode === mode && source.options === options && source.messages === messages
    && source.messages.at(-1) === last && source.workspace === workspace && source.workspaceId === workspaceId
    && source.steps === steps && source.steps?.length === count
    && !source.steps?.some(step => step.status === 'running' || step.status === 'pending');
}

/** Start from the visible conversation, never an inherited execution state or approval. */
export async function branchSession(source: Thread, id: string, title: string, now: number, stillIdle: () => boolean): Promise<Thread> {
  const { workspace, workspaceId, mode, messages, options } = source;
  const last = messages.at(-1);
  const ready = sessionGuard(source, stillIdle);
  if (source.temporary || !ready() || !last || last.status === 'streaming') throw new Error('Choose a saved conversation with no pending work.');
  if (mode !== 'chat') {
    if (!workspace || !workspaceId) throw new Error('Choose a folder for this task first.');
    await Workspace.open(workspace, workspaceId);
    if (!ready()) throw new Error('The task changed. Open it again before branching.');
  }
  const turns: Message[] = [];
  for (const turn of messages) {
    if (turn.displayOnly || turn.role === 'tool' || turn.toolCalls?.length ||
        (turn.role === 'assistant' && /^\s*\x60{3}orbit-tool\b/im.test(turn.text))) continue;
    const { id, role, text, attachments, model, status } = turn;
    turns.push({ id, role, text, attachments: structuredClone(attachments), model, status, inherited: true });
  }
  if (!turns.length) throw new Error('Send a message before branching this session.');
  const tree = fromLinear(turns);
  const settings = structuredClone(options ?? {});
  delete settings.trusted;
  delete settings.webSearch;
  for (const [tool, permission] of Object.entries(settings.policy ?? {})) {
    if (permission === 'allow') settings.policy![tool] = 'ask';
  }
  return {
    id, title: (title.trim() || 'Branch of ' + source.title).slice(0, 100), created: now, updated: now,
    ...tree, messages: activePath(tree), options: settings,
    projectId: source.projectId, persona: source.persona, connectionId: source.connectionId, model: source.model,
    ...(mode === 'chat' ? { mode, systemPrompt: source.systemPrompt } : { mode: 'plan', workspace, workspaceId }),
  };
}

/** A fork or branch can keep an upload alive, including on an inactive path. */
export function unreferencedUploads(removed: Thread, remaining: Pick<AppData, 'threads' | 'projects'>) {
  const candidates = new Map<string, Attachment>();
  for (const turn of allTurns(removed)) {
    for (const file of turn.attachments ?? []) candidates.set(file.id, file);
  }
  for (const thread of remaining.threads) {
    if (!candidates.size) return [];
    for (const turn of allTurns(thread)) {
      for (const file of turn.attachments ?? []) candidates.delete(file.id);
    }
  }
  for (const project of remaining.projects ?? []) {
    for (const file of project.files) candidates.delete(file.id);
  }
  return [...candidates.values()];
}
