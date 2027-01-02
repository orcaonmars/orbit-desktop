import { useCallback, useEffect, useRef, useState } from 'react';
import { fleetLimits, type FleetKey } from '../fleet-types';
import type { GithubIssue, GithubStatus, GithubWork, MergeMethod, PullList, PullRow, PushReview, WorkEvent, WorkModel, WorkStep } from '../github-work';
import { githubLimits, readIssue } from '../github-work';
import { isLocalProvider, keyedConnections, presets, type ProviderKind, type Reply } from '../shared';
import { ChangePreview } from './diff';
import { ErrorNote } from './error-note';
import { CheckTouched, Hidden } from './fleet-lead';
import * as en from './locales/en';
import { dateLocale, message as uiText, type English } from './locale';
import { Note } from './text';

const issues: Record<GithubIssue, English> = {
  off: en.github_issue_off, moved: en.github_issue_moved, busy: en.github_issue_busy, gone: en.github_issue_gone, root: en.github_issue_root, full: en.github_issue_full,
  unreadable: en.github_issue_unreadable, pick: en.github_issue_pick, method: en.github_issue_method, closed: en.github_issue_closed, changed: en.github_issue_changed,
  retargeted: en.github_issue_retargeted, draft: en.github_issue_draft, conflict: en.github_issue_conflict, behind: en.github_issue_behind, review_needed: en.github_issue_review_needed,
  review_changes: en.github_issue_review_changes, blocked: en.github_issue_blocked, unsettled: en.github_issue_unsettled, checks_failed: en.github_issue_checks_failed,
  checks_running: en.github_issue_checks_running, checks_none: en.github_issue_checks_none, checks_slow: en.github_issue_checks_slow, refused: en.github_issue_refused,
  no_failure: en.github_issue_no_failure, fork: en.github_issue_fork, attempts: en.github_issue_attempts, model: en.github_issue_model, no_log: en.github_issue_no_log,
  fix_stopped: en.github_issue_fix_stopped, fix_gone: en.github_issue_fix_gone, fix_empty: en.github_issue_fix_empty, fix_large: en.github_issue_fix_large, fix_link: en.github_issue_fix_link,
  fix_limit: en.github_issue_fix_limit, review_gone: en.github_issue_review_gone, note: en.github_issue_note, push_refused: en.github_issue_push_refused, push_unknown: en.github_issue_push_unknown,
  list_size: en.github_issue_list_size, list_base: en.github_issue_list_base, conflict_model: en.github_issue_conflict_model, git_old: en.github_issue_git_old, merge_driver: en.github_issue_merge_driver,
  merge_failed: en.github_issue_merge_failed, markers: en.github_issue_markers, main_failed: en.github_issue_main_failed, main_none: en.github_issue_main_none, main_slow: en.github_issue_main_slow, main_moving: en.github_issue_main_moving,
  restarted: en.github_issue_restarted, offline: en.github_issue_offline, gh_missing: en.github_issue_gh_missing, gh_signed_out: en.github_issue_gh_signed_out, gh_unreadable: en.github_issue_gh_unreadable,
};
/** Pagoda's own sentences in the owner's language. What GitHub or Git said stays as it is. */
export function githubText(text: string): string {
  const found = readIssue(text);
  return found ? uiText(issues[found.issue], ...found.args) : text;
}

// Titles, names and branches are other people's text: shown as plain text, never as Markdown or a link.
const plain = (text: string) => text.replace(/[\p{Bidi_Control}\p{Cc}]/gu, ' ');
const methods: Record<MergeMethod, English> = { squash: en.github_method_squash, merge: en.github_method_merge, rebase: en.github_method_rebase };
const steps: Record<WorkStep, English> = { waiting: en.github_step_waiting, checks: en.github_step_checks, fixing: en.github_step_fixing, review: en.github_step_review, pushing: en.github_step_pushing, passed: en.github_step_passed, asking: en.github_step_asking, confirming: en.github_step_confirming, merging: en.github_step_merging, merged: en.github_step_merged };
const events: Record<WorkEvent['kind'], English> = { started: en.github_event_started, continued: en.github_event_continued, merged: en.github_event_merged, stopped: en.github_event_stopped,
  'fix-started': en.github_event_fix_started, 'fix-ready': en.github_event_fix_ready, 'fix-allowed': en.github_event_fix_allowed, 'fix-returned': en.github_event_fix_returned, pushed: en.github_event_pushed, passed: en.github_step_passed,
  updated: en.github_event_updated, conflicts: en.github_event_conflicts, 'merge-allowed': en.github_event_merge_allowed, confirmed: en.github_event_confirmed, 'phone-allowed': en.github_event_phone };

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

