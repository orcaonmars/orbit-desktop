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

  const label = number + '. ' + (edit.created ? 'Created ' : 'Edited ') + plain(edit.path);
  const opened = typeof value === 'object';
  const action = opened ? 'Hide edit' : value === 'failed' ? 'Try again' : 'Review edit';
  return <div className="fleet-result-edit">
    <bdi>{label}</bdi>
    {edit.preview ? <button className="secondary" aria-expanded={opened} aria-controls={target}
      aria-disabled={value === 'loading'} aria-label={action + ': ' + label}
      onClick={() => void show()}>{action}</button> :
      <span className="fleet-note">Check the file in its copy.</span>}
    <div id={target}>
      {value === 'loading' && <span role="status">Opening preview…</span>}
      {value === 'failed' && <span role="status">Couldn’t show this edit. Check the copy instead.</span>}
      {opened && <>
        <strong>Before</strong>
        {value.before ? <pre tabIndex={0} aria-label="Before edit">{value.before}</pre>
          : <p className="fleet-note">{value.before === null ? 'New file' : 'Empty file'}</p>}
        <strong>After</strong>
        {value.after ? <pre tabIndex={0} aria-label="After edit">{value.after}</pre> : <p className="fleet-note">Empty file</p>}
      </>}
    </div>
  </div>;
}

function TaskReport({ task, edits }: { task: FleetTask; edits: FleetGoalEdit[] }) {
  const [open, setOpen] = useState(false);
  const finished = task.status === 'done';
  const report = finished && task.turns.at(-1)?.text.replace(/(?:^|\n)STATUS:\s*DONE\s*$/i, '').trim();
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{task.group!.number}. <bdi>{task.title}</bdi> · {finished ? 'Reported back' : 'Stopped'}</summary>
    {open && <div className="fleet-result-body">
      <p className="fleet-note">Folder · <bdi>{task.group!.scope}</bdi></p>
      {finished && <><strong>Task report</strong><p dir="auto">{report ? plain(report) : 'No summary was returned.'}</p></>}
      <strong>Confirmed copy edits</strong>
      {edits.length ? edits.map((edit, index) => <Edit key={edit.id} edit={edit} number={index + 1}/>) :
        <p className="fleet-note">No completed edits recorded.</p>}
    </div>}
  </details>;
}

const partState: Record<FleetGoalPart['state'], string> = {
  combined: 'Combined', unchanged: 'No changes', skipped: 'Left out', refused: 'Didn’t pass the check', conflict: 'Conflict',
};

function CombineResult({ result }: { result: FleetGoalCombine }) {
  const conflicts = result.parts.filter(part => part.state === 'conflict').length;
  return <div className="fleet-combine-result">
    <p role="status">{result.branch ? <>Combined into <code>{result.branch}</code>.</> : 'Nothing was combined.'}
      {conflicts > 0 && ` ${conflicts} ${conflicts === 1 ? 'task has a conflict' : 'tasks have conflicts'}.`}</p>
    <ul>{result.parts.map(part => <li key={part.number} data-state={part.state}>
      <strong>{part.number}. <bdi>{plain(part.name)}</bdi></strong> · {partState[part.state]}
      {part.note && <span className="fleet-note"> {plain(part.note)}</span>}
      {part.paths && part.paths.length > 0 && <span className="fleet-note"> <bdi>{part.paths.map(plain).join(', ')}</bdi></span>}
    </li>)}</ul>
    {result.branch && <p className="fleet-note">Your working folder and current branch didn’t change. Review the branch,
      then merge or push it yourself.</p>}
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
    } catch (error) { setProblem(error instanceof Error && error.message ? error.message : 'Couldn’t combine this plan.'); }
    finally { setBusy(false); }
  }
  return <div className="fleet-combine">
    <p className="fleet-note">Combine checks each finished task’s copy and commits the passing ones, in plan order, onto a
      new branch from the plan’s commit. Tasks that change the same file are flagged and left out.</p>
    <button className="primary" disabled={busy} onClick={() => void combine()}>Combine into a goal branch</button>
    {busy && <p role="status" className="fleet-note">Combining…</p>}
    {problem && <p role="alert" className="error">{problem}</p>}
  </div>;
}

export function FleetSummary({ status, tasks }: { status: FleetGoalStatus; tasks: FleetTask[] }) {
  if (!status.id || status.state === 'running' || status.state === 'interrupted') return null;
  const rows = tasks.filter(task => task.group?.id === status.id).sort((a, b) => a.group!.number - b.group!.number);
  const finished = rows.filter(task => task.status === 'done').length;
  return <section className="fleet-results" aria-label="Plan results">
    {rows.length ? <>
      <strong>Plan results · {finished} {finished === 1 ? 'report' : 'reports'} available</strong>
      <p className="fleet-note">Edits show what you approved, not the current files.
        {!status.combined?.branch && ' Nothing was merged into your project.'}</p>
      {rows.map(task => <TaskReport key={task.id} task={task}
        edits={status.edits?.filter(edit => edit.taskId === task.id) ?? []}/>)}
      <Combine status={status}/>
    </> : <p className="fleet-note">No task reports are available.</p>}
  </section>;
}
