import * as en from './locales/en';
import { dateLocale, message as uiText } from './locale';
import { useEffect, useId, useState } from 'react';
import { planLimits } from '../fleet-plan';
import { leadActive, type LeadApplyReview, type LeadDecision, type LeadDecisionKind, type LeadPhase, type LeadRunView, type LeadStatus,
  type LeadTaskState } from '../fleet-lead';
import { fleetLimits, type FleetKey } from '../fleet-types';
import { isLocalProvider, keyedConnections, presets, type ProviderKind, type Reply } from '../shared';
import { ChangePreview } from './diff';
import { keepDialogFocus } from './keyboard';
import { Icon } from './visuals';

const phases = {
  planning: en.fleet_lead_planning, 'plan-review': en.fleet_lead_plan_review, running: en.fleet_lead_running, interrupted: en.fleet_lead_interrupted,
  ready: en.fleet_lead_ready, failed: en.fleet_lead_failed, stopped: en.fleet_lead_stopped, applied: en.fleet_lead_applied,
} as const satisfies Record<LeadPhase, string>;

const taskStates = {
  waiting: en.fleet_lead_task_waiting, running: en.fleet_lead_task_running, reviewing: en.fleet_lead_task_reviewing, done: en.fleet_lead_task_done,
  unchanged: en.fleet_lead_task_unchanged, failed: en.fleet_lead_task_failed, skipped: en.fleet_lead_task_skipped,
} as const satisfies Record<LeadTaskState, string>;

const actors = {
  owner: en.fleet_lead_by_owner, phone: en.fleet_lead_by_phone, lead: en.fleet_lead_by_lead, orbit: en.fleet_lead_by_orbit,
} as const satisfies Record<LeadDecision['by'], string>;

const decisions = {
  'goal-set': en.fleet_lead_log_goal_set, 'plan-drafted': en.fleet_lead_log_plan_drafted, 'plan-changes': en.fleet_lead_log_plan_changes,
  'plan-approved': en.fleet_lead_log_plan_approved, 'plan-declined': en.fleet_lead_log_plan_declined, 'worker-started': en.fleet_lead_log_worker_started,
  'worker-failed': en.fleet_lead_log_worker_failed, 'worker-retry': en.fleet_lead_log_worker_retry, 'result-accepted': en.fleet_lead_log_result_accepted,
  'result-rejected': en.fleet_lead_log_result_rejected, 'result-unreviewed': en.fleet_lead_log_result_unreviewed, conflict: en.fleet_lead_log_conflict,
  'edit-approved': en.fleet_lead_log_edit_approved, 'question-answered': en.fleet_lead_log_question_answered, 'task-skipped': en.fleet_lead_log_task_skipped,
  interrupted: en.fleet_lead_log_interrupted, continued: en.fleet_lead_log_continued, stopped: en.fleet_lead_log_stopped,
  'budget-stop': en.fleet_lead_log_budget_stop, 'candidate-ready': en.fleet_lead_log_candidate_ready, 'run-failed': en.fleet_lead_log_run_failed,
  applied: en.fleet_lead_log_applied, 'autonomy-off': en.fleet_lead_log_autonomy_off,
} as const satisfies Record<LeadDecisionKind, string>;

const usd = (micros: number) => (micros / 1_000_000).toFixed(2);
// Text from a model is never rendered as Markdown, a link or a control.
const plain = (text: string) => text.replace(/[\p{Bidi_Control}\p{Cc}]/gu, ' ');

/** Shown wherever Fleet is, so nobody mistakes an unattended run for a reviewed one. */
export function AutonomyBadge({ status }: { status?: LeadStatus }) {
  if (!status?.full && !status?.run?.full) return null;
  return <strong className="fleet-autonomy-badge" role="status">{uiText(en.fleet_autonomy_badge)}</strong>;
}

function DecisionLog({ log }: { log: LeadDecision[] }) {
  return <details className="fleet-options fleet-lead-log" open>
    <summary>{uiText(en.fleet_lead_log)}<span>{log.length}</span></summary>
    <ol aria-label={uiText(en.fleet_lead_log)}>
      {[...log].reverse().map(entry => <li key={entry.seq}>
        <time dateTime={new Date(entry.at).toISOString()}>{new Date(entry.at).toLocaleTimeString(dateLocale())}</time>
        <span><strong>{uiText(actors[entry.by])}</strong> {uiText(decisions[entry.kind])}{entry.task ? ' · ' + uiText(en.task_724742, entry.task) : ''}
          {entry.detail && <small><bdi>{plain(entry.detail)}</bdi></small>}</span>
      </li>)}
    </ol>
  </details>;
}

