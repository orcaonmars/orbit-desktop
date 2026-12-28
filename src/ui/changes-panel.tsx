import * as en from './locales/en';
import { message as uiText } from './locale';
import { useEffect, useId, useRef, useState } from 'react';
import type { GitChange, GitChanges, WorkspaceChange } from '../shared';
import { ChangePreview } from './diff';
import { ErrorNote } from './error-note';

const stateLabels = {
  added: en.changes_state_new, untracked: en.changes_state_new, modified: en.changes_state_edited, deleted: en.changes_state_removed, renamed: en.changes_state_renamed, conflicted: en.changes_state_conflict,
} as const satisfies Record<GitChange['state'], string>;

/** Files a commit starts with: everything except likely secrets and unresolved conflicts. */
export function defaultChoice(files: readonly GitChange[]): Set<string> {
  return new Set(files.filter(file => !file.secret && file.state !== 'conflicted').map(file => file.path));
}

export function changesSummary(changes: GitChanges | undefined): string {
  if (!changes?.repository) return '';
  const count = changes.files.length;
  const files = count === 1 ? uiText(en.changes_count_single) : count
    ? uiText(changes.truncated ? en.changes_count_truncated : en.changes_count_many, count) : uiText(en.changes_no_uncommitted);
  return changes.branch ? uiText(en.changes_on_branch, files, changes.branch) : files;
}

/**
 * Everything the task folder has not committed yet, with the same diff view as a proposed edit,
 * and a commit of the chosen files. Pushing stays the owner's step.
 */
export function ChangesPanel({ threadId, refresh, busy, onReview }: { threadId: string; refresh: string; busy: boolean; onReview?: () => void }) {
  const [changes, setChanges] = useState<GitChanges>();
  const [error, setError] = useState('');
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [shown, setShown] = useState<{ path: string; change?: WorkspaceChange; error?: string }>();
  const [message, setMessage] = useState('');
  const [committing, setCommitting] = useState(false);
  const [note, setNote] = useState('');
  const messageId = useId();
  const seen = useRef(new Set<string>());

  async function load(keepNote = false) {
    const reply = await window.orbit.gitChanges(threadId);
    if (!reply.ok) { setError(reply.error); return; }
    setError('');
    if (!keepNote) setNote('');
    const known = seen.current;
    seen.current = new Set(reply.value.files.map(file => file.path));
    setChanges(reply.value);
    setChosen(current => {
      const next = new Set([...current].filter(path => seen.current.has(path)));
      // Newly changed files join the commit unless they look like secrets or conflicts.
      for (const path of defaultChoice(reply.value.files)) if (!known.has(path)) next.add(path);
      return next;
    });
    setShown(current => current && reply.value.files.some(file => file.path === current.path) ? current : undefined);
  }

  useEffect(() => {
    seen.current = new Set();
    setChanges(undefined); setChosen(new Set()); setShown(undefined); setMessage(''); setNote('');
  }, [threadId]);
  useEffect(() => { void load(true); }, [threadId, refresh]);

  async function show(path: string) {
    if (shown?.path === path) { setShown(undefined); return; }
    setShown({ path });
    const reply = await window.orbit.gitDiff(threadId, path);
    setShown(current => current?.path !== path ? current : reply.ok ? { path, change: reply.value } : { path, error: reply.error });
  }

  async function commit() {
    setCommitting(true);
    const reply = await window.orbit.gitCommit(threadId, message, [...chosen]);
    setCommitting(false);
    if (!reply.ok) { setNote(''); setError(reply.error); return; }
    setMessage('');
    await load();
    setNote(uiText(en.changes_committed_hash, reply.value.hash, reply.value.subject));
  }

  if (!changes?.repository && !error) return null;
  const files = changes?.files ?? [];
  const ready = chosen.size > 0 && Boolean(message.trim()) && !busy && !committing;
  return <section className="work-activity changes-panel" aria-label={uiText(en.changes)}>
    <details onToggle={event => { if (event.currentTarget.open) void load(true); }}>
      <summary>
        <span className="work-activity-heading">{uiText(en.changes)}</span>
        <span className="work-activity-count">{changes ? changesSummary(changes) : error ? uiText(en.unavailable_open_for_details) : ''}</span>
        {files.some(file => file.state === 'conflicted') && <span className="work-activity-alert">{uiText(en.conflicts_to_resolve)}</span>}
      </summary>
      {error && <ErrorNote error={error} className="error changes-error"/>}
      {files.length ? <>
        <ul className="changes-list">
          {files.map(file => <li key={file.path} className="changes-file">
            <input type="checkbox" checked={chosen.has(file.path)} disabled={file.state === 'conflicted'}
              aria-label={uiText(en.changes_include_commit, file.path)}
              onChange={event => setChosen(current => {
                const next = new Set(current);
                if (event.target.checked) next.add(file.path); else next.delete(file.path);
                return next;
              })}/>
            <button type="button" className="changes-name" aria-expanded={shown?.path === file.path}
              disabled={file.secret} title={file.secret ? uiText(en.orbit_does_not_show_files_that_may_hold_secrets) : file.from ? uiText(en.changes_renamed_from, file.from) : undefined}
              onClick={() => void show(file.path)}>{file.path}</button>
            <span className={'changes-state ' + file.state}>{file.secret ? uiText(en.may_hold_a_secret) : uiText(stateLabels[file.state])}</span>
          </li>)}
        </ul>
        {shown && <div className="changes-diff">
          {shown.change ? <ChangePreview changes={[shown.change]}/> : shown.error ? <ErrorNote error={shown.error}/> : <p className="muted" role="status">{uiText(en.loading_the_diff)}</p>}
        </div>}
        <div className="changes-commit">
          <label htmlFor={messageId}>{uiText(en.commit_message)}</label>
          <textarea id={messageId} rows={2} maxLength={5000} value={message} placeholder={uiText(en.describe_what_changed_and_why)}
            onChange={event => setMessage(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && ready) { event.preventDefault(); void commit(); } }}/>
          <div className="changes-actions">
            <small>{chosen.size === 1 ? uiText(en.n_1_file_chosen) : uiText(en.changes_chosen_count, chosen.size)}{busy ? ' · ' + uiText(en.commit_when_the_task_finishes_its_step) : ''}</small>
            {onReview && <button type="button" className="secondary" disabled={busy || committing} title={uiText(en.ask_the_model_to_look_for_problems_before_you)} onClick={onReview}>{uiText(en.review)}</button>}
            <button type="button" className="primary" disabled={!ready} onClick={() => void commit()}>{committing ? uiText(en.committing) : uiText(en.commit)}</button>
          </div>
        </div>
      </> : changes?.repository && <div className="changes-empty">
        <p className="work-empty-activity">{uiText(en.nothing_to_commit_changes_the_task_makes_in_this)}</p>
        {onReview && <button type="button" className="secondary" disabled={busy} title={uiText(en.review_the_commits_this_branch_adds_to_its_base)} onClick={onReview}>{uiText(en.review_this_branch)}</button>}
      </div>}
      {note && <p className="changes-note" role="status">{note}</p>}
    </details>
  </section>;
}