/** Who fixes things, as the owner typed it. One choice for the whole page. */
interface ModelChoice { provider?: ProviderKind | 'any'; model: string; cap: string; attempts: number }
const noChoice: ModelChoice = { model: '', cap: '', attempts: githubLimits.defaultAttempts };
const providersOf = (keys: FleetKey[]): (ProviderKind | 'any')[] => [...keyedConnections.filter(kind => keys.some(key => key.provider === kind && key.state !== 'disabled')), 'lmstudio', 'ollama'];
function modelOf(choice: ModelChoice, keys: FleetKey[]): { use?: WorkModel; provider: ProviderKind | 'any'; capWrong: boolean } {
  const kinds = providersOf(keys), provider = choice.provider && kinds.includes(choice.provider) ? choice.provider : kinds[0]!, paid = provider === 'any' || !isLocalProvider(provider);
  const cap = paid && choice.cap.trim() ? Number(choice.cap) : undefined, capWrong = cap !== undefined && !(cap >= fleetLimits.minSpendCapUsd && cap <= fleetLimits.maxSpendCapUsd);
  return { provider, capWrong, ...(choice.model.trim() && !capWrong ? { use: { provider, model: choice.model.trim(), ...(cap !== undefined ? { spendCapUsd: cap } : {}) } } : {}) };
}
function ModelFields({ choice, change, keys }: { choice: ModelChoice; change(choice: ModelChoice): void; keys: FleetKey[] }) {
  const { provider, capWrong } = modelOf(choice, keys);
  return <div className="fleet-form">
    <label>{uiText(en.provider)}<select value={provider} onChange={event => change({ ...choice, provider: event.target.value as ProviderKind })}>
      {providersOf(keys).map(kind => <option key={kind} value={kind}>{presets[kind as ProviderKind].label}</option>)}
    </select></label>
    <label>{uiText(en.model)}<input maxLength={256} value={choice.model} spellCheck={false} placeholder={uiText(en.model_name_as_your_provider_lists_it)} onChange={event => change({ ...choice, model: event.target.value })}/></label>
    {!isLocalProvider(provider as ProviderKind) && <label>{uiText(en.github_fix_cap)}<input type="number" min={fleetLimits.minSpendCapUsd} max={fleetLimits.maxSpendCapUsd} step="0.01" value={choice.cap}
      aria-invalid={capWrong} onChange={event => change({ ...choice, cap: event.target.value })}/></label>}
    <label>{uiText(en.github_fix_attempts)}<select value={choice.attempts} onChange={event => change({ ...choice, attempts: Number(event.target.value) })}>
      {Array.from({ length: githubLimits.attempts }, (_, index) => <option key={index} value={index + 1}>{index + 1}</option>)}
    </select></label>
    {capWrong && <p className="error fleet-wide" role="alert">{uiText(en.fleet_spend_cap_problem, fleetLimits.minSpendCapUsd, fleetLimits.maxSpendCapUsd)}</p>}
  </div>;
}

