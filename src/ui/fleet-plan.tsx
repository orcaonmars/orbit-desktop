import * as en from './locales/en';
import { dateLocale, message as uiText } from './locale';
import { rich, Note } from './text';
import type { ManualFleetRecordView } from '../shared';
import { AccessPanel } from './fleet-access';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { planLimits, planProblem, previewPlan, proposePlan, type FleetPlan, type PlanPart } from '../fleet-plan';
import { checkedPlanDisplayDeadline, type FleetCheckedPlanPreview, type FleetGoalCheckResult } from '../fleet-types';

type CheckedPlanObservation = Readonly<{ facts: FleetCheckedPlanPreview; sampledAt: number }>;

/** Ephemeral view correlation from the already-authorized Start reply; never passed back to the host. */
export type PlanAssistantHandoff = Readonly<{
  runId: string; displayRevision: string; expectedTotal: number; requestedAt: number; confirmedAt: number;
}>;
type PlanStarted = (handoff?: PlanAssistantHandoff) => void;
type SaveDraft = { busy: boolean; save: (displayRevision: string) => void };
type DraftAction = Parameters<typeof window.orbit.fleetLeadDraft>[0];
const runIdShape = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function Preview({ plan, slots, edit, started, drafter, checkedPlanObservation, saveDraft }: {
  plan: FleetPlan; slots: number; edit: () => void; started: PlanStarted;
  drafter?: { models: string[]; model: string }; checkedPlanObservation?: CheckedPlanObservation; saveDraft?: SaveDraft;
}) {
  const { budget, limits, waves, text } = previewPlan(plan, slots);
  const [receipt, setReceipt] = useState('');
  async function copy() {
    try {
      if ((await window.orbit.copy(text)).ok) { setReceipt(uiText(en.l10n_copied_without_the_project_folder)); return; }
    } catch { /* Use the same recovery message for a disconnected window. */ }
    setReceipt(uiText(en.l10n_could_not_copy_select_the_plan_text_to_copy_it_m));
  }
  return <>
    <div className="fleet-plan-summary">
      <strong>{plan.goal}</strong>
      <span className="fleet-folder-path">{plan.folder}</span>
      <p>{budget}</p><p className="fleet-note">{limits}</p>
    </div>
    {waves.map((wave, step) => <section className="fleet-task" key={step}>
      <h3>{uiText(wave.length > 1 ? en.step_number_parallel : en.step_number, step + 1)}</h3>
      {wave.map(n => {
        const task = plan.tasks[n - 1];
        return <div className="fleet-task-title" key={n}>
          <strong>{n}. {task.name}</strong>
          <span><code>{task.scope}</code>{task.after.length > 0 && ' · after ' + task.after.join(', ')}</span>
        </div>;
      })}
    </section>)}
    <Note className="fleet-note">{uiText(en.each_task_would_use_its_own_copy_of_the)}</Note>
    <div className="fleet-row-actions">
      <button className="secondary" onClick={edit}>{uiText(en.edit_plan)}</button>
      <button className="primary" onClick={() => void copy()}>{uiText(en.copy_plan)}</button>
    </div>
    {receipt && <p role="status" className="fleet-note">{receipt}</p>}
    <LocalPlanCheck plan={plan} started={started} drafter={drafter} checkedPlanObservation={checkedPlanObservation} saveDraft={saveDraft}/>
  </>;
}