function Tasks({ run }: { run: LeadRunView }) {
  const planned = run.phase === 'plan-review';
  return <ol className="fleet-lead-tasks" aria-label={uiText(en.tasks)}>
    {run.tasks.map(task => <li className="fleet-task" key={task.number}>
      <div className="fleet-task-title">
        <strong>{task.number}. <bdi>{plain(task.name)}</bdi></strong>
        <span><code>{task.scope}</code>{task.after.length > 0 && ' · ' + uiText(en.fleet_lead_after, task.after.join(', '))}</span>
        {!planned && <span>{uiText(taskStates[task.state])}{task.attempt > 1 ? ' · ' + uiText(en.fleet_lead_attempt, task.attempt) : ''}</span>}
        {task.note && <span className="fleet-note"><bdi>{plain(task.note)}</bdi></span>}
      </div>
    </li>)}
  </ol>;
}

type Act = (work: () => Promise<Reply<unknown>>) => Promise<boolean>;

function PlanDecision({ run, act, busy }: { run: LeadRunView; act: Act; busy: boolean }) {
  const [note, setNote] = useState('');
  const revision = run.revision;
  if (!revision) return null;
  return <>
    <p className="fleet-note">{uiText(isLocalProvider(run.provider) ? en.fleet_lead_shared_local : en.fleet_lead_shared, presets[run.provider].label)}</p>
    <p className="fleet-note">{uiText(en.fleet_lead_edits)}</p>
    <div className="fleet-form"><label className="fleet-wide">{uiText(en.fleet_lead_changes_label)}
      <textarea rows={2} maxLength={500} value={note} onChange={event => setNote(event.target.value)}/></label></div>
    <div className="fleet-row-actions">
      <button className="secondary" disabled={busy} onClick={() => void act(() => window.orbit.fleetLeadAct('decline', revision))}>{uiText(en.fleet_lead_decline)}</button>
      <button className="secondary" disabled={busy || !note.trim()} onClick={() => void act(() => window.orbit.fleetLeadAct('decline', revision, note))}>{uiText(en.fleet_lead_change_plan)}</button>
      <button className="primary" disabled={busy} onClick={() => void act(() => window.orbit.fleetLeadAct('approve', revision))}>{uiText(en.fleet_lead_approve)}</button>
    </div>
  </>;
}

/** The last review before the owner's branch changes. Opening it changes nothing. */
function Apply({ run, act, busy }: { run: LeadRunView; act: Act; busy: boolean }) {
  const [review, setReview] = useState<LeadApplyReview>();
  const [cancelled, setCancelled] = useState(false);
  useEffect(() => {
    if (!review) return;
    const timer = setTimeout(() => setReview(undefined), Math.max(0, review.expires - Date.now()));
    return () => clearTimeout(timer);
  }, [review]);
  async function open() {
    setCancelled(false);
    setReview(undefined);
    await act(async () => {
      const reply = await window.orbit.fleetLeadReview();
      if (reply.ok && reply.value !== 'applied') setReview(reply.value);
      return reply;
    });
  }
  async function apply(id: string) {
    await act(async () => {
      const reply = await window.orbit.fleetLeadApply(id);
      // A review works once, whatever the answer was.
      setReview(undefined);
      setCancelled(reply.ok && !reply.value);
      return reply;
    });
  }
  const hidden = review?.files.filter(file => !file.change) ?? [];
  return <section className="fleet-lead-apply" aria-label={uiText(en.fleet_lead_review_title)}>
    <p>{uiText(en.fleet_lead_branch)} <code>{run.branch}</code></p>
    <p className="fleet-note">{uiText(en.fleet_lead_untouched)}</p>
    {cancelled && <p className="fleet-note" role="status">{uiText(en.fleet_lead_not_applied)}</p>}
    {!review ? <div className="fleet-row-actions">
      <button className="primary" disabled={busy} onClick={() => void open()}>{uiText(en.fleet_lead_review)}</button>
    </div> : <>
      <p>{uiText(en.fleet_lead_review_into, review.files.length, review.branch)} <code>{review.from.slice(0, 12)}</code> → <code>{review.to.slice(0, 12)}</code></p>
      {review.moved && <p className="fleet-note">{uiText(en.fleet_lead_moved)}</p>}
      <ChangePreview changes={review.files.flatMap(file => file.change ?? [])}/>
      {hidden.length > 0 && <div className="fleet-warning"><p>{uiText(en.fleet_lead_no_preview)}</p><ul>{hidden.map(file => <li key={file.path}><code>{file.path}</code></li>)}</ul></div>}
      <div className="fleet-row-actions">
        <button className="secondary" disabled={busy} onClick={() => setReview(undefined)}>{uiText(en.cancel)}</button>
        <button className="primary" disabled={busy} onClick={() => void apply(review.id)}>{uiText(en.fleet_lead_apply)}</button>
      </div>
    </>}
  </section>;
}

