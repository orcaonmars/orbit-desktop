import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import * as en from './locales/en';
import { dateLocale, interfaceLanguage, message as uiText, type English } from './locale';
import { agentLimits, carriesMore, autoLevels, settingChoices, settingKind, settingLongest, settingRange, type AgentModel, type AgentOutcome, type AutoLevel, type SettingChange, type SettingId, type SettingPlace, type SettingRisk,
  type SettingsAgentStatus, type SettingsProposal, type SettingValue } from '../settings-agent';
import type { Reply } from '../shared';
import { maxRelayTargets, relayDailyUsd } from '../relay';
import { ApprovalActions } from './approval-actions';
import { ErrorNote } from './error-note';
import { Icon } from './visuals';
import './settings-agent.css';

type Values = Partial<Record<SettingId, SettingValue>>;

const names: Record<SettingId, English> = {
  theme: en.theme, accent: en.accent, readingFont: en.reading_font, zoom: en.text_size, noticeSound: en.notice_sound, reduceMotion: en.reduce_motion, showThinking: en.show_thinking,
  followUps: en.suggest_follow_up_questions, spellcheck: en.check_spelling_as_i_type, vimKeys: en.vim_keys_in_the_message_box, sidebarCollapsed: en.settings_agent_hide_sidebar,
  replyStyle: en.reply_style, modelOrder: en.settings_agent_model_order, useMemory: en.use_memory_in_chats, defaultModel: en.settings_agent_default_model, relay: en.label_provider_relay,
  relayAuto: en.relay_switch_auto, relayDailyUsd: en.relay_daily, relayPcOnly: en.relay_pc_only, relayCarry: en.carry_into_the_next_provider, relayCache: en.ask_anthropic_models_to_cache_shared_text_for_five,
  stallSeconds: en.restart_a_silent_reply_after, resendHosted: en.resend_hosted, approveReads: en.allow_read_only_tools_inside_the_chosen_workspace_without,
  browsePages: en.let_tasks_open_public_web_pages, driveTasks: en.let_tasks_use_drive, fullAutonomy: en.fleet_autonomy_title,
  language: en.language, interfaceFont: en.interface_font, codeFont: en.code_font, codeSize: en.code_size, sidebarWidth: en.settings_agent_sidebar_width,
  quickAsk: en.quick_ask, quickAskKey: en.quick_ask_shortcut, snipToAsk: en.snip_to_ask, snipKey: en.snip_shortcut,
  ownName: en.settings_agent_own_name, aboutOwner: en.what_should_orbit_know_about_you, assistant: en.settings_agent_assistant, autoContinue: en.keep_work_going_on_its_own,
  driveOnly: en.settings_agent_drive_only, driveNever: en.settings_agent_drive_never, driveTray: en.show_drive_in_the_windows_tray, driveShortcut: en.open_drive_settings_with_ctrl_alt_shift_d,
  blockedCommands: en.settings_agent_blocked, tasksAtOnce: en.settings_agent_tasks_at_once, checkUpdates: en.check_for_updates,
  phonePort: en.settings_agent_phone_port, phoneAccess: en.let_paired_phones_connect, phoneTailnet: en.also_accept_phones_on_my_tailscale_network, phoneFleet: en.settings_agent_phone_fleet,
  phoneResults: en.phone_approve_results, phoneSettings: en.phone_approve_settings, phoneChats: en.settings_agent_phone_chats,
};
const choiceNames: Partial<Record<SettingId, Record<string, English>>> = {
  theme: { system: en.label_system, dark: en.label_night, light: en.label_paper, midnight: en.label_midnight },
  accent: { signal: en.label_signal, sun: en.label_sun, tide: en.label_tide, nebula: en.label_nebula, ember: en.label_ember, glacier: en.label_glacier },
  readingFont: { sans: en.label_sans, serif: en.label_serif },
  language: { system: en.system_language, en: en.english, 'zh-CN': en.settings_agent_chinese },
  noticeSound: { never: en.notice_never, background: en.notice_background, always: en.notice_always },
  relayCarry: { light: en.light_summary_and_last_4_turns, balanced: en.balanced_summary_and_last_10_turns, full: en.full_all_chat_text },
};
const levels: Record<AutoLevel, English> = { off: en.settings_agent_level_off, low: en.settings_agent_risk_low, medium: en.settings_agent_level_medium };
const riskNames: Record<SettingRisk, English> = { low: en.settings_agent_risk_low, medium: en.settings_agent_risk_medium, high: en.settings_agent_risk_high };
const places: Record<SettingPlace, English> = {
  general: en.general, models: en.models, keys: en.fleet_keys, approvals: en.workspace_approvals, appearance: en.appearance, personal: en.personal, memory: en.memory, drive: en.drive_for_windows, about: en.about_orbit,
};
const nameOf = (id: SettingId) => uiText(names[id]);
const listed = (changes: readonly SettingChange[]) => changes.map(item => nameOf(item.setting)).join(interfaceLanguage() === 'zh-CN' ? '、' : ', ');

