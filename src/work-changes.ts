import { projectHunks, reviewHunks } from './hunks';
import type { ToolStep, WorkspaceChange } from './shared';

/** What the change review shows: the work done for the latest message, or everything this chat changed. */
export type WorkScope = 'turn' | 'all';

export interface UndoChoice {
  scope: WorkScope;
  /** The newest step the person saw. A later one means the files are no longer the ones in the review. */
  last: string;
  /** Without `hunks`, the whole file goes back. */
  files: { path: string; hunks?: number[] }[];
}

/** Several edits of one file read as one: from how it was to how it is now. A file back at its old text is left out. */
export function mergeChanges(steps: readonly ToolStep[]): WorkspaceChange[] {
  const files = new Map<string, WorkspaceChange>();
  for (const change of steps.flatMap(step => step.changes ?? [])) {
    const first = files.get(change.path);
    files.set(change.path, first ? { ...first, after: change.after } : change);
  }
  return [...files.values()].filter(change => change.before !== change.after);
}

/** The steps that changed files, oldest first. The latest work starts at its first edit, so a rewind since then counts too. */
export function workSteps(steps: readonly ToolStep[], scope: WorkScope, turn?: string): ToolStep[] {
  const changed = steps.filter(step => step.checkpoint && step.changes?.length);
  if (scope === 'all') return changed;
  const start = turn === undefined ? -1 : changed.findIndex(step => step.turn === turn && step.name !== 'restore');
  return start < 0 ? [] : changed.slice(start);
}

const stale = 'These files changed since you opened the review. Look at the changes again.';

/** The files with the chosen changes taken out. Only the paths and positions come from the window, never any text. */
export function undoneChanges(steps: readonly ToolStep[], turn: string | undefined, { scope, last, files }: UndoChoice): WorkspaceChange[] {
  const work = workSteps(steps, scope, turn), changes = new Map(mergeChanges(work).map(change => [change.path, change]));
  if (work.at(-1)?.id !== last) throw new Error(stale);
  return files.map(({ path, hunks: chosen }) => {
    const change = changes.get(path);
    if (!change) throw new Error(stale);
    changes.delete(path);
    let after = change.before;
    if (chosen) {
      const hunks = reviewHunks([change]);
      if (!chosen.length || chosen.some(index => !hunks[index])) throw new Error(stale);
      const kept = hunks.map((_, index) => index).filter(index => !chosen.includes(index));
      if (kept.length) after = projectHunks([change], hunks, kept)[0]!.after;
    }
    return { path, before: change.after, after };
  });
}

export function undoChoice(value: unknown): UndoChoice {
  const { scope, last, files } = (value ?? {}) as Partial<UndoChoice>;
  if ((scope !== 'turn' && scope !== 'all') || typeof last !== 'string' || !Array.isArray(files) || !files.length || files.length > 1000
    || !files.every(file => file && typeof file.path === 'string' && (file.hunks === undefined || Array.isArray(file.hunks) && file.hunks.every(Number.isInteger)))) throw new Error('Choose the changes again.');
  return { scope, last, files: files.map(({ path, hunks }) => ({ path, ...(hunks ? { hunks } : {}) })) };
}
