import { useCallback, useEffect, useRef, useState } from 'react';
import type { GithubIssue, GithubStatus, GithubWork, MergeMethod, PullList, PullRow, WorkEvent, WorkStep } from '../github-work';
import { readIssue } from '../github-work';
import type { Reply } from '../shared';
import { ErrorNote } from './error-note';
import * as en from './locales/en';
import { dateLocale, message as uiText, type English } from './locale';
import { Note } from './text';

const issues: Record<GithubIssue, English> = {
  off: en.github_issue_off, moved: en.github_issue_moved, busy: en.github_issue_busy, gone: en.github_issue_gone, root: en.github_issue_root, full: en.github_issue_full,
  unreadable: en.github_issue_unreadable, pick: en.github_issue_pick, method: en.github_issue_method, closed: en.github_issue_closed, changed: en.github_issue_changed,
  retargeted: en.github_issue_retargeted, draft: en.github_issue_draft, conflict: en.github_issue_conflict, behind: en.github_issue_behind, review_needed: en.github_issue_review_needed,
  review_changes: en.github_issue_review_changes, blocked: en.github_issue_blocked, unsettled: en.github_issue_unsettled, checks_failed: en.github_issue_checks_failed,
  checks_running: en.github_issue_checks_running, checks_none: en.github_issue_checks_none, checks_slow: en.github_issue_checks_slow, refused: en.github_issue_refused,
  restarted: en.github_issue_restarted, offline: en.github_issue_offline, gh_missing: en.github_issue_gh_missing, gh_signed_out: en.github_issue_gh_signed_out, gh_unreadable: en.github_issue_gh_unreadable,
};
/** Orbit's own sentences in the owner's language. What GitHub or Git said stays as it is. */
export function githubText(text: string): string {
  const found = readIssue(text);
  return found ? uiText(issues[found.issue], ...found.args) : text;
}

// Titles, names and branches are other people's text: shown as plain text, never as Markdown or a link.
const plain = (text: string) => text.replace(/[\p{Bidi_Control}\p{Cc}]/gu, ' ');
const methods: Record<MergeMethod, English> = { squash: en.github_method_squash, merge: en.github_method_merge, rebase: en.github_method_rebase };
const steps: Record<WorkStep, English> = { waiting: en.github_step_waiting, checks: en.github_step_checks, merging: en.github_step_merging, merged: en.github_step_merged };
const events: Record<WorkEvent['kind'], English> = { started: en.github_event_started, continued: en.github_event_continued, merged: en.github_event_merged, stopped: en.github_event_stopped };

/** Everything GitHub says about one pull request, in a few words each. */
export function pullFacts(pull: PullRow): { text: string; tone?: 'positive' | 'negative' | 'warning' }[] {
  const { checks } = pull;
  return [
    ...(pull.draft ? [{ text: uiText(en.github_draft) }] : []),
    checks.state === 'passed' ? { text: uiText(en.github_checks_passed), tone: 'positive' as const }
      : checks.state === 'failed' ? { text: uiText(en.github_checks_failed_names, plain(checks.failed.slice(0, 3).join(', ')) + (checks.failed.length > 3 ? '…' : '')), tone: 'negative' as const }
      : checks.state === 'running' ? { text: uiText(en.github_checks_running_count, checks.running, checks.total) } : { text: uiText(en.github_checks_none_yet) },
    ...(pull.merge === 'conflict' ? [{ text: uiText(en.github_conflicts), tone: 'negative' as const }] : pull.merge === 'behind' ? [{ text: uiText(en.github_behind), tone: 'warning' as const }]
      : pull.merge === 'blocked' && pull.checks.state === 'passed' && pull.review !== 'needed' && pull.review !== 'changes' ? [{ text: uiText(en.github_blocked), tone: 'warning' as const }] : []),
    ...(pull.review === 'approved' ? [{ text: uiText(en.github_review_approved), tone: 'positive' as const }] : pull.review === 'changes' ? [{ text: uiText(en.github_review_changes_wanted), tone: 'negative' as const }]
      : pull.review === 'needed' ? [{ text: uiText(en.github_review_wanted), tone: 'warning' as const }] : []),
    ...(pull.fork ? [{ text: uiText(en.github_fork) }] : []),
  ];
}