/** Keep this draft across Fleet tabs, never in saved task history or a phone snapshot. */
export function FleetPlanEditor({ active, slots, started = () => {}, checkedPlanObservation }: {
  active: boolean; slots: number; started?: PlanStarted; checkedPlanObservation?: CheckedPlanObservation;
}) {
  const [plan, setPlan] = useState<FleetPlan>({ goal: '', folder: '', tasks: [], parallel: 1, turns: 8, minutes: 15 });
  const [review, setReview] = useState<FleetPlan>();
  const [picking, setPicking] = useState(false);
  const [notice, setNotice] = useState('');
  const [helpers, setHelpers] = useState<string[]>([]);
  const [helper, setHelper] = useState('');
  const [drafting, setDrafting] = useState(false);
  const [drafted, setDrafted] = useState(false);
  const [redraft, setRedraft] = useState<{ goal: string; helpers: string[]; model: string }>();
  const [keepDraft, setKeepDraft] = useState(false);
  const [draftAction, setDraftAction] = useState<DraftAction>();
  const draftActionBusy = draftAction !== undefined;
  const openingDraft = draftAction === 'open';
  const [draftStatus, setDraftStatus] = useState('');
  const draftActionPending = useRef<DraftAction>();
  const folderPickPending = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const modelPicker = useRef<HTMLSelectElement>(null);
  const draftRevision = useRef(0);
  const activeDraft = useRef(0);
  const committedSlots = useRef<number | undefined>(undefined);
  const first = !plan.tasks.length;
  const editingGoal = first || Boolean(redraft);
  const draftGoal = redraft?.goal ?? plan.goal;
  const issue = first ? undefined : planProblem(plan, slots);
  const preview = review === plan && !issue;
  useEffect(() => { if (review && issue) setReview(undefined); }, [issue, review]);
  useEffect(() => { if (active) heading.current?.focus(); }, [editingGoal, preview]);
  useEffect(() => () => { draftRevision.current++; }, []);
  useLayoutEffect(() => {
    committedSlots.current = active && Number.isSafeInteger(slots) && slots > 0 ? slots : undefined;
    return () => { committedSlots.current = undefined; };
  }, [active, slots]);
  if (!active) return null;

  async function checkedDraft(action: DraftAction, revision?: string) {
    if (draftActionPending.current || (action === 'open' && folderPickPending.current)) return;
    const editorRevision = draftRevision.current;
    draftActionPending.current = action;
    setDraftAction(action);
    setDraftStatus('');
    try {
      const reply = await window.orbit.fleetLeadDraft(action, revision);
      if (!reply.ok) throw Error();
      if (action === 'enable' || action === 'disable') setKeepDraft(action === 'enable');
      if (action === 'save') setDraftStatus(uiText(en.fleet_lead_draft_saved));
      if (action === 'remove') setDraftStatus(uiText(en.fleet_lead_draft_deleted));
      if (action === 'open' && editorRevision === draftRevision.current && committedSlots.current !== undefined) {
        if (reply.value) {
          draftRevision.current++;
          setPlan({ ...reply.value, folder: '' });
          setReview(undefined);
          setDrafted(false);
          setHelpers([]);
          setHelper('');
          setDraftStatus(uiText(en.fleet_lead_draft_opened));
        } else setDraftStatus(uiText(en.fleet_lead_draft_empty));
      }
    } catch { setDraftStatus(uiText(en.fleet_lead_draft_unavailable)); }
    finally { draftActionPending.current = undefined; setDraftAction(undefined); }
  }

  function change(update: Partial<FleetPlan>) {
    if (update.goal !== undefined || update.folder !== undefined) draftRevision.current++;
    setReview(undefined);
    setNotice('');
    setPlan(previous => ({ ...previous, ...update }));
  }
  function beginRedraft() {
    ++draftRevision.current;
    setReview(undefined);
    setNotice('');
    setRedraft({ goal: plan.goal, helpers, model: helper });
  }
  function cancelRedraft() {
    if (!redraft) return;
    ++draftRevision.current;
    setDrafting(false);
    setHelpers(redraft.helpers);
    setHelper(redraft.model);
    setNotice('');
    setRedraft(undefined);
  }
  function changeGoal(goal: string) {
    if (draftActionPending.current === 'open') return;
    if (!redraft) { change({ goal }); return; }
    ++draftRevision.current;
    setNotice('');
    setRedraft({ ...redraft, goal });
  }
  function edit(index: number, update: Partial<PlanPart>) {
    change({ tasks: plan.tasks.map((task, i) => index === i ? { ...task, ...update } : task) });
  }
  async function pick() {
    if (folderPickPending.current || draftActionPending.current === 'open') return;
    folderPickPending.current = true;
    // A suggestion for the previous folder must not land while the picker is open.
    draftRevision.current++;
    setPicking(true);
    setNotice('');
    try {
      const result = await window.orbit.fleetPickWorkspace('plan');
      if (!result.ok) throw Error();
      if (result.value) change({ folder: result.value });
    } catch { setNotice(uiText(en.fleet_pick_folder_failed)); }
    finally { folderPickPending.current = false; setPicking(false); }
  }

  /** List the loaded LM Studio models first; with one, draft straight away. */
  async function askModel(chosen = helper) {
    if (draftActionPending.current === 'open') return;
    const revision = ++draftRevision.current;
    activeDraft.current = revision;
    const isCurrent = () => revision === draftRevision.current;
    setDrafting(true);
    setNotice('');
    try {
      let name = chosen;
      if (!name) {
        const reply = await window.orbit.probeLocal('lmstudio');
        if (!isCurrent()) return;
        if (!reply.ok || !reply.value.length) throw Error(uiText(en.l10n_load_a_local_model_in_lm_studio_then_try_again));
        setHelpers(reply.value);
        if (reply.value.length > 1) {
          requestAnimationFrame(() => { if (isCurrent()) modelPicker.current?.focus(); });
          return;
        }
        name = reply.value[0];
        setHelper(name);
      }
      const reply = await window.orbit.fleetDraftGoal(draftGoal, plan.folder, name);
      if (!isCurrent()) return;
      if (!reply.ok) throw Error(reply.error);
      const next = redraft ? { ...reply.value, parallel: Math.min(plan.parallel, reply.value.tasks.length), turns: plan.turns, minutes: plan.minutes } : reply.value;
      const currentSlots = committedSlots.current;
      if (redraft && (currentSlots === undefined || next.goal !== draftGoal.trim() || next.folder !== plan.folder ||
          planProblem(next, currentSlots))) {
        throw Error(uiText(en.fleet_redraft_unusable));
      }
      setReview(undefined);
      setPlan(next);
      setRedraft(undefined);
      setDrafted(true);
    } catch (error) {
      if (isCurrent()) setNotice(error instanceof Error && error.message ? error.message : uiText(en.fleet_could_not_draft));
    } finally { if (activeDraft.current === revision) setDrafting(false); }
  }

  return <section className="setting-card fleet-plan" aria-labelledby="plan-heading">
    <div className="section-label"><div>
      <h2 id="plan-heading" ref={heading} tabIndex={-1}>{preview ? uiText(en.plan_preview) : redraft ? uiText(en.fleet_draft_new_outline) :
        first ? uiText(en.plan_a_goal) : uiText(en.divide_the_work)}</h2>
      <p>{redraft ? uiText(en.fleet_redraft_full_goal) : first ? uiText(en.split_a_project_change_into_tasks_draft_plan_suggests) :
        preview ? uiText(en.check_the_order_and_limits_copy_the_outline_or) : uiText(en.adjust_the_suggested_paths_to_match_your_project_give)}</p>
    </div></div>
    <label className="fleet-choice"><input type="checkbox" checked={keepDraft} disabled={draftActionBusy}
      onChange={event => void checkedDraft(event.target.checked ? 'enable' : 'disable')}/>{uiText(en.fleet_lead_draft_toggle)}</label>
    {keepDraft && <>
      <Note className="fleet-note">{uiText(en.fleet_lead_draft_help)}</Note>
      <div className="fleet-row-actions">
        {first && !plan.goal && !plan.folder && !picking && !drafting && slots > 0 &&
          <button className="secondary" disabled={draftActionBusy} onClick={() => void checkedDraft('open')}>{uiText(en.fleet_lead_draft_open)}</button>}
        <button className="secondary" disabled={draftActionBusy} onClick={() => void checkedDraft('remove')}>{uiText(en.fleet_lead_draft_delete)}</button>
      </div>
    </>}
    {draftStatus && <p role="status" className="fleet-note">{draftStatus}</p>}
    <ManualRunRecord/>
    {preview ? <Preview plan={plan} slots={slots} edit={() => setReview(undefined)} started={handoff => { setReview(undefined); started(handoff); }}
      drafter={drafted && helper ? { models: helpers, model: helper } : undefined} checkedPlanObservation={checkedPlanObservation}
      saveDraft={keepDraft ? { busy: draftActionBusy, save: revision => void checkedDraft('save', revision) } : undefined}/> : <>
      <div className="fleet-form">
        <label className="fleet-wide">{uiText(en.goal)}<input id="plan-goal" maxLength={planLimits.goal} placeholder={uiText(en.export_selected_receipts_as_a_csv)}
            value={draftGoal} disabled={openingDraft} onChange={event => changeGoal(event.target.value)}/>
        </label>
        <div className="fleet-folder-row fleet-wide">
          {!redraft && <button className="secondary" disabled={picking || openingDraft} onClick={() => void pick()}>{plan.folder ? uiText(en.change_folder) : uiText(en.choose_folder)}</button>}
          <span className="fleet-folder-path">{plan.folder || uiText(en.local_git_project)}</span>
        </div>
      </div>
      {notice && <p className="error" role="alert">{notice}</p>}
      {editingGoal && !slots && <p className="fleet-note" role="status">{uiText(en.waiting_for_fleet_capacity)}</p>}
      {editingGoal ? <>
        <div className="fleet-row-actions">
          {!redraft && <button className="primary" disabled={picking || drafting || !slots || !plan.folder || !draftGoal.trim()}
            onClick={() => { setDrafted(false); setPlan(proposePlan(plan.goal, plan.folder, slots)); }}>{uiText(en.draft_plan)}</button>}
          <button className={redraft ? 'primary' : 'secondary'} disabled={picking || drafting || !slots || !plan.folder || !draftGoal.trim()}
            onClick={() => void askModel()}>{uiText(en.draft_with_a_local_model)}</button>
          {redraft && <button className="secondary" onClick={cancelRedraft}>{uiText(en.cancel)}</button>}
          {helpers.length > 1 && <label>{uiText(en.local_model)}<select ref={modelPicker} disabled={drafting} value={helper}
            aria-describedby={helper ? undefined : 'plan-model-hint'} onChange={event => setHelper(event.target.value)}>
            <option value="">{uiText(en.choose_a_model)}</option>
            {helpers.map(name => <option key={name}>{name}</option>)}
          </select></label>}
        </div>
        {helpers.length > 1 && !helper && !drafting && <p id="plan-model-hint" className="fleet-note" role="status">{uiText(en.lm_studio_has_several_models_loaded_choose_one_then)}</p>}
        <Note className="fleet-note">{uiText(en.a_local_model_sees_the_goal_and_the_project)}</Note>
        {drafting && <p className="fleet-note" role="status">{helper ? uiText(en.l10n_drafting_a_plan_with_0, helper) : uiText(en.drafting_a_plan)}</p>}
      </> : <>
        {plan.tasks.map((task, index) => <fieldset className="fleet-task" key={index}>
          <legend>{uiText(en.task_724742, index + 1)}</legend>
          <div className="fleet-form">
            <label>{uiText(en.task_name)}<input maxLength={planLimits.name} value={task.name}
              onChange={event => edit(index, { name: event.target.value })}/></label>
            <label>{uiText(en.path_in_project)}<input maxLength={planLimits.scope} placeholder={uiText(en.src_view)} spellCheck={false}
              value={task.scope} onChange={event => edit(index, { scope: event.target.value })}/></label>
          </div>
          {index > 0 && <div className="fleet-folder-row" role="group" aria-label={uiText(en.l10n_dependencies_of_task_0, index + 1)}>
            <span className="fleet-note">{uiText(en.wait_for)}</span>
            {plan.tasks.slice(0, index).map((_, i) => <label className="fleet-choice" key={i}>
              <input type="checkbox" checked={task.after.includes(i + 1)}
                onChange={event => edit(index, { after: event.target.checked ? [...task.after, i + 1] : task.after.filter(n => n !== i + 1) })}/>{uiText(en.task_724742, i + 1)}
            </label>)}
          </div>}
          {plan.tasks.length > 2 && <button className="fleet-toggle" aria-label={uiText(en.l10n_remove_task_0, index + 1)} onClick={() => {
            if (plan.tasks.some(row => row.after.includes(index + 1))) {
              setNotice(uiText(en.l10n_other_tasks_wait_for_task_0_uncheck_those_depend, index + 1)); return;
            }
            change({ parallel: Math.min(plan.parallel, plan.tasks.length - 1), tasks: plan.tasks.filter((_, i) => index !== i).map(row => ({
              ...row, after: row.after.map(n => n > index + 1 ? n - 1 : n),
            })) });
          }}>{uiText(en.remove)}</button>}
        </fieldset>)}
        {plan.tasks.length < planLimits.tasks && <button className="secondary" onClick={() =>
          change({ tasks: [...plan.tasks, { name: '', scope: '', after: [] }] })}>{uiText(en.add_task)}</button>}
        <div className="fleet-form fleet-plan-limits">
          <label>{uiText(en.tasks_at_once)}<input type="number" min={1} max={Math.min(slots, planLimits.parallel, plan.tasks.length)}
            value={plan.parallel || ''} onChange={event => change({ parallel: Number(event.target.value) })}/></label>
          <label>{uiText(en.turns_per_task)}<input type="number" min={1} max={planLimits.turns} value={plan.turns || ''}
            onChange={event => change({ turns: Number(event.target.value) })}/></label>
          <label>{uiText(en.minutes_per_task)}<input type="number" min={6} max={planLimits.minutes} value={plan.minutes || ''}
            onChange={event => change({ minutes: Number(event.target.value) })}/></label>
        </div>
        {plan.parallel > planLimits.many && <p className="fleet-note" role="status">{uiText(en.fleet_many_workers)}</p>}
        {issue && <p className="error" role="status">{issue}</p>}
        <div className="fleet-row-actions">
          <button className="secondary" disabled={picking} onClick={() => change({ tasks: [] })}>{uiText(en.discard_tasks)}</button>
          <button className="secondary" disabled={picking} onClick={beginRedraft}>{uiText(en.fleet_draft_new_outline)}</button>
          <button className="primary" disabled={picking || !!issue} onClick={() => setReview(plan)}>{uiText(en.preview_plan)}</button>
        </div>
      </>}
    </>}
  </section>;
}

