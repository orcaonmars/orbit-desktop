import { useEffect, useMemo, useRef, useState } from 'react';
import { reviewHunks, type Hunk } from '../hunks';
import { currentTurn } from '../rewind';
import type { Reply, Thread, WorkspaceChange } from '../shared';
import { mergeChanges, workSteps, type WorkScope } from '../work-changes';
import { DiffFile, LineCounts, LineNumber } from './diff';
import * as en from './locales/en';
import { message as uiText } from './locale';

interface Note { path: string; line?: number; text: string }
/** What was kept and noted, for as long as Pagoda is open. Closing the panel loses neither. */
interface Marks { kept: Set<string>; notes: Note[]; draft?: Note }
const remembered = new Map<string, Marks>();

/** One decision: a change inside a file, or a whole file when it can't be split. */
interface Unit { path: string; hunk?: number; line?: number; key: string }

function unitsOf(change: WorkspaceChange, hunks: Hunk[]): Unit[] {
  const { path } = change;
  if (hunks.length < 2) return [{ path, line: hunks[0]?.line, key: JSON.stringify([path, change.before, change.after]) }];
  return hunks.map(({ line, cut, add }, hunk) => ({ path, hunk, line, key: JSON.stringify([path, cut, add, hunks.slice(0, hunk).filter(other => other.cut === cut && other.add === add).length]) }));
}

/** The message a person's notes become. */
export function notesText(notes: readonly Note[]): string {
  return [uiText(en.work_notes_intro), ...notes.map(({ path, line, text }) => '- ' + (line ? uiText(en.work_note_line, path, line) : path) + ': ' + text.trim())].join('\n');
}