interface Helper { choice: ModelChoice; change(choice: ModelChoice): void; keys: FleetKey[] }
function PullItem({ pull, method, folder, act, busy, working, helper }: { pull: PullRow; method: MergeMethod; folder: string; act: Act; busy: boolean; working: boolean; helper: Helper }) {
  const [cancelled, setCancelled] = useState(false);
  const choice = mergeChoice(pull), { use } = modelOf(helper.choice, helper.keys);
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
    {pull.checks.state === 'failed' && !pull.fork && <details className="fleet-options"><summary>{uiText(en.github_fix)}</summary>
      <Note className="fleet-note">{uiText(en.github_fix_help)}</Note>
      <ModelFields {...helper}/>
      <div className="fleet-row-actions"><button type="button" className="secondary" disabled={busy || working || !use}
        onClick={() => void act(() => window.orbit.githubFix(folder, { number: pull.number, head: pull.head, use: use!, attempts: helper.choice.attempts }))}>{uiText(en.github_fix_start)}</button></div>
    </details>}
    <div className="fleet-row-actions">
      <button type="button" className="secondary" onClick={() => void window.orbit.openLink(pull.url)}>{uiText(en.fleet_lead_pull_open, pull.number)}</button>
      {choice && <button type="button" className="secondary" disabled={busy || working} onClick={() => void merge(choice === 'later')}>{uiText(choice === 'later' ? en.github_merge_later : en.github_merge)}</button>}
    </div>
  </li>;
}

/** A finished fix. The owner reads it here, and a prompt on the PC decides about the push. */
export function FixReview({ work, act, busy, first }: { work: GithubWork; act: Act; busy: boolean; /** For tests. */ first?: PushReview }) {
  const [review, setReview] = useState<PushReview | undefined>(first);
  const [cancelled, setCancelled] = useState(false);
  const [note, setNote] = useState('');
  const open = () => act(async () => {
    setCancelled(false);
    const reply = await window.orbit.githubReview(work.id);
    if (reply.ok) setReview(reply.value);
    return reply;
  });
  if (!review) return <div className="fleet-row-actions"><button type="button" className="primary" disabled={busy} onClick={() => void open()}>{uiText(en.review_changes)}</button></div>;
  return <div className="github-review">
    <p>{uiText(en.github_review_into, review.files.length)} · <code>{plain(review.branch)}</code> · <code>{review.from.slice(0, 12)}</code> → <code>{review.commit.slice(0, 12)}</code></p>
    {review.conflicts && <div className="fleet-note"><p>{uiText(en.github_review_conflicts, plain(review.base ?? ''))}</p><ul>{review.conflicts.map(path => <li key={path}><code>{plain(path)}</code></li>)}</ul></div>}
    <ChangePreview changes={review.files.flatMap(file => file.change ?? [])}/>
    <Hidden files={review.files}/>
    <CheckTouched files={review.touched}/>
    {review.secrets.length > 0 && <div className="fleet-warning"><p>{uiText(en.github_push_secrets)}</p><ul>{review.secrets.map(path => <li key={path}><code>{plain(path)}</code></li>)}</ul></div>}
    {cancelled && <p className="fleet-note" role="status">{uiText(en.github_not_pushed)}</p>}
    <div className="fleet-row-actions"><button type="button" className="primary" disabled={busy} onClick={() => void act(async () => {
      const reply = await window.orbit.githubAllow(work.id, review.commit);
      setCancelled(reply.ok && !reply.value);
      return reply;
    })}>{uiText(en.fleet_lead_pull_push)}</button></div>
    <details className="fleet-options"><summary>{uiText(en.fleet_lead_send_back_title)}</summary>
      <Note className="fleet-note">{uiText(en.github_back_help)}</Note>
      <div className="fleet-form"><label className="fleet-wide">{uiText(en.fleet_lead_send_back_note)}<textarea rows={3} maxLength={githubLimits.note} value={note} onChange={event => setNote(event.target.value)}/></label></div>
      <div className="fleet-row-actions"><button type="button" className="secondary" disabled={busy || !note.trim()} onClick={() => void act(() => window.orbit.githubSendBack(work.id, review.commit, note))}>{uiText(en.fleet_lead_send_back)}</button></div>
    </details>
  </div>;
}

/** A list whose owner wants to be asked before each merge. */
function MergeAsk({ work, act, busy }: { work: GithubWork; act: Act; busy: boolean }) {
  const [cancelled, setCancelled] = useState(false);
  return <>
    {cancelled && <p className="fleet-note" role="status">{uiText(en.github_cancelled)}</p>}
    <div className="fleet-row-actions"><button type="button" className="primary" disabled={busy} onClick={() => void act(async () => {
      const reply = await window.orbit.githubAllow(work.id, work.items[work.at]!.head);
      setCancelled(reply.ok && !reply.value);
      return reply;
    })}>{uiText(en.github_merge)}</button></div>
  </>;
}

