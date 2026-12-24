import * as en from './locales/en';
import { message as uiText } from './locale';
import { TimeBudget } from './time-budget';
import { useEffect, useState } from 'react';
import { rememberOpener } from './focus-return';
import { webSearchProblem, type Connection, type Thread } from '../shared';
import { efforts, modelKey, permissions, permissionFor, type Options, type ProjectControls, type Effort } from '../preferences';
import { ErrorNote } from './error-note';
import { keepDialogFocus } from './keyboard';

const tools = {
  list_files: en.permission_tool_list_files,
  read_file: en.permission_tool_read_file,
  search_files: en.permission_tool_search_files,
  edit_file: en.permission_tool_edit_file,
  write_file: en.permission_tool_write_file,
  run_command: en.permission_tool_run_command,
  delegate: en.permission_tool_delegate,
  use_skill: en.permission_tool_use_skill,
  render_visualization: en.permission_tool_render_visualization,
  browse_page: en.permission_tool_browse_page,
  browser_action: en.permission_tool_browser_action,
} as const;

const permissionLabels = { ask: en.permission_ask, allow: en.permission_allow, deny: en.deny } as const;
const effortLabels = { low: en.reasoning_low, medium: en.reasoning_medium, high: en.reasoning_high } as const;
const searchCopy = [en.task_connect_a_model, en.task_search_unsupported_model, en.task_search_cli, en.task_search_connection, en.task_search_local] as const;

// The same arc runs from dawn to full light at each effort level. No idle loop.
function EffortOrbit({ level }: { level?: Effort }) {
  return <svg aria-hidden="true" className="effort-orbit" data-level={level ?? 'auto'} width="88" height="34" viewBox="0 0 88 34">
    <path d="M2 27 Q44 -9 86 27" fill="none" stroke="currentColor" opacity=".38"/>
    <path className="sky-band" d="M8 30 Q44 1 80 30" fill="none" stroke="currentColor"/>
    <path className="sky-light" d="M16 32 Q44 11 72 32" fill="none" stroke="currentColor" opacity=".25"/>
    <g className="sky-sun">
      <circle r="10" fill="currentColor" opacity=".12"/>
      <circle r="5.5" fill="currentColor" stroke="var(--surface)" strokeWidth="2"/>
    </g>
    <g fill="currentColor" className="sky-light">
      <path d="M20 2 Q21 6 24 6 Q21 7 20 10 Q19 7 16 6 Q19 6 20 2"/>
      <circle cx="35" cy="3" r="1"/><circle cx="68" cy="8" r="1.25"/><circle cx="9" cy="14" r=".8"/>
    </g>
  </svg>;
}