/** A plan drafted by a local model starts with that model chosen. The project check still runs first. */
function LocalPlanCheck({ plan, started, drafter, checkedPlanObservation, saveDraft }: {
  plan: FleetPlan; started: PlanStarted; drafter?: { models: string[]; model: string }; checkedPlanObservation?: CheckedPlanObservation;
  saveDraft?: SaveDraft;
}) {
  const [models, setModels] = useState<string[]>(drafter?.models ?? []);
  const [model, choose] = useState(drafter?.model ?? '');
  const [receipt, setReceipt] = useState<FleetGoalCheckResult>();
  const [keepRecord, setKeepRecord] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [handoffUnavailable, setHandoffUnavailable] = useState(false);
  const checking = useRef(false);
  const currentPreview = useRef(false);
  const assistantOpen = useRef(false);
  const startSequence = useRef(0);
  useLayoutEffect(() => {
    currentPreview.current = true;
    return () => { currentPreview.current = false; startSequence.current++; };
  }, []);
  function forget() {
    if (!checking.current) return;
    checking.current = false;
    void window.orbit.fleetForgetGoal().catch(() => {});
  }
  useEffect(() => forget, []);
  async function act(action: 'list' | 'check' | 'start') {
    setBusy(true);
    setProblem('');
    setHandoffUnavailable(false);
    setReceipt(undefined);
    if (action !== 'start') setKeepRecord(false);
    try {
      if (action === 'list') {
        forget();
        choose('');
        setModels([]);
        const reply = await window.orbit.probeLocal('lmstudio');
        if (!reply.ok || !reply.value.length) throw Error(uiText(en.l10n_load_a_local_model_in_lm_studio_then_try_again));
        setModels(reply.value);
      } else if (action === 'check') {
        checking.current = true;
        const reply = await window.orbit.fleetCheckGoal(plan, model);
        if (!reply.ok) throw Error(reply.error);
        setReceipt(reply.value);
      } else if (receipt) {
        const sequence = ++startSequence.current;
        const optedIn = assistantOpen.current;
        const requestedAt = Date.now();
        const deadline = exact && checkedPlanDisplayDeadline(exact.sampledAt, exact.facts.validUntil);
        const follow = optedIn && exact && deadline !== undefined && Number.isSafeInteger(requestedAt) &&
          requestedAt >= exact.sampledAt && requestedAt < deadline ? exact.facts : undefined;
        const recordThisRun = keepRecord;
        setKeepRecord(false);
        const reply = await window.orbit.fleetStartGoal(receipt.id, recordThisRun);
        if (!currentPreview.current || sequence !== startSequence.current) return;
        if (!reply.ok) throw Error(reply.error);
        // The ordinary manual route is unchanged when the user did not open the assistant.
        if (!optedIn) { started(); return; }
        const confirmedAt = Date.now();
        const handoff = follow && assistantOpen.current && typeof reply.value === 'string' && runIdShape.test(reply.value) &&
          deadline !== undefined && Number.isSafeInteger(confirmedAt) && confirmedAt >= requestedAt && confirmedAt < deadline
          ? { runId: reply.value, displayRevision: follow.displayRevision, expectedTotal: follow.taskCount, requestedAt, confirmedAt }
          : undefined;
        if (handoff) started(handoff);
        else setHandoffUnavailable(true);
      }
    } catch (error) { setProblem(error instanceof Error ? error.message : uiText(en.fleet_check_plan_again)); }
    finally { setBusy(false); }
  }
  const revision = receipt?.displayRevision;
  const observed = checkedPlanObservation?.facts;
  const exact = revision && observed?.displayRevision === revision &&
    observed.taskCount === plan.tasks.length && observed.parallel === plan.parallel ? checkedPlanObservation : undefined;
  return <section className="fleet-task fleet-plan-local">
    <div className="fleet-task-title">
      <strong>{uiText(en.run_on_this_pc)}</strong>
      <Note className="fleet-note">{uiText(en.use_a_model_running_locally_in_lm_studio_orbit)}</Note>
      <div className="fleet-row-actions">
        <button className="secondary" disabled={busy} onClick={() => void act('list')}>{models.length ? uiText(en.refresh_models) : uiText(en.list_local_models)}</button>
        {models.length > 0 && <label>{uiText(en.local_model)}<select disabled={busy} value={model}
          onChange={e => { forget(); choose(e.target.value); setReceipt(undefined); setProblem(''); setHandoffUnavailable(false); }}>
          <option value="">{uiText(en.choose_a_model)}</option>
          {models.map(name => <option key={name}>{name}</option>)}
        </select></label>}
        {!!model && !receipt && <button className="secondary" disabled={busy} onClick={() => void act('check')}>{uiText(en.check_project)}</button>}
      </div>
      {busy && <p role="status">{uiText(en.checking_ec963f)}</p>}
      {problem && <p role="alert" className="error">{problem}</p>}
      {handoffUnavailable && <p className="fleet-note" data-plan-handoff-unavailable="" role="status">{uiText(en.fleet_plan_handoff_start_unavailable)}</p>}
      {receipt && <label className="fleet-choice"><input data-manual-record-opt-in="" type="checkbox" checked={keepRecord}
        disabled={busy} onChange={event => setKeepRecord(event.target.checked)}/>{uiText(en.fleet_manual_record_opt_in)}</label>}
      {receipt && <AccessPanel request={{ kind: 'plan', model, tasks: plan.tasks.map(({ name, scope }) => ({ name, scope })) }}/>}
      {receipt && <div className="fleet-row-actions">
        <span role="status">{rich(en.use_commit, <code>{receipt.commit.slice(0, 12)}</code>, model)}</span>
        {saveDraft && <button className="secondary" disabled={busy || saveDraft.busy}
          onClick={() => saveDraft.save(receipt.displayRevision)}>{uiText(en.fleet_lead_draft_save)}</button>}
        <button className="primary" disabled={busy || saveDraft?.busy} onClick={() => void act('start')}>{uiText(en.start_plan)}</button>
      </div>}
      <PlanAssistant observation={exact} onToggle={opened => { assistantOpen.current = opened; }}/>
    </div>
  </section>;
}