/** What the owner can choose for this pull request now. The main process checks it again before it asks. */
export function mergeChoice(pull: PullRow): 'now' | 'later' | undefined {
  if (pull.draft || pull.merge === 'conflict' || pull.merge === 'behind' || pull.review === 'changes' || pull.review === 'needed' || pull.checks.state === 'failed') return;
  if (pull.checks.state === 'running') return 'later';
  return pull.merge === 'blocked' ? undefined : 'now';
}

export type Act = <T>(work: () => Promise<Reply<T>>) => Promise<T | undefined>;

function PullItem({ pull, method, folder, act, busy, working }: { pull: PullRow; method: MergeMethod; folder: string; act: Act; busy: boolean; working: boolean }) {
  const [cancelled, setCancelled] = useState(false);
  const choice = mergeChoice(pull);
  const merge = async (wait: boolean) => {
    setCancelled(false);
    const started = await act(() => window.orbit.githubMerge(folder, { number: pull.number, head: pull.head, method, wait }));
    setCancelled(started === false);
  };
  return <li className="fleet-task">
    <div className="fleet-task-title"><strong>#{pull.number} <bdi>{plain(pull.title)}</bdi></strong>
      <small><bdi>{uiText(en.github_by, plain(pull.author))}</bdi> · <code>{plain(pull.branch)}</code> → <code>{plain(pull.base)}</code></small></div>
    <ul className="github-facts">{pullFacts(pull).map(({ text, tone }) => <li key={text} className={tone}>{text}</li>)}</ul>
    {cancelled && <p className="fleet-note" role="status">{uiText(en.github_cancelled)}</p>}
    <div className="fleet-row-actions">
      <button type="button" className="secondary" onClick={() => void window.orbit.openLink(pull.url)}>{uiText(en.fleet_lead_pull_open, pull.number)}</button>
      {choice && <button type="button" className="secondary" disabled={busy || working} onClick={() => void merge(choice === 'later')}>{uiText(choice === 'later' ? en.github_merge_later : en.github_merge)}</button>}
    </div>
  </li>;
}

/** The work Orbit does in this project now, or how the last one ended. */
export function WorkCard({ work, act, busy }: { work: GithubWork; act: Act; busy: boolean }) {
  const problem = work.problem && githubText(work.problem);
  return <section className="github-work" aria-label={uiText(en.github_work)}>
    <ol className="github-steps">{work.items.map((item, index) => <li key={item.number} aria-current={work.state !== 'done' && index === work.at ? 'step' : undefined}>
      <span>#{item.number} <bdi>{plain(item.title)}</bdi></span>
      <span className={item.step === 'merged' ? 'positive' : undefined}>{uiText(work.state === 'stopped' && index === work.at ? en.stopped : steps[item.step])}</span>
    </li>)}</ol>
    {work.state === 'working' && <p className="fleet-note" role="status">{uiText(en.github_keep_open)}</p>}
    {work.state === 'done' && <p className="fleet-confirmation" role="status">{uiText(en.github_finished)}</p>}
    {work.state === 'stopped' && problem && <ErrorNote error={problem}/>}
    <div className="fleet-row-actions">
      {work.state === 'stopped' && work.again && <button type="button" className="primary" disabled={busy} onClick={() => void act(() => window.orbit.githubResume(work.id))}>{uiText(en.fleet_lead_continue)}</button>}
      <button type="button" className="secondary" disabled={busy} onClick={() => void act(() => window.orbit.githubCancel(work.id))}>{uiText(work.state === 'working' ? en.stop : en.github_hide)}</button>
    </div>
    <details className="fleet-options fleet-lead-log"><summary>{uiText(en.fleet_lead_log)}<span>{work.log.length}</span></summary>
      <ol aria-label={uiText(en.fleet_lead_log)}>{[...work.log].reverse().map((entry, index) => <li key={work.log.length - index}>
        <time dateTime={new Date(entry.at).toISOString()}>{new Date(entry.at).toLocaleTimeString(dateLocale())}</time>
        <span>{uiText(events[entry.kind])}{entry.number ? ' · #' + entry.number : ''}{entry.detail && <small><bdi>{plain(githubText(entry.detail))}</bdi></small>}</span>
      </li>)}</ol></details>
  </section>;
}