function StartForm({ keys, act, busy, full }: { keys: FleetKey[]; act: Act; busy: boolean; full: boolean }) {
  const [goal, setGoal] = useState('');
  const [folder, setFolder] = useState('');
  const [chosen, setChosen] = useState<ProviderKind>();
  const [model, setModel] = useState('');
  const [cap, setCap] = useState('');
  const hosted = keyedConnections.filter(kind => kind !== 'custom' && keys.some(key => key.provider === kind && key.state !== 'disabled'));
  const provider = chosen ?? hosted[0] ?? 'lmstudio';
  const local = isLocalProvider(provider);
  // A model on this PC costs nothing, so its cap only has to be valid.
  const capUsd = local ? 1 : Number(cap);
  const capWrong = !local && Boolean(cap.trim()) && !(capUsd >= fleetLimits.minSpendCapUsd && capUsd <= fleetLimits.maxSpendCapUsd);
  const ready = goal.trim() && folder && model.trim() && (local || cap.trim()) && !capWrong;
  return <>
    <div className="fleet-form">
      <label className="fleet-wide">{uiText(en.goal)}<input maxLength={planLimits.goal} value={goal} placeholder={uiText(en.export_selected_receipts_as_a_csv)} onChange={event => setGoal(event.target.value)}/></label>
      <div className="fleet-folder-row fleet-wide">
        <button className="secondary" disabled={busy} onClick={() => void act(async () => {
          const reply = await window.orbit.fleetPickWorkspace('lead');
          if (reply.ok && reply.value) setFolder(reply.value);
          return reply;
        })}>{uiText(folder ? en.change_folder : en.choose_folder)}</button>
        <span className="fleet-folder-path">{folder || uiText(en.local_git_project)}</span>
      </div>
      <label>{uiText(en.provider)}<select value={provider} onChange={event => setChosen(event.target.value as ProviderKind)}>
        {[...hosted, 'lmstudio' as const, 'ollama' as const].map(kind => <option key={kind} value={kind}>{presets[kind].label}</option>)}
      </select></label>
      <label>{uiText(en.model)}<input maxLength={256} value={model} spellCheck={false} placeholder={uiText(en.model_name_as_your_provider_lists_it)} onChange={event => setModel(event.target.value)}/></label>
      {!local && <label>{uiText(en.fleet_lead_cap)}<input type="number" min={fleetLimits.minSpendCapUsd} max={fleetLimits.maxSpendCapUsd} step="0.01" value={cap}
        aria-invalid={capWrong} onChange={event => setCap(event.target.value)}/></label>}
    </div>
    {capWrong && <p className="error" role="alert">{uiText(en.fleet_spend_cap_problem, fleetLimits.minSpendCapUsd, fleetLimits.maxSpendCapUsd)}</p>}
    <p className="fleet-note">{uiText(local ? en.fleet_lead_start_local : en.fleet_lead_start_help, presets[provider].label)}</p>
    {full && <p className="fleet-warning">{uiText(en.fleet_lead_start_full)}</p>}
    <div className="fleet-row-actions">
      <button className="primary" disabled={busy || !ready} onClick={() => void act(() => window.orbit.fleetLeadStart({ goal, folder, provider, model, capUsd }))}>{uiText(en.fleet_lead_start)}</button>
    </div>
  </>;
}