const dollars = (value: SettingValue) => '$' + Number(value).toFixed(2);

function choiceText(id: SettingId, value: string | number) {
  if (id === 'zoom') return Math.round(Number(value) * 100) + '%';
  if (id === 'stallSeconds') return Number(value) < 120 ? uiText(en.continuity_seconds, value) : uiText(en.continuity_minutes, Number(value) / 60);
  if (id === 'codeSize') return value ? value + ' px' : uiText(en.msg_default);
  const label = choiceNames[id]?.[value];
  return label ? uiText(label) : String(value);
}
function modelText(id: string, models: readonly AgentModel[]) {
  const model = models.find(item => item.id === id);
  return model ? model.name + ' · ' + model.model : uiText(en.settings_agent_gone_model);
}

function Value({ id, value, models }: { id: SettingId; value: SettingValue; models: readonly AgentModel[] }) {
  if (settingKind(id) === 'names') return Array.isArray(value) && value.length ? <ul>{value.map(item => <li key={item}><bdi>{item}</bdi></li>)}</ul>
    : <>{uiText(id === 'driveOnly' ? en.any_app : en.settings_agent_empty_list)}</>;
  if (Array.isArray(value)) return <ol>{value.map(item => <li key={item}><bdi>{modelText(item, models)}</bdi></li>)}</ol>;
  if (typeof value === 'boolean') return <>{uiText(value ? en.on : en.off)}</>;
  if (settingKind(id) === 'text') return <>{value || uiText(id === 'interfaceFont' || id === 'codeFont' ? en.msg_default : id === 'replyStyle' ? en.settings_agent_empty_text : en.settings_agent_empty)}</>;
  if (settingKind(id) === 'amount') return <>{value === null ? uiText(en.settings_agent_no_paid) : dollars(value)}</>;
  if (value === null) return <>{uiText(id === 'assistant' ? en.settings_agent_empty : en.off)}</>;
  if (settingKind(id) === 'assistant') return <bdi>{value}</bdi>;
  return settingKind(id) === 'model' ? <bdi>{modelText(String(value), models)}</bdi> : <>{choiceText(id, value)}</>;
}

/** Every setting with what it is now and what it becomes. */
function Changes({ changes, models }: { changes: readonly SettingChange[]; models: readonly AgentModel[] }) {
  return <dl className="settings-agent-changes">{changes.map(({ setting, before, after }) => {
    const long = settingKind(setting) === 'text' ? ' instruction' : '';
    return <div key={setting}><dt>{nameOf(setting)}</dt><dd>
      <div className={'before' + long}><Value id={setting} value={before} models={models}/></div>
      <span aria-hidden="true">→</span><span className="visually-hidden">{uiText(en.settings_agent_becomes)}</span>
      <div className={'after' + long}><Value id={setting} value={after} models={models}/></div>
    </dd></div>;
  })}</dl>;
}