/** Pull requests of the projects the owner turned this on for. GitHub is asked only after a click, or while work is going on. */
export function PullRequests({ first }: { /** For tests: what the page starts with. */ first?: { status: GithubStatus; list?: PullList } }) {
  const [status, setStatus] = useState<GithubStatus | undefined>(first?.status);
  const [folder, setFolder] = useState(first?.status.projects[0]?.folder ?? '');
  const [list, setList] = useState<PullList | undefined>(first?.list);
  const [method, setMethod] = useState<MergeMethod>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const shown = useRef(true);
  const refresh = useCallback(async () => {
    const reply = await window.orbit.githubStatus();
    if (!shown.current) return;
    if (!reply.ok) { setError(reply.error); return; }
    setStatus(reply.value);
    setFolder(current => reply.value.projects.some(project => project.folder === current) ? current : reply.value.projects[0]?.folder ?? '');
  }, []);
  useEffect(() => {
    shown.current = true;
    void refresh();
    const timer = setInterval(() => void refresh(), 3000);
    return () => { shown.current = false; clearInterval(timer); };
  }, [refresh]);
  const act: Act = async task => {
    setBusy(true);
    setError('');
    const reply = await task();
    if (!shown.current) return;
    if (!reply.ok) setError(reply.error);
    await refresh();
    setBusy(false);
    return reply.ok ? reply.value : undefined;
  };
  const load = async () => { const value = await act(() => window.orbit.githubPulls(folder)); if (value) setList(value); };
  const add = async () => { const value = await act(() => window.orbit.githubEnable()); if (value) { setFolder(value); setList(undefined); } };
  const projects = status?.projects ?? [], pulls = list?.folder === folder ? list : undefined, work = status?.works.find(item => item.folder === folder);
  const chosen = pulls && (method && pulls.methods.includes(method) ? method : pulls.methods[0]);
  return <section className="setting-card github-pulls">
    <div className="section-label"><div><h2>{uiText(en.github_title)}</h2><Note>{uiText(en.github_help)}</Note></div></div>
    {error && <ErrorNote error={githubText(error)}/>}
    <div className="fleet-form">
      {projects.length > 0 && <label>{uiText(en.github_project)}<select value={folder} disabled={busy} onChange={event => { setFolder(event.target.value); setError(''); }}>
        {projects.map(project => <option key={project.folder} value={project.folder}>{project.repo}</option>)}
      </select></label>}
      {chosen && pulls.methods.length > 1 && <label>{uiText(en.github_method)}<select value={chosen} onChange={event => setMethod(event.target.value as MergeMethod)}>
        {pulls.methods.map(item => <option key={item} value={item}>{uiText(methods[item])}</option>)}
      </select></label>}
    </div>
    <div className="fleet-row-actions">
      {folder && <button type="button" className={pulls ? 'secondary' : 'primary'} disabled={busy} onClick={() => void load()}>{uiText(pulls ? en.refresh : en.github_show)}</button>}
      <button type="button" className={folder ? 'secondary' : 'primary'} disabled={busy || !status} onClick={() => void add()}>{uiText(en.github_add)}</button>
      {folder && <button type="button" className="secondary" disabled={busy} onClick={() => void act(() => window.orbit.githubDisable(folder))}>{uiText(en.turn_off)}</button>}
    </div>
    {work && <WorkCard work={work} act={act} busy={busy}/>}
    {pulls && chosen && pulls.pulls.length > 0 && <ul className="github-list" aria-label={uiText(en.github_title)}>
      {pulls.pulls.map(pull => <PullItem key={pull.number} pull={pull} method={chosen} folder={folder} act={act} busy={busy} working={work?.state === 'working'}/>)}
    </ul>}
    {pulls && pulls.pulls.length === 0 && <p className="fleet-note" role="status">{uiText(en.github_none, pulls.repo)}</p>}
    {pulls?.more && <p className="fleet-note">{uiText(en.github_more)}</p>}
  </section>;
}