/** What Pagoda changed, to look through at any time. Nothing here has to be answered: a change left alone stays. */
export default function ChangeReview({ thread, busy, undone, restore, send }: {
  thread: Thread;
  /** A reply is on its way or a step waits, so the files can't be touched now. */
  busy: boolean;
  undone: (thread: Thread) => void;
  restore: (step: string) => void;
  send: (text: string) => void;
}) {
  const [scope, setScope] = useState<WorkScope>(() => mergeChanges(workSteps(thread.steps ?? [], 'turn', currentTurn(thread.messages))).length ? 'turn' : 'all');
  const [, redraw] = useState(0), [working, setWorking] = useState(false), [said, setSaid] = useState<{ text: string; failed?: boolean; step?: string }>();
  const panel = useRef<HTMLDivElement>(null), next = useRef<number>();
  let marks = remembered.get(thread.id);
  if (!marks) remembered.set(thread.id, marks = { kept: new Set(), notes: [] });
  const { kept, notes, draft } = marks;
  const change = (edit: Partial<Marks>) => { Object.assign(marks!, edit); redraw(count => count + 1); };
  const turn = currentTurn(thread.messages);
  const work = useMemo(() => workSteps(thread.steps ?? [], scope, turn), [thread.steps, scope, turn]);
  const files = useMemo(() => mergeChanges(work).map(change => { const hunks = reviewHunks([change]); return { change, units: unitsOf(change, hunks) }; }), [work]);
  const units = files.flatMap(file => file.units), left = units.filter(unit => !kept.has(unit.key));
  const locked = busy || working || thread.mode !== 'act';

  useEffect(() => {
    if (next.current === undefined) return;
    // The next open change, from where the last answer was given.
    const open = panel.current?.querySelectorAll<HTMLElement>('[data-unit][data-open] button');
    const from = next.current;
    next.current = undefined;
    const buttons = [...open ?? []].filter(button => button.dataset.keep !== undefined);
    (buttons.find(button => Number(button.closest<HTMLElement>('[data-unit]')!.dataset.unit) >= from) ?? buttons[0] ?? panel.current?.querySelector<HTMLElement>('.work-scope button'))?.focus();
  });

  const keep = (chosen: Unit[]) => { next.current = units.indexOf(chosen[0]!); change({ kept: new Set([...kept, ...chosen.map(unit => unit.key)]) }); setSaid(undefined); };
  async function undo(chosen: Unit[]) {
    if (locked || !chosen.length) return;
    const paths = [...new Set(chosen.map(unit => unit.path))];
    setWorking(true);
    const result: Reply<Thread> = await window.orbit.undoWork(thread.id, { scope, last: work.at(-1)!.id, files: paths.map(path => {
      const mine = chosen.filter(unit => unit.path === path), all = files.find(file => file.change.path === path)!.units;
      return mine.length === all.length ? { path } : { path, hunks: mine.map(unit => unit.hunk!) };
    }) });
    setWorking(false);
    if (!result.ok) { setSaid({ text: result.error, failed: true }); return; }
    next.current = units.indexOf(chosen[0]!);
    setSaid({ text: paths.length === 1 ? uiText(en.work_undid_file, paths[0]!) : uiText(en.work_undid_files, paths.length), step: result.value.steps?.at(-1)?.id });
    undone(result.value);
  }
  // The keys answer from the whole panel, its close button too, since that has the focus at first.
  useEffect(() => {
    const aside = panel.current?.closest<HTMLElement>('.side-panel');
    aside?.addEventListener('keydown', key);
    return () => aside?.removeEventListener('keydown', key);
  });
  function key(event: KeyboardEvent) {
    const letter = event.key.toLowerCase();
    if (event.ctrlKey || event.altKey || event.metaKey || (letter !== 'k' && letter !== 'u') || (event.target as HTMLElement).closest('textarea,input')) return;
    const at = (event.target as HTMLElement).closest<HTMLElement>('[data-unit]'), unit = at ? units[Number(at.dataset.unit)] : left[0];
    if (!unit || event.repeat) return;
    event.preventDefault();
    if (letter === 'u') void undo([unit]); else if (!kept.has(unit.key)) keep([unit]);
  }

  const answers = (unit: Unit) => <div className="work-answers" role="group" data-unit={units.indexOf(unit)} data-open={kept.has(unit.key) ? undefined : ''} aria-label={unit.hunk === undefined ? unit.path : uiText(en.work_note_line, unit.path, unit.line ?? 1)}>
    {kept.has(unit.key) ? <span className="muted">{uiText(en.work_kept)}</span>
      : <button type="button" className="secondary" data-keep="" aria-keyshortcuts="K" onClick={() => keep([unit])}>{uiText(en.work_keep)} <kbd aria-hidden="true">K</kbd></button>}
    <button type="button" className="secondary" aria-keyshortcuts="U" disabled={locked} onClick={() => void undo([unit])}>{uiText(en.undo)} <kbd aria-hidden="true">U</kbd></button>
    <button type="button" className="secondary" onClick={() => change({ draft: { path: unit.path, line: unit.line, text: draft?.text ?? '' } })}>{uiText(en.fleet_lead_comment)}</button>
  </div>;

  const rest = left.length < units.length;
  return <>
    <div className="scroll work-review" ref={panel}>
      <div className="work-head">
        <div className="segment work-scope" role="group" aria-label={uiText(en.work_scope)}>{(['turn', 'all'] as const).map(value =>
          <button type="button" key={value} className={scope === value ? 'selected' : undefined} aria-pressed={scope === value} onClick={() => { setScope(value); setSaid(undefined); }}>{uiText(value === 'turn' ? en.work_last_turn : en.work_all)}</button>)}</div>
        {files.length > 0 && <p>{files.length === 1 ? uiText(en.explored_file) : uiText(en.explored_files, files.length)}<LineCounts changes={files.map(file => file.change)}/></p>}
        {left.length > 0 && <button type="button" className="secondary" disabled={locked} onClick={() => void undo(left)}>{uiText(rest ? en.work_undo_rest : en.work_undo_all)}</button>}
      </div>
      {busy && files.length > 0 && <p className="muted">{uiText(en.work_busy)}</p>}
      <p role={said?.failed ? 'alert' : 'status'} className={said ? 'work-said' : 'visually-hidden'}>{said?.text}{said?.step && !busy && <button type="button" className="text-action" onClick={() => restore(said.step!)}>{uiText(en.work_put_back)}</button>}</p>
      {!files.length && <p className="muted">{uiText(scope === 'turn' ? en.work_none_turn : en.work_none)}</p>}
      <div className="diff-list">{files.map(({ change: file, units }) => <DiffFile key={file.path} change={file}
        mark={line => <LineNumber line={line} pick={() => change({ draft: { path: file.path, line, text: draft?.text ?? '' } })}/>}
        actions={<LineCounts changes={[file]}/>}
        under={index => units.length > 1 ? units[index] && answers(units[index]) : null}
        footer={<>
          {units.length === 1 && answers(units[0]!)}
          {notes.map((note, index) => note.path === file.path && <p key={index} className="work-note"><span>{note.line ? uiText(en.work_line, note.line) + ' ' : ''}{note.text}</span>
            <button type="button" className="text-action" onClick={() => change({ notes: notes.filter(item => item !== note) })}>{uiText(en.remove)}</button></p>)}
          {draft?.path === file.path && <form className="work-comment" onSubmit={event => { event.preventDefault(); if (draft.text.trim()) change({ notes: [...notes, draft], draft: undefined }); }}>
            <label>{draft.line ? uiText(en.fleet_lead_comment_line, draft.line) : uiText(en.fleet_lead_comment)}
              <textarea rows={2} autoFocus key={draft.line} maxLength={2000} value={draft.text} onChange={event => change({ draft: { ...draft, text: event.target.value } })}/></label>
            <button type="button" className="secondary" onClick={() => change({ draft: undefined })}>{uiText(en.cancel)}</button>
            <button type="submit" className="secondary" disabled={!draft.text.trim()}>{uiText(en.work_add_comment)}</button>
          </form>}
        </>}/>)}</div>
      {scope === 'all' && work.length > 0 && <details className="tool-output"><summary>{uiText(en.work_steps)}</summary>{work.map(step => <p key={step.id} className="work-note"><span>{step.output}</span>
        <button type="button" className="text-action" disabled={locked} onClick={() => restore(step.id)}>{uiText(en.restore_to_before_this_step)}</button></p>)}</details>}
    </div>
    {notes.length > 0 && <div className="work-send"><button type="button" className="primary" disabled={busy} onClick={() => { send(notesText(notes)); change({ notes: [] }); }}>{notes.length === 1 ? uiText(en.work_send_comment) : uiText(en.work_send_comments, notes.length)}</button></div>}
  </>;
}