/** What a high risk is about, in Pagoda's words and never the model's. */
function reasons({ changes, alone }: SettingsProposal, models: readonly AgentModel[]): string[] {
  const known = (id: unknown) => models.find(item => item.id === id);
  return changes.flatMap(({ setting, before, after }) => {
    if (setting === 'defaultModel') {
      const next = known(after), old = known(before);
      if (!next || next.here) return [];
      if (next.paid && !old?.paid) return [uiText(en.settings_agent_cost_model, next.name)];
      return !old || old.here ? [uiText(en.settings_agent_leave_model, next.name)] : [];
    }
    if (setting === 'relay')
      // Turning automatic switching on says the same in its own row.
      return !Array.isArray(after) || alone && changes.some(item => item.setting === 'relayAuto') ? [] : [uiText(alone ? en.settings_agent_relay_alone : en.settings_agent_cost_relay)];
    if (setting === 'relayDailyUsd') return typeof after === 'number' && !(typeof before === 'number' && before >= after) ? [uiText(en.settings_agent_relay_daily, dollars(after))] : [];
    // Off can also mean that switching asks again, and then nothing new is allowed.
    if (setting === 'relayPcOnly') return after === false && !changes.some(item => item.after === null && item.setting === 'relay' || item.after === false && item.setting === 'relayAuto') ? [uiText(en.settings_agent_relay_away)] : [];
    if (setting === 'driveOnly' && Array.isArray(before) && Array.isArray(after)) return !before.length ? [] : !after.length ? [uiText(en.settings_agent_wide_any_app)] : after.some(item => !before.includes(item)) ? [uiText(en.settings_agent_wide_more_apps)] : [];
    if (setting === 'driveNever' && Array.isArray(before) && Array.isArray(after)) return before.some(item => !after.includes(item)) ? [uiText(en.settings_agent_wide_more_apps)] : [];
    if (setting === 'blockedCommands' && Array.isArray(before) && Array.isArray(after)) return before.some(item => !after.includes(item)) ? [uiText(en.settings_agent_wide_commands)] : [];
    if (setting === 'tasksAtOnce') return Number(after) > Number(before) ? [uiText(en.settings_agent_wide_tasks)] : [];
    if (setting === 'phonePort') return [uiText(en.settings_agent_wide_port)];
    if (setting === 'relayCarry') return alone && carriesMore(before, after) ? [uiText(after === 'full' ? en.settings_agent_relay_all : en.settings_agent_relay_more)] : [];
    if (after !== true) return [];
    if (setting === 'autoContinue') return [uiText(en.settings_agent_wide_continue)];
    if (setting === 'checkUpdates') return [uiText(en.settings_agent_wide_updates)];
    if (setting === 'phoneAccess') return [uiText(en.settings_agent_wide_phone)];
    if (setting === 'phoneTailnet') return [uiText(en.settings_agent_wide_tailnet)];
    if (setting === 'phoneFleet') return [uiText(en.settings_agent_wide_fleet)];
    if (setting === 'phoneResults') return [uiText(en.settings_agent_wide_results)];
    if (setting === 'phoneSettings') return [uiText(en.settings_agent_wide_answers)];
    if (setting === 'phoneChats') return [uiText(en.settings_agent_wide_chats)];
    if (setting === 'relayAuto') return [uiText(en.relay_auto_note), uiText(en.relay_auto_never)];
    if (setting === 'resendHosted') return [uiText(en.settings_agent_cost_resend)];
    if (setting === 'approveReads') return [uiText(en.settings_agent_wide_reads)];
    if (setting === 'browsePages') return [uiText(en.settings_agent_wide_pages)];
    if (setting === 'driveTasks') return [uiText(en.settings_agent_wide_drive)];
    if (setting === 'fullAutonomy') return [uiText(en.fleet_autonomy_warning_plans), uiText(en.fleet_autonomy_warning_edits), uiText(en.fleet_autonomy_warning_money), uiText(en.fleet_autonomy_warning_mistakes)];
    return [];
  });
}