/** Several pull requests, merged one after the other in the order the owner chose. */
export function MergeList({ list, method, folder, act, busy, working, helper, start = [] }: { list: PullList; method: MergeMethod; folder: string; act: Act; busy: boolean; working: boolean; helper: Helper; /** For tests. */ start?: number[] }) {
  const [order, setOrder] = useState<number[]>(start);
  const [each, setEach] = useState(false);
  const [help, setHelp] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const { use } = modelOf(helper.choice, helper.keys);
  const pulls = list.pulls.filter(pull => !pull.draft), chosen = order.flatMap(number => pulls.find(pull => pull.number === number) ?? []);
  const label = (pull: PullRow) => <span>#{pull.number} <bdi>{plain(pull.title)}</bdi></span>;
  const up = (index: number) => setOrder(chosen.map(pull => pull.number).flatMap((number, place, all) => place === index - 1 ? [all[index]!, number] : place === index ? [] : [number]));
  return <details className="fleet-options github-order" open={start.length > 0 || undefined}><summary>{uiText(en.github_list)}<span>{chosen.length || ''}</span></summary>
    <Note className="fleet-note">{uiText(en.github_list_help)}</Note>
    {chosen.length > 0 && <ol className="github-steps" aria-label={uiText(en.github_list_chosen)}>{chosen.map((pull, index) => <li key={pull.number}>{label(pull)}<span className="fleet-row-actions">
      {index > 0 && <button type="button" className="secondary" aria-label={uiText(en.github_list_up, pull.number)} onClick={() => up(index)}>{uiText(en.settings_agent_move_up)}</button>}
      <button type="button" className="secondary" aria-label={uiText(en.github_list_remove, pull.number)} onClick={() => setOrder(order.filter(number => number !== pull.number))}>{uiText(en.remove)}</button>
    </span></li>)}</ol>}
    {pulls.length > chosen.length && <><p className="fleet-note">{uiText(en.github_list_pick)}</p>
      <ul className="github-steps">{pulls.filter(pull => !order.includes(pull.number)).map(pull => <li key={pull.number}>{label(pull)}<span>
        <button type="button" className="secondary" disabled={chosen.length >= githubLimits.list} aria-label={uiText(en.github_list_add, pull.number)} onClick={() => setOrder([...chosen.map(item => item.number), pull.number])}>{uiText(en.github_add_one)}</button></span></li>)}</ul></>}
    <label className="checkbox"><input type="checkbox" checked={each} onChange={event => setEach(event.target.checked)}/>{uiText(en.github_list_each)}</label>
    <label className="checkbox"><input type="checkbox" checked={help} onChange={event => setHelp(event.target.checked)}/>{uiText(en.github_list_model)}</label>
    <Note className="fleet-note">{uiText(en.github_list_model_help)}</Note>
    {help && <ModelFields {...helper}/>}
    {cancelled && <p className="fleet-note" role="status">{uiText(en.github_cancelled)}</p>}
    <div className="fleet-row-actions"><button type="button" className="primary" disabled={busy || working || !chosen.length || (help && !use)} onClick={() => void act(async () => {
      const reply = await window.orbit.githubMergeList(folder, { pulls: chosen.map(({ number, head }) => ({ number, head })), method, each, ...(help ? { use: use!, attempts: helper.choice.attempts } : {}) });
      setCancelled(reply.ok && !reply.value);
      if (reply.ok && reply.value) setOrder([]);
      return reply;
    })}>{uiText(en.github_list_start)}</button></div>
  </details>;
}