const manualPhases = {
  empty: en.fleet_manual_record_empty, unavailable: en.fleet_manual_record_failed_to_save,
  running: en.fleet_manual_record_running, complete: en.fleet_manual_record_complete, stopped: en.fleet_manual_record_stopped,
  failed: en.fleet_manual_record_failed, interrupted: en.fleet_manual_record_interrupted,
} as const;
const manualEvents = {
  queued: en.fleet_manual_record_queue, done: en.fleet_manual_record_worker_done,
  stopped: en.fleet_manual_record_worker_stopped, 'needs-attention': en.fleet_manual_record_attention,
} as const;

/** PC-only view of a saved manual run, with no operation to resume or control it. */
function ManualRunRecord() {
  const [view, setView] = useState<ManualFleetRecordView>();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  async function update(action: 'read' | 'delete') {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      if (action === 'delete') {
        const reply = await window.orbit.fleetDeleteManualRecord();
        if (!reply.ok) throw Error();
        setView({ state: 'empty' });
      } else {
        const reply = await window.orbit.fleetManualRecord();
        if (!reply.ok) throw Error();
        setView(reply.value);
      }
    } catch { setView({ state: 'unavailable' }); }
    finally { pending.current = false; setBusy(false); }
  }
  return <details className="todo-panel" data-manual-fleet-record="" onToggle={event => {
    if (event.currentTarget.open) void update('read');
  }}>
    <summary>{uiText(en.fleet_manual_record_title)}</summary>
    <Note className="fleet-note">{uiText(en.fleet_manual_record_help)}</Note>
    <div className="fleet-row-actions">
      <button className="secondary" disabled={busy} onClick={() => void update('read')}>{uiText(en.fleet_manual_record_refresh)}</button>
      <button className="secondary" disabled={busy} onClick={() => void update('delete')}>{uiText(en.fleet_manual_record_delete)}</button>
    </div>
    {view && <p className="fleet-note" role="status">{uiText(manualPhases[view.state])}</p>}
    {view && 'events' in view && <>
      <p className="fleet-note">{uiText(en.fleet_manual_record_time, new Date(view.updatedAt).toLocaleString(dateLocale()))}</p>
      <ul>{view.events.map((event, index) => <li key={index}>{uiText(manualEvents[event.status], event.number,
        new Date(event.at).toLocaleTimeString(dateLocale()))}</li>)}</ul>
    </>}
  </details>;
}