/** The order of models: move one up, take one out, or add one. */
function OrderEditor({ id, value, models, change }: { id: SettingId; value: string[]; models: readonly AgentModel[]; change: (value: string[]) => void }) {
  const relay = id === 'relay', left = models.filter(item => !value.includes(item.id));
  return <div className="settings-agent-edit" role="group" aria-label={nameOf(id)}>
    <ol className="settings-agent-order">{value.map((item, index) => <li key={item}>
      <span>{index + 1}. <bdi>{modelText(item, models)}</bdi></span>
      {index > 0 && <button type="button" className="secondary" onClick={() => change([...value.slice(0, index - 1), item, value[index - 1], ...value.slice(index + 1)])}>
        {uiText(en.settings_agent_move_up)}<span className="visually-hidden"> {modelText(item, models)}</span></button>}
      {relay && value.length > 2 && <button type="button" className="secondary" onClick={() => change(value.filter(other => other !== item))}>
        {uiText(en.remove)}<span className="visually-hidden"> {modelText(item, models)}</span></button>}
    </li>)}</ol>
    {relay && value.length < maxRelayTargets && left.length > 0 && <label>{uiText(en.settings_agent_add_next)}<select value="" onChange={event => change([...value, event.target.value])}>
      <option value="" disabled>{uiText(en.choose_a_model)}</option>
      {left.map(item => <option key={item.id} value={item.id}>{modelText(item.id, models)}</option>)}
    </select></label>}
  </div>;
}

/** What was typed stays as it is until it is a number. The form checks the limits. */
function AmountEditor({ id, value, change }: { id: SettingId; value: SettingValue; change: (value: SettingValue) => void }) {
  const [text, setText] = useState(value === null ? '' : String(value)), note = useId();
  return <><label>{nameOf(id)}<input type="number" min={relayDailyUsd.min} max={relayDailyUsd.max} step="0.01" value={text} aria-describedby={note}
    onChange={event => { setText(event.target.value); change(event.target.value === '' ? null : Number(event.target.value)); }}/></label>
    <p className="muted" id={note}>{uiText(en.settings_agent_amount_empty)}</p></>;
}

/** One entry per line. What was typed stays as it is, and Pagoda checks it. */
function NamesEditor({ id, value, change }: { id: SettingId; value: string[]; change: (value: SettingValue) => void }) {
  const [text, setText] = useState(value.join('\n')), note = useId();
  return <><label>{nameOf(id)}<textarea rows={4} value={text} aria-describedby={note}
    onChange={event => { setText(event.target.value); change(event.target.value.split('\n').map(item => item.trim()).filter(Boolean)); }}/></label>
    <p className="muted" id={note}>{uiText(en.settings_agent_one_per_line)}</p></>;
}

function EditValue({ id, value, models, change }: { id: SettingId; value: SettingValue; models: readonly AgentModel[]; change: (value: SettingValue) => void }) {
  const kind = settingKind(id);
  if (kind === 'toggle') return <label className="checkbox"><input type="checkbox" checked={value === true} onChange={event => change(event.target.checked)}/>{nameOf(id)}</label>;
  if (kind === 'amount') return <AmountEditor id={id} value={value} change={change}/>;
  if (kind === 'text') return <label>{nameOf(id)}<textarea rows={4} maxLength={settingLongest(id)} value={String(value ?? '')} onChange={event => change(event.target.value)}/></label>;
  if (kind === 'names') return <NamesEditor id={id} value={Array.isArray(value) ? value : []} change={change}/>;
  if (kind === 'number') return <label>{nameOf(id)}<input type="number" required step={1} min={settingRange(id)[0]} max={settingRange(id)[1]} defaultValue={Number(value)} onChange={event => change(event.target.valueAsNumber)}/></label>;
  if (kind === 'assistant') return <label>{nameOf(id)}<input value={String(value ?? '')} onChange={event => change(event.target.value || null)}/></label>;
  if (kind === 'choice') return <label>{nameOf(id)}<select value={String(value)} onChange={event => change(settingChoices(id).find(item => String(item) === event.target.value)!)}>
    {settingChoices(id).map(item => <option key={item} value={String(item)}>{choiceText(id, item)}</option>)}</select></label>;
  if (kind === 'model') return <label>{nameOf(id)}<select value={String(value)} onChange={event => change(event.target.value)}>
    {models.map(item => <option key={item.id} value={item.id}>{modelText(item.id, models)}</option>)}</select></label>;
  return <><span>{nameOf(id)}</span>{Array.isArray(value) ? <OrderEditor id={id} value={value} models={models} change={change}/> : <p className="muted">{uiText(en.off)}</p>}</>;
}