/** The work Pagoda does in this project now, or how the last one ended. */
export function WorkCard({ work, act, busy }: { work: GithubWork; act: Act; busy: boolean }) {
  const problem = work.problem && githubText(work.problem), item = work.items[work.at]!;
  return <section className="github-work" aria-label={uiText(en.github_work)}>
    <ol className="github-steps">{work.items.map((item, index) => <li key={item.number} aria-current={work.state !== 'done' && index === work.at ? 'step' : undefined}>
      <span>#{item.number} <bdi>{plain(item.title)}</bdi></span>
      <span className={item.step === 'merged' || item.step === 'passed' ? 'positive' : undefined}>{uiText(work.state === 'stopped' && index === work.at ? en.stopped : steps[item.step])}</span>
    </li>)}</ol>
    {work.state === 'working' && <p className="fleet-note" role="status">{uiText(en.github_keep_open)}</p>}
    {work.state !== 'done' && item.attempt && work.attempts && <p className="fleet-note">{uiText(en.github_attempt, item.attempt, work.attempts)}</p>}
    {work.state === 'working' && item.step === 'fixing' && <p className="fleet-note">{uiText(en.github_fix_tasks)}</p>}
    {work.state === 'review' && item.commit && <FixReview key={item.commit} work={work} act={act} busy={busy}/>}
    {work.state === 'review' && item.step === 'asking' && <MergeAsk key={item.head} work={work} act={act} busy={busy}/>}
    {work.state === 'done' && <p className="fleet-confirmation" role="status">{uiText(en.github_finished)}</p>}
    {work.state === 'stopped' && problem && <ErrorNote error={problem}/>}
    <div className="fleet-row-actions">
      {work.state === 'stopped' && work.again && <button type="button" className="primary" disabled={busy} onClick={() => void act(() => window.orbit.githubResume(work.id))}>{uiText(en.fleet_lead_continue)}</button>}
      <button type="button" className="secondary" disabled={busy} onClick={() => void act(() => window.orbit.githubCancel(work.id))}>{uiText(work.state === 'working' || work.state === 'review' ? en.stop : en.github_hide)}</button>
    </div>
    <details className="fleet-options fleet-lead-log"><summary>{uiText(en.fleet_lead_log)}<span>{work.log.length}</span></summary>
      <ol aria-label={uiText(en.fleet_lead_log)}>{[...work.log].reverse().map((entry, index) => <li key={work.log.length - index}>
        <time dateTime={new Date(entry.at).toISOString()}>{new Date(entry.at).toLocaleTimeString(dateLocale())}</time>
        <span>{uiText(events[entry.kind])}{entry.number ? ' · #' + entry.number : ''}{entry.detail && <small><bdi>{plain(githubText(entry.detail))}</bdi></small>}</span>
      </li>)}</ol></details>
  </section>;
}

/** Pull requests of the projects the owner turned this on for. GitHub is asked only after a click, or while work is going on. */
export function PullRequests({ keys = [], first }: { keys?: FleetKey[]; /** For tests: what the page starts with. */ first?: { status: GithubStatus; list?: PullList } }) {
  const [status, setStatus] = useState<GithubStatus | undefined>(first?.status);
  const [folder, setFolder] = useState(first?.status.projects[0]?.folder ?? '');
  const [list, setList] = useState<PullList | undefined>(first?.list);
  const [method, setMethod] = useState<MergeMethod>();
  const [choice, setChoice] = useState(noChoice);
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
  const active = work?.state === 'working' || work?.state === 'review', helper: Helper = { choice, change: setChoice, keys };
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
    {pulls && chosen && pulls.pulls.length > 1 && <MergeList key={folder} list={pulls} method={chosen} folder={folder} act={act} busy={busy} working={active} helper={helper}/>}
    {pulls && chosen && pulls.pulls.length > 0 && <ul className="github-list" aria-label={uiText(en.github_title)}>
      {pulls.pulls.map(pull => <PullItem key={pull.number} pull={pull} method={chosen} folder={folder} act={act} busy={busy} working={active} helper={helper}/>)}
    </ul>}
    {pulls && pulls.pulls.length === 0 && <p className="fleet-note" role="status">{uiText(en.github_none, pulls.repo)}</p>}
    {pulls?.more && <p className="fleet-note">{uiText(en.github_more)}</p>}
  </section>;
}
