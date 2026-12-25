import { useMemo } from 'react';
import type { Thread, ToolStep, WorkspaceChange } from '../shared';
import { currentTurn } from '../rewind';
import { mergeChanges, workSteps } from '../work-changes';
import { ChangePreview, LineCounts } from './diff';
import * as en from './locales/en';
import { message as uiText } from './locale';
import { rich } from './text';
import { Icon } from './visuals';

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

const filesText = (count: number) => count === 1 ? uiText(en.explored_file) : uiText(en.explored_files, count);

/**
 * What the latest message changed, under its reply. It opens the review, which never has to be answered. A task that
 * ended by itself says Done. One that was stopped or failed shows only the files, since its reply says how it ended.
 */
export function WorkDone({ thread, open }: { thread: Thread; open: () => void }) {
  const turn = currentTurn(thread.messages);
  const changes = useMemo(() => mergeChanges(workSteps(thread.steps ?? [], 'turn', turn)), [thread.steps, turn]);
  if (!changes.length) return null;
  const last = thread.messages.at(-1);
  if (last?.role === 'assistant' && last.status === 'done') return <section className="work-done" aria-label={uiText(en.work_done)}>
    <span className="positive"><Icon name="check" size={16}/></span><strong>{uiText(en.flow_copy_19)}</strong><LineCounts changes={changes}/>
    <button type="button" className="secondary" onClick={open}>{changes.length === 1 ? uiText(en.work_review_file) : uiText(en.work_review_files, changes.length)}</button>
  </section>;
  return <button type="button" className="secondary work-pill" title={uiText(en.review_changes)} onClick={open}><Icon name="edit" size={16}/>{filesText(changes.length)}<LineCounts changes={changes}/></button>;
}