/** Automatic switching that is being turned on without an amount can get one here. Models on this PC cost nothing. */
function asksAmount(changes: readonly SettingChange[], values: Values) {
  const now = (id: SettingId) => Object.hasOwn(values, id) ? values[id] : changes.find(item => item.setting === id)?.after;
  return now('relayAuto') === true && now('relayPcOnly') !== true && !changes.some(item => item.setting === 'relayDailyUsd');
}

/** One proposal. The number keys work only while the focus is in it, and an edit comes back as a new card. */
export function ProposalCard({ proposal, models, busy, decide, edit }: {
  proposal: SettingsProposal; models: readonly AgentModel[]; busy: boolean; decide: (approved: boolean) => void; edit: (values: Values) => void;
}) {
  const title = useId(), heading = useRef<HTMLHeadingElement>(null);
  const [values, setValues] = useState<Values>();
  const [understood, setUnderstood] = useState(false);
  const { changes, risk, why } = proposal, notes = reasons(proposal, models), editing = Boolean(values);
  const autonomy = changes.some(item => item.setting === 'fullAutonomy' && item.after === true);
  useEffect(() => { heading.current?.focus(); }, [editing]);
  return <div className="approval" role="group" aria-labelledby={title}>
    <p className="approval-asker">{uiText(en.settings_agent_title)}</p>
    <h3 className="approval-question" id={title} ref={heading} tabIndex={-1}>{changes.length === 1 ? uiText(en.settings_agent_question) : uiText(en.settings_agent_question_many, changes.length)}</h3>
    {values ? <form className="settings-agent-edit" onSubmit={event => { event.preventDefault(); edit(values); }}>
      {changes.map(({ setting, after }) => <div key={setting}><EditValue id={setting} models={models}
        value={Object.hasOwn(values, setting) ? values[setting]! : after} change={value => setValues({ ...values, [setting]: value })}/></div>)}
      {asksAmount(changes, values) && <div><EditValue id="relayDailyUsd" models={models} value={values.relayDailyUsd ?? null} change={value => setValues({ ...values, relayDailyUsd: value })}/></div>}
      <div className="form-actions"><button type="button" className="secondary" disabled={busy} onClick={() => setValues(undefined)}>{uiText(en.cancel)}</button>
        <button className="primary" disabled={busy}>{uiText(en.settings_agent_review_edit)}</button></div>
    </form> : <>
      <div className="approval-object"><Changes changes={changes} models={models}/></div>
      <p className="settings-agent-risk">{risk === 'high' && <Icon name="warning" size={16}/>}{uiText(riskNames[risk])}</p>
      {notes.length === 1 ? <p className="approval-why">{notes[0]}</p> : notes.length > 1 && <ul>{notes.map(note => <li key={note}>{note}</li>)}</ul>}
      {why && <p className="approval-why">{uiText(en.approval_why, why)}</p>}
      {autonomy && <label className="checkbox"><input type="checkbox" checked={understood} onChange={event => setUnderstood(event.target.checked)}/>{uiText(en.fleet_autonomy_understand)}</label>}
      <ApprovalActions feedback={undefined} setFeedback={() => {}} confirming={false} setConfirming={() => {}} requiresConfirmation={false} scoped escape busy={busy} noteLabel={null}
        approvalLabel={uiText(en.settings_agent_approve)} rejectLabel={uiText(en.fleet_lead_decline)} noSelection={autonomy && !understood}
        standing={{ label: uiText(en.edit), allow: () => setValues({}) }} decide={decide}/>
    </>}
  </div>;
}

