import { useMemo } from 'react';
import type { ToolStep, WorkspaceChange } from '../shared';
import { ChangePreview, LineCounts } from './diff';
import * as en from './locales/en';
import { message as uiText } from './locale';
import { rich } from './text';
import { Icon } from './visuals';

/** Several edits of one file read as one: from how it was to how it is now. A file back at its old text is left out. */
export function mergeChanges(steps: readonly ToolStep[]): WorkspaceChange[] {
  const files = new Map<string, WorkspaceChange>();
  for (const change of steps.flatMap(step => step.changes ?? [])) {
    const first = files.get(change.path);
    files.set(change.path, first ? { ...first, after: change.after } : change);
  }
  return [...files.values()].filter(change => change.before !== change.after);
}

/** "Edited 3 files +42 −7", with a row and its diff for each file. */
export function EditedRow({ steps, open }: { steps: readonly ToolStep[]; open?: boolean }) {
  const changes = useMemo(() => mergeChanges(steps), [steps]);
  const allowed = steps.every(step => step.decision), only = changes.length === 1 ? changes[0] : undefined;
  if (!changes.length) return <p className="tool-output">{uiText(en.edited_back)}</p>;
  return <details className="tool-output explored edited" open={open}>
    <summary><span className={allowed ? 'positive' : undefined}><Icon name={allowed ? 'check' : 'edit'} size={16}/></span> {only
      ? rich(only.before === null ? en.activity_wrote_path : en.activity_edited_path, <span className="path-text">{only.path}</span>) : uiText(en.edited_files, changes.length)} <LineCounts changes={changes}/></summary>
    {only ? <ChangePreview changes={changes}/> : changes.map(change => <EditedFile key={change.path} change={change}/>)}
  </details>;
}

function EditedFile({ change }: { change: WorkspaceChange }) {
  const changes = useMemo(() => [change], [change]);
  return <details className="tool-output"><summary><span className="path-text">{change.path}</span> <LineCounts changes={changes}/></summary><ChangePreview changes={changes}/></details>;
}