export function TaskControls({ thread, connection, close, save, reads }: {
  thread: Thread; connection?: Connection; close: () => void; save: (thread: Thread) => void; reads: boolean;
}) {
  const [value, set] = useState<Options>(thread.options ?? {});
  const [info, setInfo] = useState<ProjectControls>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [accessError, setAccessError] = useState('');
  const task = thread.mode !== 'chat';
  const model = thread.mode === 'plan' && value.plan?.trim() || thread.model || connection?.model || '';
  const key = modelKey(connection?.id ?? '', model);
  const searchProblem = connection ? webSearchProblem(connection.kind, model) : 'Connect a model first.';
  const searchLabel = searchCopy.find(text => text === searchProblem);
  useEffect(() => {
    if (!task) return;
    let current = true;
    setLoading(true); setAccessError('');
    void window.orbit.controls(thread.id).then(result => {
      if (!current) return;
      setLoading(false);
      if (!result.ok) { setAccessError(result.error); return; }
      setInfo(result.value);
      set(options => options.trusted && options.trusted !== result.value.digest ? { ...options, trusted: undefined } : options);
    }).catch(() => {
      if (current) { setLoading(false); setAccessError(uiText(en.task_settings_failed)); }
    });
    return () => { current = false; };
  }, [thread.id, task, attempt]);
  // Read while rendering, because the first field takes focus before an effect could look.
  const [restore] = useState(rememberOpener);
  useEffect(() => restore, []);
  const disabled = value.disabled ?? [];
  return <div className="overlay" onKeyDown={keepDialogFocus}><form className="modal task-controls scroll" aria-modal="true" role="dialog"
    aria-busy={saving}
    aria-label={task ? uiText(en.task_controls) : uiText(en.chat_controls)} onSubmit={event => {
      event.preventDefault();
      if (saving) return;
      setSaving(true); setError('');
      void window.orbit.preferences(thread.id, value).then(result => {
        if (result.ok) { save(result.value); close(); } else setError(result.error);
      }).catch(() => setError(uiText(en.task_settings_save_failed))).finally(() => setSaving(false));
    }}>
    <header><h2>{task ? uiText(en.task_controls) : uiText(en.chat_controls)}</h2><button type="button" autoFocus className="secondary" onClick={close}>{uiText(en.cancel)}</button></header>
    {model && connection && connection.kind !== 'anthropic' && <label>{uiText(en.reasoning_effort)}<EffortOrbit level={value.effort?.[key]}/><select value={value.effort?.[key] ?? ''}
      onChange={event => {
        const effort = { ...value.effort };
        if (!event.target.value) delete effort[key]; else effort[key] = event.target.value as Effort;
        set({ ...value, effort });
      }}><option value="">{uiText(en.model_default)}</option>{efforts.map(level => <option value={level} key={level}>{uiText(effortLabels[level])}</option>)}</select></label>}
    {model && <small>{uiText(en.current_model, model)}</small>}
    <TimeBudget minutes={value.budgetMinutes} change={budgetMinutes => set({ ...value, budgetMinutes })}/>
    <small>{uiText(en.each_run_includes_retries)}{task ? ' ' + uiText(en.the_clock_pauses_for_approvals) : ''} {uiText(en.resume_starts_a_fresh_budget)}</small>
    <label>{uiText(en.search_the_web)}<input type="checkbox" checked={Boolean(value.webSearch)} disabled={Boolean(searchProblem) && !value.webSearch}
      aria-describedby="web-search-note" onChange={event => set({ ...value, webSearch: event.target.checked || undefined })}/></label>
    <small id="web-search-note">{searchProblem ? searchLabel ? uiText(searchLabel) : searchProblem : uiText(en.the_provider_runs_the_search_and_may_charge_for)}</small>
    <label>{uiText(en.reply_style)}<select value={value.output ?? ''} onChange={event => set({ ...value, output: event.target.value as Options['output'] })}>
      <option value="">{uiText(en.msg_default)}</option><option value="concise">{uiText(en.concise)}</option><option value="detailed">{uiText(en.detailed)}</option></select></label>
    <details className="task-model-options">
      <summary>{uiText(en.model_overrides)}{(task && value.plan?.trim() || value.fallback?.trim()) && <span className="muted">{uiText(en.set)}</span>}</summary>
      <div className="task-options-fields">
        {task && <label>{uiText(en.planning_model)}<input value={value.plan ?? ''} maxLength={200} placeholder={uiText(en.use_the_current_model)}
          onChange={event => set({ ...value, plan: event.target.value })}/></label>}
        <label>{uiText(en.rate_limit_fallback)}<input value={value.fallback ?? ''} maxLength={200} placeholder={uiText(en.optional_model_id)}
          onChange={event => set({ ...value, fallback: event.target.value })}/></label>
        <small>{uiText(en.models_use_the_current_provider_orbit_tries_the_fallback)}</small>
      </div>
    </details>
    {task && <>
      <h3>{uiText(en.tool_permissions)}</h3>
      <small>{uiText(en.allow_skips_routine_reviews_commands_page_input_and_sensitive)}</small>
      {Object.entries(tools).map(([name, label]) => <label key={name}>{uiText(label)}
        <select value={permissionFor(value, name, reads)} onChange={event => set({ ...value,
          policy: { ...value.policy, [name]: event.target.value as typeof permissions[number] } })}>
          {permissions.filter(mode => ((name !== 'use_skill' && name !== 'render_visualization') || mode !== 'ask')
            && (mode !== 'allow' || (name !== 'browser_action' && name !== 'run_command'))).map(mode => <option value={mode} key={mode}>{uiText(permissionLabels[mode])}</option>)}
        </select></label>)}
      <h3>{uiText(en.instructions)}</h3>
      {!info && (accessError ? <div className="task-options-retry"><ErrorNote error={accessError}/>
        <button type="button" className="secondary" onClick={() => setAttempt(value => value + 1)}>{uiText(en.try_again)}</button>
      </div> : <small role="status">{loading ? uiText(en.loading_project_settings) : uiText(en.checking_project_settings)}</small>)}
      {info && !info.rules.length && <small>{uiText(en.add_orbit_md_to_the_project_to_share_instructions)}</small>}
      {info?.rules.map(rule => <label key={rule.id}>{rule.name} {rule.paths.join(', ')}
        <input type="checkbox" checked={!disabled.includes(rule.id)} onChange={event => set({ ...value,
          disabled: event.target.checked ? disabled.filter(id => id !== rule.id) : [...disabled, rule.id] })}/></label>)}
      <h3>{uiText(en.sub_agents)}</h3>
      {info && <small>{info.agents.join(' · ') || uiText(en.add_a_markdown_file_to_orbit_agents_to_delegate)}</small>}
      <h3>{uiText(en.project_hooks)}</h3>
      {info && !info.hooks.length && <small>{uiText(en.add_commands_to_orbit_hooks_json_to_check_tools)}</small>}
      {info?.hooks.map((hook, index) => <div key={index}>{hook.event} · {uiText(en.s, hook.timeout / 1000)}<pre>{hook.command}</pre></div>)}
      {!!info?.hooks.length && <small id="hook-trust-note">{uiText(en.trusted_commands_run_locally_with_your_account_and_can)}</small>}
      {info && (!!info.hooks.length || value.trusted) && <label>{uiText(en.trust_these_hooks_for_this_task)}<input type="checkbox" checked={!!value.trusted && value.trusted === info.digest}
          aria-describedby={info.hooks.length ? 'hook-trust-note' : undefined}
          onChange={event => set({ ...value, trusted: event.target.checked ? info.digest : undefined })}/></label>}
    </>}
    <footer>
      {error && <ErrorNote error={error}/>}
      <button type="submit" className="primary" disabled={saving}>{saving ? uiText(en.saving_changes) : uiText(en.save_changes)}</button>
    </footer>
  </form></div>;
}