/** One goal from plan to candidate branch, with every decision on view. */
export function LeadPanel({ status, keys, stale, refresh }: { status?: LeadStatus; keys: FleetKey[]; stale: boolean; refresh: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const title = useId();
  const run = status?.run;
  const act: Act = async work => {
    setBusy(true);
    setProblem('');
    try {
      const reply = await work();
      if (!reply.ok) setProblem(reply.error);
      await refresh();
      return reply.ok;
    } catch {
      setProblem(uiText(en.l10n_orbit_could_not_confirm_the_change_check_fleet_b));
      return false;
    } finally { setBusy(false); }
  };
  const blocked = busy || stale;
  return <section className="setting-card fleet-plan fleet-lead" aria-labelledby={title}>
    <div className="section-label"><span className="section-icon"><Icon name="fleet"/></span><div>
      <h2 id={title}>{uiText(en.fleet_lead_title)}</h2><p>{uiText(en.fleet_lead_help)}</p>
    </div></div>
    {problem && <p className="error" role="alert">{problem}</p>}
    {!run ? <StartForm keys={keys} act={act} busy={blocked} full={Boolean(status?.full)}/> : <>
      <div className="fleet-plan-summary">
        <strong><bdi>{run.goal}</bdi></strong>
        <span className="fleet-folder-path">{run.folder}</span>
        <p role="status">{uiText(phases[run.phase])}</p>
        {run.problem && <p className="error">{run.problem}</p>}
        <p className="fleet-note">{presets[run.provider].label} · {run.model}{isLocalProvider(run.provider) ? ' · ' + uiText(en.fleet_lead_free)
          : uiText(en.fleet_spent_of_cap, usd(run.spentMicros), usd(run.capMicros))} · {uiText(en.fleet_lead_limits, run.parallel, run.turns, run.minutes)}</p>
        <p className="fleet-note">{uiText(en.fleet_lead_from)} <code>{run.commit.slice(0, 12)}</code></p>
      </div>
      {run.tasks.length > 0 && <Tasks run={run}/>}
      {run.phase === 'plan-review' && <PlanDecision key={run.revision} run={run} act={act} busy={blocked}/>}
      {run.phase === 'ready' && <Apply key={run.id} run={run} act={act} busy={blocked}/>}
      {run.phase === 'stopped' && run.branch && <p>{uiText(en.fleet_lead_partial)} <code>{run.branch}</code></p>}
      <div className="fleet-row-actions">
        {run.phase === 'interrupted' && <button className="primary" disabled={blocked} onClick={() => void act(() => window.orbit.fleetLeadAct('continue'))}>{uiText(en.fleet_lead_continue)}</button>}
        {/* Stop stays available while another request is pending or the last refresh failed. */}
        {leadActive(run.phase) && run.phase !== 'plan-review' && <button className="secondary" onClick={() => void act(() => window.orbit.fleetLeadAct('stop'))}>{uiText(en.stop_plan)}</button>}
        {!leadActive(run.phase) && <button className="secondary" disabled={blocked} onClick={() => void act(() => window.orbit.fleetLeadAct('dismiss'))}>{uiText(en.fleet_lead_new)}</button>}
      </div>
      <DecisionLog log={run.log}/>
    </>}
  </section>;
}

/** Off unless the owner turns it on here, on the PC, after reading the warning. */
export function FullAutonomySetting() {
  const [on, setOn] = useState<boolean>();
  const [warning, setWarning] = useState(false);
  const [read, setRead] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const heading = useId(), text = useId();
  useEffect(() => {
    let current = true;
    window.orbit.fleetSnapshot().then(reply => { if (current && reply.ok) setOn(Boolean(reply.value.lead?.full)); }).catch(() => undefined);
    return () => { current = false; };
  }, []);
  async function set(value: boolean) {
    setBusy(true);
    setProblem('');
    try {
      const reply = value ? await window.orbit.fleetLeadFull(true, true) : await window.orbit.fleetLeadFull(false);
      if (reply.ok) setOn(value); else setProblem(reply.error);
    } catch { setProblem(uiText(en.fleet_autonomy_unavailable)); }
    finally { setBusy(false); setWarning(false); }
  }
  return <section className="setting-card" role="group" aria-labelledby="settings-autonomy">
    <div className="section-label"><span className="section-icon"><Icon name="fleet"/></span><div><h2 id="settings-autonomy">{uiText(en.fleet_autonomy_title)}</h2>
      <p>{uiText(en.fleet_autonomy_help)}</p></div></div>
    <label className="checkbox"><input type="checkbox" checked={Boolean(on)} disabled={busy || on === undefined} onChange={event => {
      if (event.target.checked) { setRead(false); setWarning(true); } else void set(false);
    }}/>{uiText(en.fleet_autonomy_toggle)}</label>
    {on && <strong className="fleet-autonomy-badge">{uiText(en.fleet_autonomy_badge)}</strong>}
    {problem && <p className="error" role="alert">{problem}</p>}
    {warning && <div className="overlay" onKeyDown={event => { keepDialogFocus(event); if (event.key === 'Escape') { event.stopPropagation(); setWarning(false); } }}>
      <section className="modal fleet-autonomy-warning" role="alertdialog" aria-modal="true" aria-labelledby={heading} aria-describedby={text}>
        <h2 id={heading}>{uiText(en.fleet_autonomy_warning_title)}</h2>
        <div id={text}>
          <p>{uiText(en.fleet_autonomy_warning_text)}</p>
          <ul>
            <li>{uiText(en.fleet_autonomy_warning_plans)}</li>
            <li>{uiText(en.fleet_autonomy_warning_edits)}</li>
            <li>{uiText(en.fleet_autonomy_warning_money)}</li>
            <li>{uiText(en.fleet_autonomy_warning_mistakes)}</li>
          </ul>
          <p>{uiText(en.fleet_autonomy_warning_limits)}</p>
        </div>
        <label className="checkbox"><input type="checkbox" checked={read} onChange={event => setRead(event.target.checked)}/>{uiText(en.fleet_autonomy_understand)}</label>
        <div className="form-actions">
          <button type="button" className="secondary" autoFocus onClick={() => setWarning(false)}>{uiText(en.fleet_autonomy_keep_off)}</button>
          <button type="button" className="danger" disabled={!read || busy} onClick={() => void set(true)}>{uiText(en.fleet_autonomy_turn_on)}</button>
        </div>
      </section>
    </div>}
  </section>;
}