function outcomeText(outcome: AgentOutcome, status: SettingsAgentStatus) {
  if (outcome.kind === 'applied' || outcome.kind === 'undone') {
    const entry = status.log.find(item => item.id === outcome.entry);
    return entry && uiText(outcome.kind === 'undone' ? en.settings_agent_undone : entry.by === 'auto' ? en.settings_agent_applied_auto : en.settings_agent_applied, listed(entry.changes));
  }
  if (outcome.kind === 'stuck') return uiText(en.settings_agent_stuck, outcome.settings.map(nameOf).join(', '));
  if (outcome.kind === 'declined') return uiText(en.settings_agent_declined);
  if (outcome.kind === 'same') return uiText(en.settings_agent_same);
  if (outcome.kind === 'none') return outcome.place ? uiText(en.settings_agent_none_place, uiText(places[outcome.place])) : uiText(en.settings_agent_none);
  return undefined;
}

/** Shows what the main process reports. The switch, the level, the risk and every check live there. */
export function SettingsAgentView({ status, busy, problem, act, compact = false }: {
  status: SettingsAgentStatus; busy: boolean; problem: string; compact?: boolean;
  /** Resolves to true when it worked. */
  act: (call: () => Promise<Reply<SettingsAgentStatus>>) => Promise<boolean>;
}) {
  const id = useId(), box = useRef<HTMLTextAreaElement>(null), had = useRef(Boolean(status.proposal));
  const [words, setWords] = useState('');
  const pasted = useRef(false);
  const { on, auto, asks, proposal, models, log, outcome } = status;
  const title = compact ? id + '-title' : 'settings-agent';
  useEffect(() => {
    // The card took the focus. When it goes, the box is where the next request starts.
    if (had.current && !proposal) box.current?.focus();
    had.current = Boolean(proposal);
  }, [proposal]);
  function write(value: string) { if (!value) pasted.current = false; setWords(value); }
  async function ask(event: FormEvent) {
    event.preventDefault();
    if (busy || status.busy || !words.trim()) return;
    await act(() => window.orbit.settingsAgentAsk(words, pasted.current));
  }
  async function decide(proposalId: string, approved: boolean) {
    if (await act(() => window.orbit.settingsAgentDecide(proposalId, approved)) && approved) write('');
  }
  const said = outcome && outcomeText(outcome, status);
  const last = outcome?.kind === 'applied' ? log.find(item => item.id === outcome.entry && !item.undone) : undefined;
  const undo = (entry: string) => void act(() => window.orbit.settingsAgentUndo(entry));
  return <section className="setting-card settings-agent" role="group" aria-labelledby={title}>
    <div className="section-label"><div><h2 id={title}>{uiText(en.settings_agent_title)}</h2><p>{uiText(en.settings_agent_help)}</p></div></div>
    <label className="checkbox"><input type="checkbox" role="switch" checked={on} disabled={busy} aria-describedby={id + '-never'}
      onChange={event => { const next = event.target.checked; void act(() => window.orbit.settingsAgentSet({ on: next })); }}/>{uiText(en.settings_agent_toggle)}</label>
    <p className="muted" id={id + '-never'}>{uiText(en.settings_agent_never)}</p>
    {on && <>
      <label className="field-inline">{uiText(en.settings_agent_level)}<select value={auto} disabled={busy} aria-describedby={id + '-level'}
        onChange={event => { const next = autoLevels.find(item => item === event.target.value)!; void act(() => window.orbit.settingsAgentSet({ auto: next })); }}>
        {autoLevels.map(level => <option key={level} value={level}>{uiText(levels[level])}</option>)}</select></label>
      <p className="muted" id={id + '-level'}>{uiText(en.settings_agent_level_help)}</p>
      {proposal ? <ProposalCard key={proposal.id} proposal={proposal} models={models} busy={busy} decide={approved => void decide(proposal.id, approved)}
        edit={values => void act(() => window.orbit.settingsAgentEdit(proposal.id, values))}/>
        : !asks ? <p className="muted">{uiText(en.settings_agent_no_model)}</p>
          : <form onSubmit={event => void ask(event)}>
            <label htmlFor={id + '-words'}>{uiText(en.settings_agent_words)}</label>
            <textarea id={id + '-words'} ref={box} rows={2} maxLength={agentLimits.ask} value={words} readOnly={status.busy} placeholder={uiText(en.settings_agent_example)} aria-describedby={id + '-goes'}
              onPaste={() => { pasted.current = true; }} onDrop={() => { pasted.current = true; }} onChange={event => write(event.target.value)}
              onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form!.requestSubmit(); } }}/>
            <p className="muted" id={id + '-goes'}>{uiText(asks.paid ? en.settings_agent_goes_paid : en.settings_agent_goes, asks.name)}</p>
            <div className="form-actions">{status.busy ? <><span role="status">{uiText(en.settings_agent_reading)}</span>
              <button type="button" className="secondary" onClick={() => void act(() => window.orbit.settingsAgentStop())}>{uiText(en.stop)}</button></>
              : <button className={compact ? 'secondary' : 'primary'} disabled={busy || !words.trim()}>{uiText(en.settings_agent_ask)}</button>}</div>
          </form>}
    </>}
    {!proposal && said && <div className="settings-agent-result"><p role="status">{said}</p>
      {last && <button type="button" className="secondary" disabled={busy} onClick={() => undo(last.id)}>{uiText(en.undo)}</button>}</div>}
    {problem && <ErrorNote error={problem}/>}
    {log.length > 0 && <details className="settings-options settings-agent-log"><summary>{uiText(en.settings_agent_log)}</summary>
      <ul>{log.map(entry => <li key={entry.id}>
        <Changes changes={entry.changes} models={models}/>
        <div><span className="muted">{new Date(entry.at).toLocaleString(dateLocale(), { dateStyle: 'medium', timeStyle: 'short' })} · {uiText(entry.by === 'auto' ? en.settings_agent_log_auto : entry.by === 'phone' ? en.settings_agent_log_phone : en.settings_agent_log_owner)}</span>
          {entry.undone ? <span className="muted">{uiText(en.settings_agent_log_undone)}</span>
            : <button type="button" className="secondary" disabled={busy} onClick={() => undo(entry.id)}>{uiText(en.undo)}<span className="visually-hidden"> {listed(entry.changes)}</span></button>}</div>
      </li>)}</ul></details>}
  </section>;
}

