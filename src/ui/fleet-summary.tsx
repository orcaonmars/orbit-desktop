import * as en from './locales/en';
import { message as uiText } from './locale';
import { rich, Note } from './text';
import { localFleetNote } from './fleet-notes';
import { useId, useState } from 'react';
import type { FleetGoalCombine, FleetGoalEdit, FleetGoalPart, FleetGoalStatus, FleetTask } from '../fleet-types';
import type { WorkspaceChange } from '../shared';

// Text from a model or a copy is never rendered as Markdown, a link or a control.
const plain = (text: string) => text.replace(/[\p{Bidi_Control}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ud800-\udfff]/gu, '�');

function Edit({ edit, number }: { edit: FleetGoalEdit; number: number }) {
  const target = useId();
  const [value, setValue] = useState<'loading' | 'failed' | WorkspaceChange>();
  async function show() {
    if (value === 'loading') return;
    if (value && value !== 'failed') return setValue(undefined);
    setValue('loading');
    try {
      const reply = await window.orbit.fleetGoalEdit(edit.id);
      setValue(reply.ok && reply.value.path === edit.path ? reply.value : 'failed');
    } catch { setValue('failed'); }
  }

  const label = number + '. ' + uiText(edit.created ? en.l10n_created_0 : en.activity_edited_path, plain(edit.path));
  const opened = typeof value === 'object';
  const action = uiText(opened ? en.l10n_hide_edit : value === 'failed' ? en.try_again : en.l10n_review_edit);
  return <div className="fleet-result-edit">
    <bdi>{label}</bdi>
    {edit.preview ? <button className="secondary" aria-expanded={opened} aria-controls={target}
      aria-disabled={value === 'loading'} aria-label={action + ': ' + label}
      onClick={() => void show()}>{action}</button> :
      <span className="fleet-note">{uiText(en.check_the_file_in_its_copy)}</span>}
    <div id={target}>
      {value === 'loading' && <span role="status">{uiText(en.opening_preview)}</span>}
      {value === 'failed' && <span role="status">{uiText(en.couldn_t_show_this_edit_check_the_copy_instead)}</span>}
      {opened && <>
        <strong>{uiText(en.before)}</strong>
        {value.before ? <pre tabIndex={0} aria-label={uiText(en.before_edit)}>{value.before}</pre>
          : <p className="fleet-note">{value.before === null ? uiText(en.new_file) : uiText(en.empty_file)}</p>}
        <strong>{uiText(en.after)}</strong>
        {value.after ? <pre tabIndex={0} aria-label={uiText(en.after_edit)}>{value.after}</pre> : <p className="fleet-note">{uiText(en.empty_file)}</p>}
      </>}
    </div>
  </div>;
}

function TaskReport({ task, edits }: { task: FleetTask; edits: FleetGoalEdit[] }) {
  const [open, setOpen] = useState(false);
  const finished = task.status === 'done';
  const report = finished && task.turns.at(-1)?.text.replace(/(?:^|\n)STATUS:\s*DONE\s*$/i, '').trim();
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{task.group!.number}. <bdi>{task.title}</bdi> · {finished ? uiText(en.reported_back) : uiText(en.stopped)}</summary>
    {open && <div className="fleet-result-body">
      <p className="fleet-note">{rich(en.folder_1d16ae, <bdi>{task.group!.scope}</bdi>)}</p>
      {finished && <><strong>{uiText(en.task_report)}</strong><p dir="auto">{report ? plain(report) : uiText(en.no_summary_was_returned)}</p></>}
      <strong>{uiText(en.confirmed_copy_edits)}</strong>
      {edits.length ? edits.map((edit, index) => <Edit key={edit.id} edit={edit} number={index + 1}/>) :
        <p className="fleet-note">{uiText(en.no_completed_edits_recorded)}</p>}
    </div>}
  </details>;
}

const partState = {
  combined: en.l10n_combined, unchanged: en.l10n_no_changes, skipped: en.l10n_left_out, refused: en.l10n_didn_t_pass_the_check, conflict: en.changes_state_conflict,
} as const satisfies Record<FleetGoalPart['state'], string>;

function CombineResult({ result }: { result: FleetGoalCombine }) {
  const conflicts = result.parts.filter(part => part.state === 'conflict').length;
  return <div className="fleet-combine-result">
    <p role="status">{result.branch ? rich(en.combined_into, <code>{result.branch}</code>) : uiText(en.nothing_was_combined)}
      {conflicts > 0 && ' ' + uiText(conflicts === 1 ? en.combine_conflict_one : en.combine_conflict_many, conflicts)}</p>
    <ul>{result.parts.map(part => <li key={part.number} data-state={part.state}>
      <strong>{part.number}. <bdi>{plain(part.name)}</bdi></strong> · {partState[part.state]}
      {part.note && <span className="fleet-note"> {plain(localFleetNote(part.note))}</span>}
      {part.paths && part.paths.length > 0 && <span className="fleet-note"> <bdi>{part.paths.map(plain).join(', ')}</bdi></span>}
    </li>)}</ul>
    {result.branch && <p className="fleet-note">{uiText(en.your_working_folder_and_current_branch_didn_t_change)}</p>}
  </div>;
}

/** Combining is a PC step: it checks each finished copy and builds one goal branch. It never pushes. */
function Combine({ status }: { status: FleetGoalStatus }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  if (status.combined) return <CombineResult result={status.combined}/>;
  if (!status.copies) return null;
  async function combine() {
    setBusy(true);
    setProblem('');
    try {
      const reply = await window.orbit.fleetCombineGoal(status.id!);
      if (!reply.ok) throw Error(reply.error);
    } catch (error) { setProblem(error instanceof Error && error.message ? error.message : uiText(en.l10n_couldn_t_combine_this_plan)); }
    finally { setBusy(false); }
  }
  return <div className="fleet-combine">
    <Note className="fleet-note">{uiText(en.combine_checks_each_finished_task_s_copy_and_commits)}</Note>
    <button className="primary" disabled={busy} onClick={() => void combine()}>{uiText(en.combine_into_a_goal_branch)}</button>
    {busy && <p role="status" className="fleet-note">{uiText(en.combining)}</p>}
    {problem && <p role="alert" className="error">{problem}</p>}
  </div>;
}

export function FleetSummary({ status, tasks }: { status: FleetGoalStatus; tasks: FleetTask[] }) {
  if (!status.id || status.state === 'running' || status.state === 'interrupted') return null;
  const rows = tasks.filter(task => task.group?.id === status.id).sort((a, b) => a.group!.number - b.group!.number);
  const finished = rows.filter(task => task.status === 'done').length;
  return <section className="fleet-results" aria-label={uiText(en.plan_results)}>
    {rows.length ? <>
      <strong>{uiText(finished === 1 ? en.plan_reports_one : en.plan_reports_many, finished)}</strong>
      <p className="fleet-note">{uiText(en.edits_show_what_you_approved_not_the_current_files)}{!status.combined?.branch && ' ' + uiText(en.l10n_nothing_was_merged_into_your_project)}</p>
      {rows.map(task => <TaskReport key={task.id} task={task}
        edits={status.edits?.filter(edit => edit.taskId === task.id) ?? []}/>)}
      <Combine status={status}/>
    </> : <p className="fleet-note">{uiText(en.no_task_reports_are_available)}</p>}
  </section>;
}