/** A view of one observed PC check, not an action, grant, or live receipt. */
function PlanAssistant({ observation, onToggle }: { observation?: CheckedPlanObservation; onToggle: (open: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const [clock, setClock] = useState(0);
  const sampledAt = observation?.sampledAt;
  const deadline = observation && checkedPlanDisplayDeadline(observation.sampledAt, observation.facts.validUntil);
  useLayoutEffect(() => {
    if (!open || sampledAt === undefined || deadline === undefined) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      clearTimeout(timer);
      const now = Date.now();
      setClock(now);
      if (Number.isSafeInteger(now) && now >= sampledAt && now < deadline) timer = setTimeout(refresh, deadline - now);
    };
    // This only expires text locally. A new observation still comes from the ordinary Fleet refresh.
    refresh();
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [open, sampledAt, deadline]);
  const facts = open && sampledAt !== undefined && deadline !== undefined && Number.isSafeInteger(clock) &&
    clock >= sampledAt && clock < deadline ? observation?.facts : undefined;
  return <div className="todo-panel"><details data-plan-assistant="" onToggle={event => {
    const opened = event.currentTarget.open;
    onToggle(opened);
    setClock(opened ? Date.now() : 0);
    setOpen(opened);
  }}>
    <summary><span className="todo-heading">{uiText(en.fleet_plan_assistant_preview)}</span></summary>
    {open && (facts ? <div className="fleet-note" role="status">
      <p>{uiText(en.fleet_plan_assistant_checked)} {uiText(en.fleet_plan_assistant_task_count, facts.taskCount, facts.parallel)}</p>
      <p>{uiText(en.fleet_plan_assistant_next)}</p>
    </div> : <p className="fleet-note" role="status">{uiText(en.fleet_plan_assistant_unavailable)}</p>)}
  </details></div>;
}