/** The switch stays closed until the main process has said whether it is on. */
const unknown: SettingsAgentStatus = { on: false, auto: 'off', models: [], log: [] };

export function SettingsAgent({ compact }: { compact?: boolean }) {
  const [status, setStatus] = useState<SettingsAgentStatus>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  async function load() {
    const reply = await window.orbit.settingsAgentStatus().catch(() => undefined);
    if (reply?.ok) setStatus(reply.value);
    else setProblem(reply?.error ?? uiText(en.settings_agent_failed));
  }
  useEffect(() => {
    void load();
    return window.orbit.onSettingsAgent(() => void load());
  }, []);
  // A card that waited too long goes away by itself.
  const expires = status?.proposal?.expires;
  useEffect(() => {
    if (!expires) return;
    const timer = setTimeout(() => void load(), Math.max(0, expires - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [expires]);
  async function act(call: () => Promise<Reply<SettingsAgentStatus>>) {
    setBusy(true);
    setProblem('');
    try {
      const reply = await call();
      if (reply.ok) { setStatus(reply.value); return true; }
      setProblem(reply.error);
    } catch { setProblem(uiText(en.settings_agent_failed)); }
    finally { setBusy(false); }
    await load();
    return false;
  }
  return <SettingsAgentView status={status ?? unknown} busy={busy || !status} problem={problem} act={act} compact={compact}/>;
}
