import * as en from './locales/en';
import { standardPrice } from '../model-prices';
import { dateLocale, message as uiText, translatedIssue } from './locale';
import { Note } from './text';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { planLimits } from '../fleet-plan';
import { leadActive, leadEstimate, leadCostOpen, leadPassedOn, leadLimits, maxLeadRate, validRate, leadPaid, leadPresets, leadSpentUp, type LeadApplyReview, type LeadWholeReview, type LeadCheckView, type LeadRaceEntry, type LeadDecision, type LeadModel, type LeadClosing,
  type LeadPicks, type LeadPullReview, type LeadIssue, type LeadIssueRow, type LeadPreset, type LeadPrice, type LeadProjectView, type LeadRunView, type LeadScore, type LeadSetView, type LeadStatus, type LeadUndoReview } from '../fleet-lead';
import { fleetLimits, type FleetKey } from '../fleet-types';
import { efforts, type Effort } from '../preferences';
import { isCloudModel } from '../cloud-model';
import { isLocalProvider, keyedConnections, presets, type ProviderKind, type Reply } from '../shared';
import { ChangePreview, LineNumber } from './diff';
import { AccessPanel } from './fleet-access';
import { localFleetNote } from './fleet-notes';
import { keepDialogFocus } from './keyboard';
import { actors, checkStates, costKinds, decisions, effortNames, outcomes, phases, phaseText, presetNames, roles, spent, taskStates, usd } from './lead-labels';
import { runRecord, servedNames } from './lead-record';
import { SpendMeter } from './spend-meter';

const checkResults = {
  running: en.fleet_lead_checks_running, passed: en.fleet_lead_checks_passed, failed: en.fleet_lead_checks_failed, stopped: en.fleet_lead_checks_stopped,
} as const;

const testResults = { needed: en.fleet_lead_tested_needed, passed: en.fleet_lead_tested_passed, off: en.fleet_lead_tested_off } as const satisfies Record<LeadApplyReview['tested'], string>;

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
          {entry.detail && <small><bdi>{plain(localFleetNote(entry.detail))}</bdi></small>}
          {entry.leaves && <small>{uiText(en.fleet_lead_log_leaves)}</small>}</span>
      </li>)}
    </ol>
  </details>;
}

const modelName = ({ model, effort }: LeadModel) => plain(model) + (effort ? ' (' + uiText(effortNames[effort]) + ')' : '');

/** What became of each worker on this task, with the exact commits. */
function Attempts({ run, task }: { run: LeadRunView; task: LeadRunView['tasks'][number] }) {
  if (!task.attempts?.length) return null;
  return <details className="fleet-lead-attempts">
    <summary>{uiText(en.fleet_lead_attempts, task.attempts.length)}</summary>
    <ol>{task.attempts.map(item => <li key={item.worker}>
      <strong>{uiText(outcomes[item.outcome])}</strong> · {uiText(en.fleet_lead_attempt, item.attempt)}{item.fix ? ', ' + uiText(en.fleet_lead_attempt_fix, item.fix) : ''} · <bdi>{modelName(run.models[item.model])}</bdi>
      {' · '}<time dateTime={new Date(item.at).toISOString()}>{new Date(item.at).toLocaleTimeString(dateLocale())}</time>
      <div className="fleet-note">{uiText(en.fleet_lead_attempt_from)} <code>{item.base.slice(0, 12)}</code>{item.commit && <> → <code>{item.commit.slice(0, 12)}</code></>}</div>
      {item.reason && <div className="fleet-note"><bdi>{plain(localFleetNote(item.reason))}</bdi></div>}
    </li>)}</ol>
  </details>;
}

/** Which model does a task, and what it may cost. The choice stays open until the work is finished. */
function TaskModel({ run, task, act, busy }: { run: LeadRunView; task: LeadRunView['tasks'][number]; act: Act; busy: boolean }) {
  const use = run.models[task.model];
  const cost = leadPassedOn(run, use) ? undefined : leadEstimate(use, run.turns);
  const open = task.state === 'waiting' || task.state === 'running' || task.state === 'capped';
  const more = task.capped?.raise;
  const active = run.phase === 'plan-review' || run.phase === 'running' || run.phase === 'interrupted';
  const assign = (model: number | null) => void act(() => window.orbit.fleetLeadAssign(run.revision, task.number, model));
  return <>
    <span className="fleet-lead-model"><span className="fleet-lead-role">{uiText(roles[task.role])}</span>{active && open && !task.race && run.models.length > 1
      ? <select aria-label={uiText(en.fleet_lead_task_model, task.number)} disabled={busy} value={task.switching ?? task.model} onChange={event => assign(Number(event.target.value))}>
        {run.models.map((item, index) => <option key={index} value={index}>{modelName(item) + ' (' + presets[item.provider].label + ')'}</option>)}
      </select> : <bdi>{modelName(use)}</bdi>}<span className="fleet-lead-cost">{!cost ? uiText(en.fleet_lead_cost_unknown) : !cost[1] ? uiText(en.fleet_lead_cost_free) : uiText(en.fleet_lead_cost_range, usd(cost[0]), usd(cost[1]))}</span></span>
    {task.race !== undefined && <span className="fleet-note">{uiText(en.fleet_lead_race_of, task.race)}</span>}
    {task.why && !task.race && <span className="fleet-note"><bdi>{plain(task.why)}</bdi></span>}
    {task.done?.length ? <span className="fleet-note"><bdi>{uiText(en.fleet_lead_done, task.done.map(plain).join('; '))}</bdi></span> : null}
    {task.switching !== undefined && <span className="fleet-note"><span role="status">{uiText(en.fleet_lead_switching, modelName(run.models[task.switching]))}</span></span>}
    {active && task.capped && <div className="fleet-warning">
      <p>{task.capped.capMicros ? uiText(en.fleet_lead_capped, spent(task.capped.spentMicros), usd(task.capped.capMicros), spent(run.spentMicros), usd(run.capMicros))
        : uiText(en.fleet_lead_capped_start, spent(run.spentMicros), usd(run.capMicros))}{run.models.length > 1 && !task.race && ' ' + uiText(en.fleet_lead_capped_model)}</p>
      {task.capped.unknown && <p>{uiText(en.fleet_lead_capped_unknown, task.capped.unknown)}</p>}
      {!more && <p>{uiText(en.fleet_lead_capped_most)}</p>}
      <div className="fleet-row-actions">
        <button className="secondary" disabled={busy} onClick={() => assign(null)}>{uiText(en.fleet_lead_raise_leave)}</button>
        {more && <button className="primary" disabled={busy} onClick={() => void act(() => window.orbit.fleetLeadRaise(task.number, more))}>{more.runCapMicros
          ? uiText(en.fleet_lead_capped_add_run, usd(more.addMicros), usd(more.runCapMicros)) : uiText(en.fleet_lead_capped_add, usd(more.addMicros))}</button>}
      </div>
    </div>}
    {active && task.raise !== undefined && <div className="fleet-warning">
      <p>{isLocalProvider(use.provider) && !isLocalProvider(run.models[task.raise].provider)
        ? uiText(en.fleet_lead_raise_hosted, modelName(run.models[task.raise]), presets[run.models[task.raise].provider].label) : uiText(en.fleet_lead_raise, modelName(run.models[task.raise]))}</p>
      <div className="fleet-row-actions">
        <button className="secondary" disabled={busy} onClick={() => assign(null)}>{uiText(en.fleet_lead_raise_leave)}</button>
        <button className="primary" disabled={busy} onClick={() => assign(task.raise!)}>{uiText(en.fleet_lead_raise_use, modelName(run.models[task.raise]))}</button>
      </div>
    </div>}
  </>;
}

/** On the plan only: which other models do this task too. */
function RacePicker({ run, task, act, busy }: { run: LeadRunView; task: LeadRunView['tasks'][number]; act: Act; busy: boolean }) {
  const racing = run.tasks.filter(item => item.race === task.number).map(item => item.model);
  const models = racing.length ? racing : [task.model];
  const set = (index: number, on: boolean) => void act(() => window.orbit.fleetLeadRace(run.revision!, task.number, on ? [...models, index] : models.filter(item => item !== index)));
  return <details className="fleet-lead-race">
    <summary>{uiText(en.fleet_lead_race)}</summary>
    <p className="fleet-note">{uiText(en.fleet_lead_race_help)}</p>
    {run.models.map((item, index) => index !== task.model && <label className="checkbox" key={index}>
      <input type="checkbox" checked={models.includes(index)} disabled={busy || (!models.includes(index) && models.length >= leadLimits.racers)} onChange={event => set(index, event.target.checked)}/>
      <span>{presets[item.provider].label} · <bdi>{modelName(item)}</bdi></span>
    </label>)}
    {models.length >= leadLimits.racers && <p className="fleet-note">{uiText(en.fleet_lead_race_full, leadLimits.racers)}</p>}
  </details>;
}

const time = (ms: number) => ms < 60_000 ? uiText(en.s, (ms / 1000).toFixed(0)) : uiText(en.fleet_lead_race_minutes, Math.floor(ms / 60_000), Math.floor(ms % 60_000 / 1000));

/** The finished versions next to each other. Only one can be kept. */
function RaceChoice({ run, first, act, busy }: { run: LeadRunView; first: number; act: Act; busy: boolean }) {
  const [entries, setEntries] = useState<LeadRaceEntry[]>();
  const versions = run.tasks.filter(task => task.race === first && task.entry);
  const id = useId();
  useEffect(() => {
    let current = true;
    window.orbit.fleetLeadRaceEntries(first).then(reply => { if (current && reply.ok) setEntries(reply.value); }).catch(() => undefined);
    return () => { current = false; };
  }, [first]);
  const running = versions.some(task => task.entry!.check?.state === 'running');
  return <section className="fleet-lead-choice" aria-labelledby={id}>
    <h3 id={id}>{uiText(en.fleet_lead_race_choose, first)}</h3>
    <p className="fleet-note">{uiText(en.fleet_lead_race_choose_help)}</p>
    <ul>{versions.map(task => {
      const entry = entries?.find(item => item.task === task.number);
      const hidden = entry?.files.filter(file => !file.change) ?? [];
      return <li key={task.number}>
        <strong><bdi>{modelName(run.models[task.model])}</bdi></strong>
        <span className="fleet-note">{uiText(en.fleet_lead_race_entry, spent(task.entry!.spentMicros), time(task.entry!.ms), task.entry!.files)}{task.entry!.unknown && ' · ' + uiText(en.fleet_lead_race_unknown)}</span>
        {task.entry!.check && <CheckReport check={task.entry!.check} failed={en.fleet_lead_race_check_failed}/>}
        {entry && <details><summary>{uiText(en.fleet_lead_race_compare)}</summary>
          <ChangePreview changes={entry.files.flatMap(file => file.change ?? [])}/>
          {hidden.length > 0 && <div className="fleet-warning"><p>{uiText(en.fleet_lead_no_preview)}</p><ul>{hidden.map(file => <li key={file.path}><code>{file.path}</code></li>)}</ul></div>}
        </details>}
        <button className="primary" disabled={busy || !entry || running} aria-label={uiText(en.fleet_lead_race_keep) + ': ' + modelName(run.models[task.model])} onClick={() => void act(() => window.orbit.fleetLeadKeep(task.number))}>{uiText(en.fleet_lead_race_keep)}</button>
      </li>;
    })}</ul>
    <CheckForm title={en.fleet_lead_race_checks} help={en.fleet_lead_race_checks_help} checks={run.checks} running={running} again={versions.some(task => task.entry!.check)} act={act} busy={busy}
      start={list => void act(() => window.orbit.fleetLeadRaceCheck(first, list))}/>
  </section>;
}

function PlanCost({ run }: { run: LeadRunView }) {
  if (!leadPaid(run)) return null;
  const costs = run.tasks.map(task => leadEstimate(run.models[task.model], run.turns));
  const total = (index: 0 | 1) => usd(costs.reduce((sum, cost) => sum + (cost?.[index] ?? 0), 0));
  return <p className="fleet-note">{costs.every(Boolean) ? uiText(en.fleet_lead_cost_total, total(0), total(1), usd(run.capMicros)) : uiText(en.fleet_lead_cost_partial, usd(run.capMicros))}</p>;
}

/** Who did what for how much. Reported and unknown costs stay in separate columns, so neither looks like the other. */
function RunCost({ run }: { run: LeadRunView }) {
  const { costs, unknownMicros = 0, heldMicros = 0 } = run;
  if (!leadPaid(run) || !costs?.length) return null;
  return <details className="fleet-options fleet-lead-scores">
    <summary>{uiText(en.fleet_lead_costs)}<span>US${spent(run.spentMicros)}</span></summary>
    <Note className="fleet-note">{uiText(en.fleet_lead_costs_help)}</Note>
    {unknownMicros > 0 && <p className="fleet-note">{uiText(en.fleet_lead_costs_unknown, spent(unknownMicros))}</p>}
    {heldMicros > 0 && <p className="fleet-note">{uiText(en.fleet_lead_costs_held, usd(heldMicros))}</p>}
    <div className="table-wrap" tabIndex={0} role="region" aria-label={uiText(en.fleet_lead_costs)}><table>
      <thead><tr>{([en.fleet_lead_costs_for, en.model, en.fleet_lead_costs_served, en.fleet_lead_costs_count, en.fleet_lead_costs_reported, en.l10n_unknown] as const).map(name => <th key={name} scope="col">{uiText(name)}</th>)}</tr></thead>
      <tbody>{costs.map((item, index) => <tr key={index}>
        <th scope="row">{uiText(costKinds[item.kind])}</th><td>{presets[item.provider].label} · <bdi>{modelName(item)}</bdi></td><td><bdi>{plain(servedNames(item))}</bdi></td><td>{item.count}</td>
        <td>{isLocalProvider(item.provider) && !item.unknown ? uiText(en.fleet_lead_cost_free) : item.count === item.unknown && !item.micros ? '–' : 'US$' + spent(item.micros)}</td>
        <td>{item.unknownMicros ? uiText(en.fleet_lead_costs_up_to, item.unknown, spent(item.unknownMicros)) : item.unknown || '–'}</td>
      </tr>)}</tbody>
    </table></div>
  </details>;
}

function Tasks({ run, act, busy }: { run: LeadRunView; act: Act; busy: boolean }) {
  const planned = run.phase === 'plan-review';
  // Every version of a raced task stands next to the first one.
  const order = [...run.tasks].sort((a, b) => (a.race ?? a.number) - (b.race ?? b.number) || a.number - b.number);
  const own = (task: LeadRunView['tasks'][number]) => task.race === undefined || task.race === task.number;
  // One version alone joins by itself. A note says why it couldn't.
  const choice = (first: number) => run.phase === 'running' && run.tasks.filter(task => task.race === first && task.entry).some((task, index) => index > 0 || task.note)
    && !run.tasks.some(task => task.race === first && task.entry?.saving)
    && run.tasks.every(task => task.race !== first || task.entry || task.state === 'failed' || task.state === 'skipped');
  return <ol className="fleet-lead-tasks" aria-label={uiText(en.tasks)}>
    {order.map(task => <li className="fleet-task" key={task.number}>
      <div className="fleet-task-title">
        <strong>{task.number}. <bdi>{plain(task.name)}</bdi></strong>
        <span><code>{task.scope}</code>{task.after.length > 0 && ' · ' + uiText(en.fleet_lead_after, task.after.join(', '))}</span>
        <TaskModel run={run} task={task} act={act} busy={busy}/>
        {!planned && <span>{uiText(taskStates[task.state])}{task.attempt > 1 ? ' · ' + uiText(en.fleet_lead_attempt, task.attempt) : ''}</span>}
        {task.note && <span className="fleet-note"><bdi>{plain(localFleetNote(task.note))}</bdi></span>}
        <Attempts run={run} task={task}/>
        {planned && own(task) && task.role !== 'scout' && run.models.length > 1 && <RacePicker run={run} task={task} act={act} busy={busy}/>}
        {/* A choice that couldn't be saved still moved to the first place, so load the changes for each place again. */}
        {task.race === task.number && choice(task.number) && <RaceChoice key={run.tasks.filter(item => item.race === task.number).map(item => item.model).join()} run={run} first={task.number} act={act} busy={busy}/>}
      </div>
    </li>)}
  </ol>;
}

type Act = (work: () => Promise<Reply<unknown>>) => Promise<boolean>;

/** Another model for a task or a raised cap changes the answer without changing the run's id. */
const RunAccess = ({ run }: { run: LeadRunView }) => <AccessPanel full={run.full} request={{ kind: 'run', id: run.id }}
  stamp={JSON.stringify([run.capMicros, run.passedOn, run.tasks.map(task => [task.model, task.role])])}/>;

function PlanDecision({ run, act, busy }: { run: LeadRunView; act: Act; busy: boolean }) {
  const [note, setNote] = useState('');
  const revision = run.revision;
  if (!revision) return null;
  // Any listed model can still be given a task or a check later, so every provider on the list counts.
  const readers = [...new Set([run.provider, ...run.models.map(item => item.provider)])];
  return <>
    <PlanCost run={run}/>
    <RunAccess run={run}/>
    {run.shot && <div className="fleet-note"><p>{uiText(en.fleet_lead_shot)}</p><p><bdi>{plain(run.shot)}</bdi></p></div>}
    {run.about && <div className="fleet-note"><p>{uiText(en.fleet_lead_projects_about)}</p><ul>{run.about.map((line, index) => <li key={index}><bdi>{plain(line)}</bdi></li>)}</ul></div>}
    {readers.map(kind => <p className="fleet-note" key={kind}>{uiText(isLocalProvider(kind) ? en.fleet_lead_shared_local : en.fleet_lead_shared, presets[kind].label)}</p>)}
    <Note className="fleet-note">{uiText(en.fleet_lead_edits)}</Note>
    <div className="fleet-form"><label className="fleet-wide">{uiText(en.fleet_lead_changes_label)}
      <textarea rows={2} maxLength={500} value={note} placeholder={run.models.length > 1 ? uiText(en.fleet_lead_changes_hint) : undefined} onChange={event => setNote(event.target.value)}/></label></div>
    <div className="fleet-row-actions">
      <button className="secondary" disabled={busy} onClick={() => void act(() => window.orbit.fleetLeadAct('decline', revision))}>{uiText(en.fleet_lead_decline)}</button>
      <button className="secondary" disabled={busy || !note.trim()} onClick={() => void act(() => window.orbit.fleetLeadAct('decline', revision, note))}>{uiText(en.fleet_lead_change_plan)}</button>
      <button className="primary" disabled={busy} onClick={() => void act(() => window.orbit.fleetLeadAct('approve', revision))}>{uiText(en.fleet_lead_approve)}</button>
    </div>
  </>;
}

/** So a passed check isn't read as proof from outside the run. */
export function CheckTouched({ files }: { files?: string[] }) {
  if (!files?.length) return null;
  return <div className="fleet-warning"><p>{uiText(en.fleet_lead_checks_touched)}</p><ul>{files.map(path => <li key={path}><code>{plain(path)}</code></li>)}</ul></div>;
}

function CheckReport({ check, failed = en.fleet_lead_checks_failed }: { check: LeadCheckView; failed?: Parameters<typeof uiText>[0] }) {
  return <>
    <p role="status" className={check.state === 'failed' ? 'error' : undefined}>{uiText(check.state === 'failed' ? failed : checkResults[check.state])}</p>
    {check.problem && <p className="error"><bdi>{plain(check.problem)}</bdi></p>}
    {check.state === 'passed' && <CheckTouched files={check.touched}/>}
    <ol className="fleet-lead-steps">{check.steps.map((step, index) => <li key={index} data-state={step.state}>
      <code>{plain(step.command)}</code>
      <span>{uiText(checkStates[step.state])}{step.ms !== undefined && ' · ' + uiText(en.s, (step.ms / 1000).toFixed(1))}
        {step.exitCode ? ' · ' + uiText(en.fleet_lead_check_exit, step.exitCode) : ''}</span>
      {step.output && <details open={step.state === 'failed' || step.state === 'timed-out' || undefined}><summary>{uiText(en.fleet_lead_checks_output)}</summary>
        <pre dir="ltr" tabIndex={0} role="region" aria-label={uiText(en.fleet_lead_checks_output) + ': ' + plain(step.command)}>{step.output}</pre></details>}
    </li>)}</ol>
  </>;
}

/** The owner's build and test commands. Nothing runs until the owner presses the button. */
function CheckForm({ title, help, checks = { commands: [], saved: false }, running, again, act, busy, start, children }: { title: Parameters<typeof uiText>[0]; help: Parameters<typeof uiText>[0];
  checks?: LeadRunView['checks']; running: boolean; again: boolean; act: Act; busy: boolean; start: (commands: string[]) => void; children?: ReactNode }) {
  const [text, setText] = useState(checks.commands.join('\n'));
  const id = useId();
  const commands = text.split('\n').map(line => line.trim()).filter(Boolean);
  return <section className="fleet-lead-checks" aria-labelledby={id}>
    <h3 id={id}>{uiText(title)}</h3>
    <p className="fleet-note">{uiText(help)} {uiText(en.fleet_lead_checks_reach)}</p>
    {!running && <div className="fleet-form"><label className="fleet-wide">{uiText(en.fleet_lead_checks_label)}
      <textarea rows={Math.min(6, Math.max(2, text.split('\n').length))} value={text} spellCheck={false} onChange={event => setText(event.target.value)}/></label></div>}
    {children}
    <div className="fleet-row-actions">
      {running ? <button className="secondary" onClick={() => void act(() => window.orbit.fleetLeadCheckStop())}>{uiText(en.fleet_lead_checks_stop)}</button> : <>
        {checks.saved && <button className="secondary" disabled={busy} onClick={() => start([])}>{uiText(en.fleet_lead_checks_off)}</button>}
        <button className="secondary" disabled={busy || !commands.length || commands.length > leadLimits.checks} onClick={() => start(commands)}>{uiText(again ? en.fleet_lead_checks_again : en.fleet_lead_checks_run)}</button>
      </>}
    </div>
  </section>;
}

/** The same commands on what applying would produce. */
function Checks({ run, act, busy, started }: { run: LeadRunView; act: Act; busy: boolean; started: () => void }) {
  const { check } = run;
  return <CheckForm title={en.fleet_lead_checks} help={en.fleet_lead_checks_help} checks={run.checks} running={check?.state === 'running'} again={Boolean(check)} act={act} busy={busy}
    start={list => { started(); void act(() => window.orbit.fleetLeadCheck(list)); }}>
    {check && <><CheckReport check={check}/><p className="fleet-note">{uiText(en.fleet_lead_checks_from, check.branch)} <code>{check.commit.slice(0, 12)}</code></p></>}
    {run.checks?.saved && <div className="fleet-form"><label className="fleet-wide"><input type="checkbox" checked={Boolean(run.checks.auto)} disabled={busy || check?.state === 'running'}
      onChange={event => { const on = event.target.checked; void act(() => window.orbit.fleetLeadAutoCheck(on)); }}/> {uiText(en.fleet_lead_auto_check)}</label>
      <Note className="fleet-note">{uiText(en.fleet_lead_auto_check_help)}</Note></div>}
  </CheckForm>;
}

/** Guidance while the work is under way. It reaches workers between their steps. */
function Steer({ run, act, busy }: { run: LeadRunView; act: Act; busy: boolean }) {
  const [chosen, setChosen] = useState(0);
  const [note, setNote] = useState('');
  const id = useId();
  const tasks = run.tasks.filter(task => (task.race === undefined || task.race === task.number)
    && run.tasks.some(item => (item === task || (task.race !== undefined && item.race === task.race)) && ['waiting', 'asking', 'capped', 'running'].includes(item.state)));
  if (!tasks.length) return null;
  // The chosen task can finish while the owner writes. Never send its note to the others instead.
  const gone = chosen !== 0 && !tasks.some(task => task.number === chosen);
  return <details className="fleet-options fleet-lead-send-back">
    <summary>{uiText(en.fleet_lead_steer_title)}</summary>
    <Note className="fleet-note" id={id}>{uiText(en.fleet_lead_steer_help)}</Note>
    <div className="fleet-form">
      <label className="fleet-wide">{uiText(en.fleet_lead_send_back_task)}<select value={gone ? '' : chosen} onChange={event => setChosen(Number(event.target.value))}>
        {gone && <option value="" disabled/>}
        <option value={0}>{uiText(en.fleet_lead_steer_all)}</option>
        {tasks.map(task => <option key={task.number} value={task.number}>{task.number + '. ' + plain(task.name)}</option>)}
      </select></label>
      <label className="fleet-wide">{uiText(en.fleet_lead_steer_note)}<textarea rows={2} maxLength={leadLimits.steer} value={note} aria-describedby={id} onChange={event => setNote(event.target.value)}/></label>
    </div>
    <div className="fleet-row-actions"><button type="button" className="secondary" disabled={busy || gone || !note.trim()}
      onClick={() => void act(() => window.orbit.fleetLeadSteer(note, chosen || undefined)).then(sent => { if (sent) setNote(''); })}>{uiText(en.send_guidance)}</button></div>
  </details>;
}

function Guidance({ run }: { run: LeadRunView }) {
  return run.notes ? <div className="fleet-note"><p>{uiText(en.fleet_lead_notes_title)}</p>
    <ul>{run.notes.map(({ text, task }, index) => <li key={index}>{task ? uiText(en.task_724742, task) + ' · ' : ''}<bdi>{plain(text)}</bdi></li>)}</ul></div> : null;
}

/** The owner's branch and the finished work changed the same files. */
function Clash({ files, act, busy }: { files: string[]; act: Act; busy: boolean }) {
  const id = useId();
  return <div className="fleet-warning">
    <p>{uiText(en.fleet_lead_clash)}</p>
    <ul>{files.map(path => <li key={path}><code>{path}</code></li>)}</ul>
    <p id={id}>{uiText(en.fleet_lead_clash_help)}</p>
    <div className="fleet-row-actions"><button type="button" className="primary" disabled={busy} aria-describedby={id} onClick={() => void act(() => window.orbit.fleetLeadUpdate())}>{uiText(en.fleet_lead_update)}</button></div>
  </div>;
}

/** Go on with what a run that ended left open. */
function Retry({ run, act, busy }: { run: LeadRunView; act: Act; busy: boolean }) {
  const [note, setNote] = useState('');
  const id = useId();
  return <div className="fleet-lead-retry">
    <p className="fleet-note" id={id}>{uiText(run.tasks.some(task => task.state === 'failed' || task.state === 'skipped') && run.approval ? en.fleet_lead_retry_help : en.fleet_lead_retry_plan_help)}</p>
    <div className="fleet-form"><label className="fleet-wide">{uiText(en.fleet_lead_retry_note)}
      <textarea rows={2} maxLength={leadLimits.steer} value={note} onChange={event => setNote(event.target.value)}/></label></div>
    <div className="fleet-row-actions"><button type="button" className="secondary" disabled={busy || run.check?.state === 'running'} aria-describedby={id}
      onClick={() => void act(() => window.orbit.fleetLeadRetry(note.trim() || undefined, run.unfinished && 'may-bill-again'))}>{uiText(en.fleet_lead_retry)}</button></div>
  </div>;
}

/** One more change to a finished result. */
function SendBack({ run, act, busy }: { run: LeadRunView; act: Act; busy: boolean }) {
  const tasks = run.tasks.filter(task => task.role !== 'scout' && !task.race && ['done', 'unchanged', 'failed'].includes(task.state));
  const failed = run.check?.state === 'failed' ? run.check.steps.find(step => step.state === 'failed' || step.state === 'timed-out') : undefined;
  // The folder a failing command names is the likeliest place for the fix.
  const guess = tasks.find(task => failed?.output?.replaceAll('\\', '/').includes(task.scope + '/')) ?? tasks[0];
  const [chosen, setChosen] = useState<number>();
  const [note, setNote] = useState('');
  const [output, setOutput] = useState(true);
  const id = useId();
  const number = chosen ?? guess?.number;
  if (number === undefined) return null;
  return <details className="fleet-options fleet-lead-send-back" open={Boolean(failed) || undefined}>
    <summary>{uiText(en.fleet_lead_send_back_title)}</summary>
    <Note className="fleet-note" id={id}>{uiText(en.fleet_lead_send_back_help)}</Note>
    <div className="fleet-form">
      <label className="fleet-wide">{uiText(en.fleet_lead_send_back_task)}<select value={number} onChange={event => setChosen(Number(event.target.value))}>
        {tasks.map(task => <option key={task.number} value={task.number}>{task.number + '. ' + plain(task.name)}</option>)}
      </select></label>
      <label className="fleet-wide">{uiText(en.fleet_lead_send_back_note)}<textarea rows={3} maxLength={leadLimits.sendBack} value={note} aria-describedby={id} onChange={event => setNote(event.target.value)}/></label>
    </div>
    {failed && <label className="checkbox"><input type="checkbox" checked={output} onChange={event => setOutput(event.target.checked)}/>{uiText(en.fleet_lead_send_back_output)}</label>}
    <div className="fleet-row-actions"><button type="button" className="secondary" disabled={busy || run.check?.state === 'running' || !(note.trim() || (failed && output))}
      onClick={() => void act(() => window.orbit.fleetLeadSendBack(number, note, Boolean(failed && output)))}>{uiText(en.fleet_lead_send_back)}</button></div>
  </details>;
}

/** A note on one changed file, on one line or as a whole. */
function LineComment({ path, at, open, close, act, busy }: { path: string; at?: number; open: () => void; close?: () => void; act: Act; busy: boolean }) {
  const [line, setLine] = useState(at ? String(at) : '');
  const [note, setNote] = useState('');
  const help = useId();
  if (!close) return <div className="fleet-row-actions fleet-lead-comment"><button type="button" className="secondary" disabled={busy} aria-label={uiText(en.fleet_lead_comment) + ': ' + path} onClick={open}>{uiText(en.fleet_lead_comment)}</button></div>;
  const number = line.trim() ? Number(line) : undefined;
  const wrong = number !== undefined && !(Number.isInteger(number) && number > 0);
  return <div className="fleet-form fleet-lead-comment">
    <p className="fleet-note fleet-wide" id={help}>{uiText(en.fleet_lead_comment_help)}</p>
    <label>{uiText(en.fleet_lead_comment_number)}<input type="number" min="1" step="1" value={line} aria-invalid={wrong} onChange={event => setLine(event.target.value)}/></label>
    <label className="fleet-wide">{uiText(en.fleet_lead_comment_note)}<textarea rows={2} autoFocus maxLength={leadLimits.comment} value={note} aria-describedby={help} onChange={event => setNote(event.target.value)}/></label>
    <div className="fleet-row-actions fleet-wide"><button type="button" className="secondary" onClick={close}>{uiText(en.cancel)}</button>
      <button type="button" className="secondary" disabled={busy || wrong || !note.trim()} onClick={() => void act(() => window.orbit.fleetLeadComment(path, number, note))}>{uiText(en.fleet_lead_send_back)}</button></div>
  </div>;
}

/** Changed files whose text can't be shown here. */
export function Hidden({ files }: { files: LeadApplyReview['files'] }) {
  const hidden = files.filter(file => !file.change);
  return hidden.length > 0 && <div className="fleet-warning"><p>{uiText(en.fleet_lead_no_preview)}</p><ul>{hidden.map(file => <li key={file.path}><code>{file.path}</code></li>)}</ul></div>;
}

/** Applied files that the owner's later commits changed too. */
export function LaterFiles({ files }: { files: string[] }) {
  const label = useId();
  return files.length > 0 && <div className="fleet-warning"><p id={label}>{uiText(en.fleet_lead_undo_later)}</p>
    <ul aria-labelledby={label}>{files.map(path => <li key={path}><code>{path}</code></li>)}</ul></div>;
}

/** Takes applied work out again with a new commit. Like applying, a review comes first and a prompt on the PC decides. */
function Undo({ run, act, busy }: { run: LeadRunView; act: Act; busy: boolean }) {
  const [review, setReview] = useState<LeadUndoReview>();
  const [cancelled, setCancelled] = useState(false);
  const summary = useRef<HTMLParagraphElement>(null), button = useRef<HTMLButtonElement>(null), opened = useRef(false), before = useRef(run.undone);
  const help = useId();
  useEffect(() => {
    // The button that was used is gone, so focus moves on with the view.
    if (review) { opened.current = true; summary.current?.focus(); }
    else if (opened.current) { opened.current = false; button.current?.focus(); }
    if (!review) return;
    const timer = setTimeout(() => setReview(undefined), Math.max(0, review.expires - Date.now()));
    return () => clearTimeout(timer);
  }, [review]);
  useEffect(() => { if (run.undone && !before.current) summary.current?.focus(); }, [run.undone]);
  if (run.undone) return <p className="fleet-note" ref={summary} tabIndex={-1}>{uiText(en.fleet_lead_undo_commit)} <code>{run.undone.slice(0, 12)}</code></p>;
  if (!run.canUndo) return <p className="fleet-note">{uiText(en.fleet_lead_undo_unknown)}</p>;
  const open = () => act(async () => {
    setCancelled(false);
    const reply = await window.orbit.fleetLeadUndoReview();
    if (reply.ok) setReview(reply.value);
    return reply;
  });
  const undo = (id: string) => act(async () => {
    const reply = await window.orbit.fleetLeadUndo(id);
    // A review works once, whatever the answer was.
    setReview(undefined);
    setCancelled(reply.ok && !reply.value);
    return reply;
  });
  return <section className="fleet-lead-apply" aria-label={uiText(en.fleet_lead_undo_title)}>
    {cancelled && <p className="fleet-note" role="status">{uiText(en.fleet_lead_not_undone)}</p>}
    {!review ? <>
      <p className="fleet-note" id={help}>{uiText(en.fleet_lead_undo_help)}</p>
      <div className="fleet-row-actions"><button ref={button} className="secondary" aria-disabled={busy} aria-describedby={help} onClick={() => { if (!busy) void open(); }}>{uiText(en.undo)}</button></div>
    </> : <>
      <p ref={summary} tabIndex={-1}>{uiText(en.fleet_lead_undo_files, review.files.length, review.branch)} <code>{review.from.slice(0, 12)}</code> → <code>{review.to.slice(0, 12)}</code></p>
      <p className="fleet-note">{uiText(en.fleet_lead_undo_stays)}</p>
      <LaterFiles files={review.later}/>
      <ChangePreview changes={review.files.flatMap(file => file.change ?? [])}/>
      <Hidden files={review.files}/>
      <div className="fleet-row-actions">
        <button className="secondary" disabled={busy} onClick={() => setReview(undefined)}>{uiText(en.cancel)}</button>
        <button className="primary" disabled={busy} onClick={() => void undo(review.id)}>{uiText(en.fleet_lead_undo_confirm)}</button>
      </div>
    </>}
  </section>;
}

/** Opens in the browser after Pagoda's own question. */
function PullLink({ url }: { url: string }) {
  return <button type="button" className="secondary" onClick={() => void window.orbit.openLink(url)}>{uiText(en.fleet_lead_pull_open, url.split('/').at(-1)!)}</button>;
}

/** What is on GitHub from this run, in any phase. */
function Published({ run }: { run: LeadRunView }) {
  const { pull, issue } = run;
  return <>
    {issue && <p className="fleet-note">{uiText(en.fleet_lead_issue_from)} <bdi>{issue.repo}#{issue.number}</bdi></p>}
    {pull && <div role="group" aria-label={uiText(en.fleet_lead_pull)}>
      <p className="fleet-note">{uiText(pull.url ? en.fleet_lead_pull_there : en.fleet_lead_pull_branch, pull.head)} <code>{pull.branch}</code> <code>{pull.commit.slice(0, 12)}</code></p>
      {run.phase === 'ready' && run.candidate !== pull.commit && <p className="fleet-note">{uiText(en.fleet_lead_pull_older)}</p>}
      {pull.url && <div className="fleet-row-actions"><PullLink url={pull.url}/></div>}
    </div>}
  </>;
}

const visibilities = { public: en.fleet_lead_pull_public, private: en.fleet_lead_pull_private, internal: en.fleet_lead_pull_internal } as const satisfies Record<LeadPullReview['visibility'], string>;

/** Publishes the finished branch as a pull request. The review shows everything that would leave this PC, and a prompt on the PC decides. */
function PullRequest({ run, act, busy }: { run: LeadRunView; act: Act; busy: boolean }) {
  const [review, setReview] = useState<LeadPullReview>();
  const [title, setTitle] = useState(''), [body, setBody] = useState('');
  const [cancelled, setCancelled] = useState(false);
  const summary = useRef<HTMLParagraphElement>(null), button = useRef<HTMLButtonElement>(null), opened = useRef(false);
  const help = useId();
  useEffect(() => {
    if (review) { opened.current = true; summary.current?.focus(); }
    else if (opened.current) { opened.current = false; button.current?.focus(); }
    if (!review) return;
    const timer = setTimeout(() => setReview(undefined), Math.max(0, review.expires - Date.now()));
    return () => clearTimeout(timer);
  }, [review]);
  // A review is about one exact result.
  useEffect(() => setReview(undefined), [run.candidate]);
  const open = () => act(async () => {
    setCancelled(false);
    const reply = await window.orbit.fleetLeadPullReview();
    if (reply.ok) { setTitle(reply.value.title); setBody(reply.value.body); setReview(reply.value); }
    return reply;
  });
  const publish = (id: string) => act(async () => {
    const reply = await window.orbit.fleetLeadPull(id, title, body);
    setReview(undefined);
    setCancelled(reply.ok && !reply.value);
    return reply;
  });
  if (run.pull?.url && run.pull.commit === run.candidate) return null;
  return <section className="fleet-lead-apply" aria-label={uiText(en.fleet_lead_pull)}>
    {cancelled && <p className="fleet-note" role="status">{uiText(en.fleet_lead_pull_cancelled)}</p>}
    {!review ? <>
      <p className="fleet-note" id={help}>{uiText(en.fleet_lead_pull_help)}</p>
      <div className="fleet-row-actions"><button ref={button} className="secondary" aria-disabled={busy} aria-describedby={help} onClick={() => { if (!busy) void open(); }}>{uiText(run.pull?.url ? en.fleet_lead_pull_update : en.fleet_lead_pull_review)}</button></div>
    </> : <>
      <p ref={summary} tabIndex={-1}>{uiText(en.fleet_lead_pull_files, review.commits, review.files.length)} <code>{review.branch}</code> → <code>{review.base}</code></p>
      <p className={review.visibility === 'public' ? 'fleet-warning' : 'fleet-note'}><span><bdi>{review.repo}</bdi>: {uiText(visibilities[review.visibility])}</span></p>
      {review.fork && <p className="fleet-note">{uiText(en.fleet_lead_pull_fork)} <bdi>{review.fork}</bdi></p>}
      <p className="fleet-note">{uiText(en.fleet_lead_pull_authors)} <bdi>{review.authors.map(plain).join(', ')}</bdi></p>
      {review.own.length > 0 && <div className="fleet-warning"><p>{uiText(en.fleet_lead_pull_own)}</p><ul>{review.own.map(item => <li key={item.commit}><code>{item.commit.slice(0, 12)}</code> <bdi>{plain(item.subject)}</bdi></li>)}</ul></div>}
      {review.secrets.length > 0 && <div className="fleet-warning"><p>{uiText(en.fleet_lead_pull_secrets)}</p><ul>{review.secrets.map(path => <li key={path}><code>{plain(path)}</code></li>)}</ul></div>}
      {review.earlier.length > 0 && <div className="fleet-warning"><p>{uiText(en.fleet_lead_pull_earlier)}</p><ul>{review.earlier.map(path => <li key={path}><code>{plain(path)}</code></li>)}</ul></div>}
      {review.update ? <p className="fleet-note">{uiText(en.fleet_lead_pull_updates)}</p> : <div className="fleet-form">
        <label className="fleet-wide">{uiText(en.fleet_lead_pull_title)}<input maxLength={leadLimits.pullTitle} value={title} onChange={event => setTitle(event.target.value)}/></label>
        <label className="fleet-wide">{uiText(en.fleet_lead_pull_body)}<textarea rows={5} maxLength={leadLimits.pullBody} value={body} onChange={event => setBody(event.target.value)}/></label>
      </div>}
      <ChangePreview changes={review.files.flatMap(file => file.change ?? [])}/>
      <Hidden files={review.files}/>
      <p className={review.tested === 'needed' ? 'fleet-warning' : 'fleet-note'}>{uiText(review.tested === 'needed' ? en.fleet_lead_pull_untested : testResults[review.tested])}</p>
      <div className="fleet-row-actions">
        <button className="secondary" disabled={busy} onClick={() => setReview(undefined)}>{uiText(en.cancel)}</button>
        <button className="primary" disabled={busy || !title.trim()} onClick={() => void publish(review.id)}>{uiText(en.fleet_lead_pull_push)}</button>
      </div>
    </>}
  </section>;
}

const wholeResults = { asked: en.fleet_lead_whole_asked, passed: en.fleet_lead_whole_passed, problems: en.fleet_lead_whole_problems, none: en.fleet_lead_whole_none } as const satisfies Record<LeadWholeReview['state'], string>;

/** What one more look at all finished work together found. It is advice, and the owner still decides. */
function WholeReview({ whole }: { whole: LeadWholeReview }) {
  return <div className={whole.state === 'problems' ? 'fleet-warning' : 'fleet-note'} role="group" aria-label={uiText(en.fleet_lead_whole)}>
    <p>{uiText(wholeResults[whole.state])}{whole.reason && <> <bdi>{plain(whole.reason)}</bdi></>}</p>
    {whole.findings && <ul>{whole.findings.map((item, index) => <li key={index}><bdi>{plain(item)}</bdi></li>)}</ul>}
    {whole.cut && whole.state !== 'none' && <p>{uiText(en.fleet_lead_whole_cut)}</p>}
  </div>;
}

/** The last review before the owner's branch changes. Opening it changes nothing. */
function Apply({ run, act, busy }: { run: LeadRunView; act: Act; busy: boolean }) {
  const [review, setReview] = useState<LeadApplyReview>();
  const [cancelled, setCancelled] = useState(false);
  const [comment, setComment] = useState<{ path: string; line?: number }>();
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
  return <section className="fleet-lead-apply" aria-label={uiText(en.fleet_lead_review_title)}>
    <p>{uiText(en.fleet_lead_branch)} <code>{run.branch}</code></p>
    <p className="fleet-note">{uiText(en.fleet_lead_untouched)}</p>
    {run.whole && <WholeReview whole={run.whole}/>}
    <Checks run={run} act={act} busy={busy} started={() => setReview(undefined)}/>
    <SendBack key={run.check?.at} run={run} act={act} busy={busy}/>
    {cancelled && <p className="fleet-note" role="status">{uiText(en.fleet_lead_not_applied)}</p>}
    {run.clash && <Clash files={run.clash} act={act} busy={busy || run.check?.state === 'running'}/>}
    {!review ? <div className="fleet-row-actions">
      <button className="primary" disabled={busy || run.check?.state === 'running'} onClick={() => void open()}>{uiText(en.fleet_lead_review)}</button>
    </div> : <>
      <p>{uiText(en.fleet_lead_review_into, review.files.length, review.branch)} <code>{review.from.slice(0, 12)}</code> → <code>{review.to.slice(0, 12)}</code></p>
      {review.moved && <p className="fleet-note">{uiText(en.fleet_lead_moved)}</p>}
      {review.open.length > 0 && <div className="fleet-warning"><p>{uiText(en.fleet_lead_open)}</p><ul>{review.open.map(item => <li key={item.task}>
        {item.task}. <bdi>{plain(item.name)}</bdi>: {item.outdatedBy === undefined ? uiText(taskStates[item.state]) : uiText(en.fleet_lead_outdated, item.outdatedBy)}</li>)}</ul></div>}
      <ChangePreview changes={review.files.flatMap(file => file.change ?? [])} mark={(path, line) => <LineNumber line={line} pick={() => setComment({ path, line })}/>}
        footer={path => <LineComment key={comment?.path === path ? comment.line ?? 'file' : 'closed'} path={path} at={comment?.line} act={act} busy={busy}
          open={() => setComment({ path })} close={comment?.path === path ? () => setComment(undefined) : undefined}/>}/>
      <Hidden files={review.files}/>
      {review.tested !== 'off' && <CheckTouched files={review.touched}/>}
      <p className={review.tested === 'needed' ? 'fleet-warning' : 'fleet-note'}>{uiText(testResults[review.tested])}</p>
      <div className="fleet-row-actions">
        <button className="secondary" disabled={busy} onClick={() => setReview(undefined)}>{uiText(en.cancel)}</button>
        <button className="primary" disabled={busy || review.tested === 'needed'} onClick={() => void apply(review.id)}>{uiText(en.fleet_lead_apply)}</button>
      </div>
    </>}
  </section>;
}

function EffortSelect({ label, value, onChange }: { label: string; value?: Effort; onChange: (value?: Effort) => void }) {
  return <select aria-label={label} value={value ?? ''} onChange={event => onChange((event.target.value || undefined) as Effort | undefined)}>
    <option value="">{uiText(en.fleet_lead_effort_default)}</option>
    {efforts.map(item => <option key={item} value={item}>{uiText(effortNames[item])}</option>)}
  </select>;
}

/** Fills the goal from an open issue. It asks GitHub only after a click, through the owner's gh program. */
function IssuePicker({ folder, act, busy, issue, choose }: { folder: string; act: Act; busy: boolean; issue?: LeadIssue; choose(issue?: LeadIssue): void }) {
  const [list, setList] = useState<{ repo: string; issues: LeadIssueRow[] }>();
  const help = useId();
  const load = () => act(async () => {
    const reply = await window.orbit.fleetLeadIssues(folder);
    if (reply.ok) setList(reply.value);
    return reply;
  });
  const pick = (number: number) => act(async () => {
    const reply = await window.orbit.fleetLeadIssue(folder, number);
    if (reply.ok) choose(reply.value);
    return reply;
  });
  return <div className="fleet-wide">
    {!list ? <div className="fleet-row-actions"><button type="button" className="secondary" disabled={busy} aria-describedby={help} onClick={() => void load()}>{uiText(en.fleet_lead_issue_start)}</button></div>
      : list.issues.length === 0 ? <p className="fleet-note" role="status">{uiText(en.fleet_lead_issue_none, list.repo)}</p>
      : <label>{uiText(en.fleet_lead_issue_pick, list.repo)}<select disabled={busy} value={issue?.number ?? ''} onChange={event => { if (event.target.value) void pick(Number(event.target.value)); else choose(undefined); }}>
        <option value="">{uiText(en.fleet_lead_issue_no)}</option>
        {list.issues.map(item => <option key={item.number} value={item.number}>#{item.number} {item.title}</option>)}
      </select></label>}
    <p className={issue ? 'fleet-warning' : 'fleet-note'} id={help}>{uiText(issue ? en.fleet_lead_issue_read : en.fleet_lead_issue_help)}{issue?.cut && ' ' + uiText(en.fleet_lead_issue_cut)}</p>
  </div>;
}

function StartForm({ keys, act, busy, full, picks }: { keys: FleetKey[]; act: Act; busy: boolean; full: boolean; picks?: Record<string, LeadPicks> }) {
  const [goal, setGoal] = useState('');
  const [folder, setFolder] = useState('');
  const [issue, setIssue] = useState<LeadIssue>();
  const [chosen, setChosen] = useState<ProviderKind>();
  const [model, setModel] = useState('');
  const [cap, setCap] = useState('');
  const [workerCap, setWorkerCap] = useState('');
  const [effort, setEffort] = useState<Effort>();
  const [rate, setRate] = useState<LeadPrice>();
  const [models, setModels] = useState<LeadModel[]>([]);
  const [preset, setPreset] = useState<LeadPreset>('balanced');
  const [localFirst, setLocalFirst] = useState(false);
  const [ceiling, setCeiling] = useState('');
  const [part, setPart] = useState('');
  const [others, setOthers] = useState<{ folder: string; part: string }[]>([]);
  const hosted = keyedConnections.filter(kind => kind !== 'custom' && keys.some(key => key.provider === kind && key.state !== 'disabled'));
  const provider = chosen ?? hosted[0] ?? 'lmstudio';
  const kinds: ProviderKind[] = [...hosted, 'lmstudio', 'ollama'];
  // Every model on this PC: nothing in the run can cost money.
  const local = isLocalProvider(provider) && models.every(item => isLocalProvider(item.provider));
  const change = (index: number, patch: Partial<LeadModel>) => setModels(models.map((item, place) => place === index ? { ...item, ...patch } : item));
  /** Offer what this project used last time. A provider that no longer has a key is left out. */
  function recall(path: string) {
    const saved = picks?.[path];
    setFolder(path);
    setIssue(undefined);
    if (!saved || !kinds.includes(saved.provider)) return;
    setChosen(saved.provider);
    setModel(saved.model);
    setEffort(saved.effort);
    setRate(saved.rate);
    setModels(saved.models.filter(item => kinds.includes(item.provider)));
    setPreset(saved.preset);
    setLocalFirst(Boolean(saved.localFirst));
    setCeiling(saved.maxOutputUsd ? String(saved.maxOutputUsd) : '');
  }
  const localHelp = useId();
  const lead: LeadModel = { provider, model, effort, rate };
  /** A price belongs to the model, so one entry covers every place it is used. */
  function setPrice(use: LeadModel, value: LeadPrice) {
    const same = (item: LeadModel) => item.provider === use.provider && item.model.trim() === use.model.trim();
    if (same(lead)) setRate(value);
    setModels(models.map(item => same(item) ? { ...item, rate: value } : item));
  }
  /** Only what the run needs. A price typed for a model Pagoda can price itself is left out. */
  const sent = ({ provider, model, effort, rate }: LeadModel): LeadModel => ({ provider, model, ...(effort ? { effort } : {}), ...(rate && unpriced({ provider, model }) ? { rate } : {}) });
  // A model on this PC costs nothing, so its cap only has to be valid.
  const capUsd = local ? 1 : Number(cap);
  const capWrong = !local && Boolean(cap.trim()) && !(capUsd >= fleetLimits.minSpendCapUsd && capUsd <= fleetLimits.maxSpendCapUsd);
  const workerCapWrong = !local && Boolean(workerCap.trim()) && !(Number(workerCap) >= fleetLimits.minSpendCapUsd && Number(workerCap) <= capUsd);
  const ceilingWrong = Boolean(ceiling.trim()) && !(Number(ceiling) > 0);
  // With only one kind of model on the list there is nothing to prefer.
  const mixed = models.some(item => isLocalProvider(item.provider)) && models.some(item => !isLocalProvider(item.provider));
  const ready = goal.trim() && folder && model.trim() && models.every(item => item.model.trim()) && [lead, ...models].every(item => !unpriced(item) || validRate(item.rate)) && !ceilingWrong && (local || cap.trim()) && !capWrong && !workerCapWrong;
  return <>
    <div className="fleet-form">
      <label className="fleet-wide">{uiText(en.goal)}<input maxLength={planLimits.goal} value={goal} placeholder={uiText(en.export_selected_receipts_as_a_csv)} onChange={event => setGoal(event.target.value)}/></label>
      <div className="fleet-folder-row fleet-wide">
        <button className="secondary" disabled={busy} onClick={() => void act(async () => {
          const reply = await window.orbit.fleetPickWorkspace('lead');
          if (reply.ok && reply.value) recall(reply.value);
          return reply;
        })}>{uiText(folder ? en.change_folder : en.choose_folder)}</button>
        <span className="fleet-folder-path">{folder || uiText(en.local_git_project)}</span>
      </div>
      {folder && <IssuePicker key={folder} folder={folder} act={act} busy={busy} issue={issue} choose={next => { setIssue(next); if (next) setGoal(next.goal); }}/>}
      {folder && <MoreProjects folder={folder} part={part} setPart={setPart} others={others} setOthers={setOthers} act={act} busy={busy}/>}
      <label>{uiText(en.provider)}<select value={provider} onChange={event => { setChosen(event.target.value as ProviderKind); setRate(undefined); }}>
        {kinds.map(kind => <option key={kind} value={kind}>{presets[kind].label}</option>)}
      </select></label>
      <label>{uiText(en.model)}<input maxLength={256} value={model} spellCheck={false} placeholder={uiText(en.model_name_as_your_provider_lists_it)} onChange={event => { setModel(event.target.value); setRate(undefined); }}/></label>
      <label>{uiText(en.reasoning_effort)}<EffortSelect label={uiText(en.reasoning_effort)} value={effort} onChange={setEffort}/></label>
      {!local && <label>{uiText(en.fleet_lead_cap)}<input type="number" min={fleetLimits.minSpendCapUsd} max={fleetLimits.maxSpendCapUsd} step="0.01" value={cap}
        aria-invalid={capWrong} onChange={event => setCap(event.target.value)}/></label>}
      {!local && <label>{uiText(en.fleet_lead_worker_cap)}<input type="number" min={fleetLimits.minSpendCapUsd} step="0.01" value={workerCap}
        aria-invalid={workerCapWrong} onChange={event => setWorkerCap(event.target.value)}/></label>}
    </div>
    {unpriced(lead) && <RateFields use={lead} change={value => setPrice(lead, value)}/>}
    {capWrong && <p className="error" role="alert">{uiText(en.fleet_spend_cap_problem, fleetLimits.minSpendCapUsd, fleetLimits.maxSpendCapUsd)}</p>}
    {workerCapWrong && <p className="error" role="alert">{uiText(en.fleet_lead_worker_cap_problem, fleetLimits.minSpendCapUsd)}</p>}
    <details className="fleet-options fleet-lead-workers" open={models.length > 0 || undefined}>
      <summary>{uiText(en.fleet_lead_workers)}<span>{models.length || ''}</span></summary>
      <p className="fleet-note">{uiText(en.fleet_lead_workers_help)}</p>
      <ul>{models.map((item, index) => <li key={index}>
        <select aria-label={uiText(en.fleet_lead_worker_provider, index + 1)} value={item.provider} onChange={event => change(index, { provider: event.target.value as ProviderKind, rate: undefined })}>
          {kinds.map(kind => <option key={kind} value={kind}>{presets[kind].label}</option>)}
        </select>
        <input aria-label={uiText(en.fleet_lead_worker_name, index + 1)} maxLength={256} value={item.model} spellCheck={false} placeholder={uiText(en.model_name_as_your_provider_lists_it)} onChange={event => change(index, { model: event.target.value, rate: undefined })}/>
        <EffortSelect label={uiText(en.fleet_lead_worker_effort, index + 1)} value={item.effort} onChange={value => change(index, { effort: value })}/>
        <button type="button" className="secondary" aria-label={uiText(en.fleet_lead_worker_remove, index + 1)} onClick={() => setModels(models.filter((_, place) => place !== index))}>{uiText(en.remove)}</button>
        {unpriced(item) && <RateFields use={item} change={value => setPrice(item, value)}/>}
      </li>)}</ul>
      <div className="fleet-row-actions"><button type="button" className="secondary" disabled={models.length >= leadLimits.models}
        onClick={() => setModels([...models, models.length ? { provider, model: '' } : { provider, model, rate }])}>{uiText(en.fleet_lead_worker_add)}</button></div>
      {models.length > 0 && <div className="fleet-form">
        <label>{uiText(en.fleet_lead_preset)}<select value={preset} onChange={event => setPreset(event.target.value as LeadPreset)}>
          {leadPresets.map(item => <option key={item} value={item}>{uiText(presetNames[item])}</option>)}
        </select></label>
        <label>{uiText(en.fleet_lead_ceiling)}<input type="number" min="0" step="0.01" value={ceiling} aria-invalid={ceilingWrong} onChange={event => setCeiling(event.target.value)}/></label>
      </div>}
      {models.length > 0 && <div className="settings-toggle"><label className="checkbox"><input type="checkbox" checked={mixed && localFirst} disabled={!mixed} aria-describedby={localHelp} onChange={event => setLocalFirst(event.target.checked)}/>{uiText(en.fleet_lead_local)}</label>
        <Note className="fleet-note" id={localHelp}>{uiText(en.fleet_lead_local_help)}</Note></div>}
    </details>
    {/* A lead run refuses these models at the start, so nothing here may call them free or local before that. */}
    {[{ provider, model }, ...models].filter(item => isCloudModel(item.provider, item.model)).map((item, index) =>
      <p className="fleet-warning" key={index}>{uiText(en.cloud_model_note, item.model.trim())}</p>)}
    {[...new Set([{ provider, model }, ...models].filter(item => !isCloudModel(item.provider, item.model)).map(item => item.provider))].map(kind =>
      <p className="fleet-note" key={kind}>{uiText(isLocalProvider(kind) ? en.fleet_lead_start_local : en.fleet_lead_start_help, presets[kind].label)}{!isLocalProvider(kind) && ' ' + uiText(en.fleet_lead_start_over)}</p>)}
    {full && <p className="fleet-warning">{uiText(en.fleet_lead_start_full)}</p>}
    {folder && model.trim() && <AccessPanel full={full} request={{ kind: 'lead', ...sent(lead), models: models.filter(item => item.model.trim()).map(sent),
      ...(local || cap.trim() ? { capUsd } : {}), ...(!local && workerCap.trim() ? { workerCapUsd: Number(workerCap) } : {}) }}/>}
    <div className="fleet-row-actions">
      <button className="primary" disabled={busy || !ready} onClick={() => void act(() => window.orbit.fleetLeadStart({ goal, folder, ...(issue ? { issue: issue.number } : {}),
        ...(others.length ? { part, others } : {}), ...sent(lead), capUsd, ...(!local && workerCap.trim() ? { workerCapUsd: Number(workerCap) } : {}),
        ...(models.length ? { models: models.map(sent), preset, ...(ceiling.trim() ? { maxOutputUsd: Number(ceiling) } : {}), ...(mixed && localFirst ? { localFirst } : {}) } : {}) }))}>{uiText(en.fleet_lead_start)}</button>
    </div>
  </>;
}

const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

/** More projects for the same goal, and what each one does. */
function MoreProjects({ folder, part, setPart, others, setOthers, act, busy }: { folder: string; part: string; setPart(part: string): void;
  others: { folder: string; part: string }[]; setOthers(others: { folder: string; part: string }[]): void; act: Act; busy: boolean }) {
  const field = (path: string, value: string, change: (part: string) => void) => <label className="fleet-wide">{uiText(en.fleet_lead_projects_part, folderName(path))}
    <input maxLength={leadLimits.part} value={value} onChange={event => change(event.target.value)}/></label>;
  return <details className="fleet-options fleet-lead-workers fleet-lead-more fleet-wide" open={others.length > 0 || undefined}>
    <summary>{uiText(en.fleet_lead_projects_more)}<span>{others.length || ''}</span></summary>
    <Note className="fleet-note">{uiText(en.fleet_lead_projects_help)}</Note>
    {others.length > 0 && <div className="fleet-form">
      {field(folder, part, setPart)}
      {others.map((item, index) => <div className="fleet-lead-project fleet-wide" key={item.folder}>
        <span className="fleet-folder-path">{item.folder}</span>
        {field(item.folder, item.part, value => setOthers(others.map((other, place) => place === index ? { ...other, part: value } : other)))}
        <button type="button" className="secondary" aria-label={uiText(en.remove) + ': ' + folderName(item.folder)} onClick={() => setOthers(others.filter((_, place) => place !== index))}>{uiText(en.remove)}</button>
      </div>)}
    </div>}
    <div className="fleet-row-actions"><button type="button" className="secondary" disabled={busy || others.length + 1 >= leadLimits.projects} onClick={() => void act(async () => {
      const reply = await window.orbit.fleetPickWorkspace('lead-more');
      const path = reply.ok ? reply.value : undefined;
      if (path && path !== folder && !others.some(item => item.folder === path)) setOthers([...others, { folder: path, part: '' }]);
      return reply;
    })}>{uiText(en.fleet_lead_projects_add)}</button></div>
  </details>;
}

/** Start a project that waits its turn, or one whose run came to nothing. Its part can still change, for example after what the first project did. */
function NextProject({ set, project, paid, act, busy }: { set: LeadSetView; project: LeadProjectView; paid: boolean; act: Act; busy: boolean }) {
  const [part, setPart] = useState(project.part ?? '');
  const [cap, setCap] = useState(String(set.capMicros / 1_000_000));
  const [closing, setClosing] = useState<LeadClosing>();
  const capUsd = Number(cap), wrong = paid && !(capUsd <= fleetLimits.maxSpendCapUsd && Math.round(capUsd * 1_000_000) - set.spentMicros >= fleetLimits.minSpendCapUsd * 1_000_000);
  const next = (clear?: string) => window.orbit.fleetLeadNext({ project: project.number, part, ...(paid ? { capUsd } : {}), ...(clear ? { clear } : {}) });
  if (closing) return <ClosingQuestion closing={closing} busy={busy} cancel={() => setClosing(undefined)}
    confirm={() => void act(() => next(closing.run)).then(() => setClosing(undefined))}/>;
  return <details className="fleet-options fleet-lead-workers">
    <summary>{uiText(project.phase ? en.fleet_lead_projects_again : en.fleet_lead_projects_start)}</summary>
    <div className="fleet-form">
      <label className="fleet-wide">{uiText(en.fleet_lead_projects_part, folderName(project.folder))}<input maxLength={leadLimits.part} value={part} onChange={event => setPart(event.target.value)}/></label>
      {paid && <label>{uiText(en.fleet_lead_projects_cap)}<input type="number" min={fleetLimits.minSpendCapUsd} max={fleetLimits.maxSpendCapUsd} step="0.01" value={cap} aria-invalid={wrong} onChange={event => setCap(event.target.value)}/></label>}
    </div>
    {wrong && <p className="error" role="alert">{uiText(en.fleet_lead_projects_cap_problem, spent(set.spentMicros))}</p>}
    <Note className="fleet-note">{uiText(en.fleet_lead_projects_told)}</Note>
    <div className="fleet-row-actions"><button type="button" className="primary" disabled={busy || wrong} aria-label={uiText(en.fleet_lead_start) + ': ' + folderName(project.folder)} onClick={() => void act(async () => {
      if (!project.phase) return next();
      const reply = await window.orbit.fleetLeadClosing(project.number);
      if (!reply.ok) return reply;
      if (!reply.value.copies.length) return next(reply.value.run);
      setClosing(reply.value);
      return reply;
    })}>{uiText(en.fleet_lead_start)}</button></div>
  </details>;
}

/** Every project of one goal. Only one works at a time, and each keeps its own approval and branch. */
function Projects({ set, run, act, busy }: { set: LeadSetView; run: LeadRunView; act: Act; busy: boolean }) {
  const id = useId(), quiet = !leadActive(run.phase) && run.check?.state !== 'running', paid = leadPaid(run);
  return <section className="fleet-lead-checks" aria-labelledby={id}>
    <h3 id={id}>{uiText(en.fleet_lead_projects)}</h3>
    <p className="fleet-note">{uiText(en.fleet_lead_projects_each)}{paid && ' ' + uiText(en.fleet_lead_projects_spent, spent(set.spentMicros), usd(set.capMicros))}</p>
    {paid && <SpendMeter spent={set.spentMicros} cap={set.capMicros}/>}
    <ol className="fleet-lead-projects">{set.projects.map(project => <li key={project.number} aria-current={project.current}>
      <strong><bdi>{folderName(project.folder)}</bdi></strong>
      <span className="fleet-folder-path">{project.folder}</span>
      {project.part && <span className="fleet-note"><bdi>{plain(project.part)}</bdi></span>}
      <span>{uiText(project.undone ? en.fleet_lead_undone : project.phase ? phases[project.phase] : en.fleet_lead_task_waiting)}{project.branch && <> <code>{project.branch}</code></>}</span>
      {!project.current && project.problem && <span className="error">{project.problem}</span>}
      {project.phase && !project.current && <div className="fleet-row-actions"><button type="button" className="secondary" disabled={busy || !quiet} aria-label={uiText(en.fleet_lead_projects_show) + ': ' + folderName(project.folder)}
        onClick={() => void act(() => window.orbit.fleetLeadShow(project.number))}>{uiText(en.fleet_lead_projects_show)}</button></div>}
      {quiet && (!project.phase || project.phase === 'failed' || project.phase === 'stopped') && <NextProject key={(project.phase ?? '') + set.capMicros} set={set} project={project} paid={paid} act={act} busy={busy}/>}
    </li>)}</ol>
  </section>;
}

/** Pagoda has no price for this model and its provider doesn't report one, so the cap needs the owner's. */
const unpriced = ({ provider, model }: LeadModel) => !isLocalProvider(provider) && provider !== 'openrouter' && Boolean(model.trim()) && !standardPrice(provider, model.trim());

function RateFields({ use, change }: { use: LeadModel; change(rate: LeadPrice): void }) {
  const rate = use.rate ?? { input: NaN, output: NaN };
  const field = (name: keyof LeadPrice, label: string) => <label>{label}<input type="number" min="0" max={maxLeadRate} step="any" required value={Number.isNaN(rate[name]) ? '' : rate[name]}
    onChange={event => change({ ...rate, [name]: event.target.value.trim() ? Number(event.target.value) : NaN })}/></label>;
  return <div className="fleet-lead-rate">
    <p className="fleet-note">{uiText(en.fleet_lead_rate_help)}</p>
    {field('input', uiText(en.fleet_lead_rate_input, plain(use.model)))}
    {field('output', uiText(en.fleet_lead_rate_output, plain(use.model)))}
  </div>;
}

/** Totals from earlier runs, so the owner can see what the lead sees. */
function Scores({ scores, act, busy }: { scores: LeadScore[]; act: Act; busy: boolean }) {
  const each = (item: LeadScore, value: string) => item.accepted ? value : '–';
  return <details className="fleet-options fleet-lead-scores">
    <summary>{uiText(en.fleet_lead_scores)}<span>{scores.length}</span></summary>
    <Note className="fleet-note">{uiText(en.fleet_lead_scores_help, leadLimits.scoreFrom)}</Note>
    <div className="table-wrap" tabIndex={0} role="region" aria-label={uiText(en.fleet_lead_scores)}><table>
      <thead><tr>{([en.model, en.fleet_lead_scores_role, en.fleet_lead_scores_accepted, en.fleet_lead_scores_races, en.fleet_lead_scores_cost, en.fleet_lead_scores_time] as const).map(name => <th key={name} scope="col">{uiText(name)}</th>)}</tr></thead>
      <tbody>{[...scores].sort((a, b) => a.role.localeCompare(b.role) || b.accepted - a.accepted).map((item, index) => <tr key={index}>
        <th scope="row"><bdi>{modelName(item)}</bdi></th><td>{uiText(roles[item.role])}</td>
        <td>{uiText(en.fleet_lead_scores_of, item.accepted, item.accepted + item.failed)}</td>
        <td>{item.races ? uiText(en.fleet_lead_scores_of, item.wins, item.races) : '–'}</td>
        <td>{each(item, isLocalProvider(item.provider) && !item.unknown ? uiText(en.fleet_lead_cost_free) : (item.unknown ? '≥ ' : '') + 'US$' + (item.spentMicros / Math.max(1, item.accepted) / 1_000_000).toFixed(3))}</td>
        <td>{each(item, time(item.ms / Math.max(1, item.accepted)))}</td>
      </tr>)}</tbody>
    </table></div>
    <div className="fleet-row-actions"><button type="button" className="secondary" disabled={busy} onClick={() => void act(() => window.orbit.fleetLeadForgetScores())}>{uiText(en.fleet_lead_scores_reset)}</button></div>
  </details>;
}

/** What goes and what stays, before a run with unfinished or rejected work is cleared. */
export function ClosingQuestion({ closing, busy, cancel, confirm }: { closing: LeadClosing; busy: boolean; cancel: () => void; confirm: () => void }) {
  const list = (rows: LeadClosing['copies']) => <ul>{rows.map(copy => <li key={copy.commit ?? copy.root}>
      {copy.folder && <div className="fleet-folder-path">{copy.folder}</div>}
      {copy.task}. <bdi>{plain(copy.name)}</bdi> · {copy.commit ? <bdi>{plain(copy.model ?? '')}</bdi> : uiText(taskStates[copy.state])}
      <div className="fleet-folder-path"><code>{copy.commit ? 'git branch kept-' + copy.commit.slice(0, 12) + ' ' + copy.commit : copy.root}</code></div>
      {copy.files ? <ul>{copy.files.map(path => <li key={path}><code>{plain(path)}</code></li>)}{copy.more ? <li>{uiText(en.fleet_lead_closing_more, copy.more)}</li> : null}</ul>
        : <p>{uiText(copy.commit ? en.fleet_lead_closing_version_unread : en.fleet_lead_closing_unread)}</p>}
    </li>)}</ul>;
  const copies = closing.copies.filter(copy => !copy.commit), versions = closing.copies.filter(copy => copy.commit);
  return <div className="fleet-warning" role="group" aria-label={uiText(copies.length ? en.fleet_lead_closing : en.fleet_lead_closing_versions)}>
    {copies.length > 0 && <><p>{uiText(en.fleet_lead_closing)}</p>{list(copies)}</>}
    {versions.length > 0 && <><p>{uiText(en.fleet_lead_closing_versions)} {uiText(en.fleet_lead_closing_keep)}</p>{list(versions)}</>}
    <p>{closing.branch ? <>{uiText(en.fleet_lead_closing_stays)} <code>{closing.branch}</code></> : uiText(en.fleet_lead_closing_no_branch)}</p>
    {closing.others && <><p>{uiText(en.fleet_lead_projects_stay)}</p><ul>{closing.others.map(item => <li key={item.folder}><span className="fleet-folder-path">{item.folder}</span> <code>{item.branch}</code></li>)}</ul></>}
    <div className="fleet-row-actions">
      <button className="secondary" autoFocus disabled={busy} onClick={cancel}>{uiText(en.cancel)}</button>
      <button className="secondary" disabled={busy} onClick={confirm}>{uiText(copies.length ? en.fleet_lead_closing_delete : en.fleet_lead_closing_anyway)}</button>
    </div>
  </div>;
}

/** Clearing a run asks first when it would delete work. */
function ClearRun({ run, all, act, busy }: { run: LeadRunView; all: boolean; act: Act; busy: boolean }) {
  const [closing, setClosing] = useState<LeadClosing>();
  const dismiss = () => window.orbit.fleetLeadAct('dismiss', run.id);
  if (closing) return <ClosingQuestion closing={closing} busy={busy} cancel={() => setClosing(undefined)}
    confirm={() => void act(dismiss).then(() => setClosing(undefined))}/>;
  return <button className="secondary" disabled={busy} onClick={() => void act(async () => {
    const reply = await window.orbit.fleetLeadClosing();
    if (!reply.ok) return reply;
    if (!reply.value.copies.length) return dismiss();
    setClosing(reply.value);
    return reply;
  })}>{uiText(all ? en.fleet_lead_projects_clear : en.fleet_lead_new)}</button>;
}

/** One readable file about this run. Nothing is written before the owner picks a place for it. */
function SaveRecord({ run }: { run: LeadRunView }) {
  const [state, setState] = useState<'saving' | 'saved' | { problem: string }>();
  const save = async () => {
    setState('saving');
    try {
      const place = await window.orbit.proposeSave(runRecord(run), 'run-record');
      if (!place.ok) return setState({ problem: place.error });
      if (!place.value) return setState(undefined);
      const reply = await window.orbit.decideSave(place.value.id, true);
      setState(reply.ok ? 'saved' : { problem: reply.error });
    } catch { setState({ problem: uiText(en.fleet_lead_record_problem) }); }
  };
  return <div className="fleet-lead-record">
    <button className="secondary" disabled={state === 'saving'} onClick={() => void save()}>{uiText(en.fleet_lead_record_save)}</button>
    {state === 'saved' ? <p className="fleet-note" role="status">{uiText(en.fleet_lead_record_saved)}</p> : <Note className="fleet-note">{uiText(en.fleet_lead_record_help)}</Note>}
    {typeof state === 'object' && <p className="error" role="alert">{state.problem}</p>}
  </div>;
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
    <div className="section-label"><div>
      <h2 id={title}>{uiText(en.fleet_lead_title)}</h2><p>{uiText(en.fleet_lead_help)}</p>
    </div></div>
    {problem && <p className="error" role="alert">{translatedIssue(problem)}</p>}
    {!run ? <><StartForm keys={keys} act={act} busy={blocked} full={Boolean(status?.full)} picks={status?.picks}/>
      {status?.scores && <Scores scores={status.scores} act={act} busy={blocked}/>}</> : <>
      <div className="fleet-plan-summary">
        <strong><bdi>{run.goal}</bdi></strong>
        <span className="fleet-folder-path">{run.folder}</span>
        <p role="status">{uiText(run.phase === 'running' && run.whole?.state === 'asked' ? en.fleet_lead_whole_asked : phaseText(run))}</p>
        {run.problem && <p className="error">{run.problem}</p>}
        <p className="fleet-note">{presets[run.provider].label} · {modelName(run)}{!leadPaid(run) ? ' · ' + uiText(en.fleet_lead_free)
          : ' · ' + uiText(run.unknownMicros ? en.fleet_lead_counted_of_cap : en.fleet_spent_of_cap, spent(run.spentMicros), usd(run.capMicros), spent(run.unknownMicros ?? 0)) + (leadCostOpen(run) ? ' · ' + uiText(en.fleet_lead_cost_open) : '')} · {uiText(en.fleet_lead_limits, run.parallel, run.turns, run.minutes)}</p>
        {leadPaid(run) && <SpendMeter spent={run.spentMicros} cap={run.capMicros}/>}
        <p className="fleet-note">{uiText(en.fleet_lead_from)} <code>{run.commit.slice(0, 12)}</code></p>
        {run.autoChecks && <p className="fleet-note"><bdi>{uiText(en.fleet_lead_auto_on, run.autoChecks.map(plain).join(', '))}</bdi></p>}
      </div>
      {status?.set && <Projects set={status.set} run={run} act={act} busy={blocked}/>}
      {run.tasks.length > 0 && <Tasks run={run} act={act} busy={blocked}/>}
      <Guidance run={run}/>
      {(run.phase === 'running' || run.phase === 'interrupted') && <Steer key={run.id + ' steer'} run={run} act={act} busy={blocked}/>}
      {run.phase === 'plan-review' && <PlanDecision key={run.revision} run={run} act={act} busy={blocked}/>}
      {run.phase === 'ready' && <Apply key={run.id} run={run} act={act} busy={blocked}/>}
      <Published run={run}/>
      {run.phase === 'ready' && <PullRequest key={run.id + ' pull'} run={run} act={act} busy={blocked}/>}
      {run.phase === 'applied' && <Undo key={run.id} run={run} act={act} busy={blocked}/>}
      {run.phase === 'stopped' && run.branch && <p>{uiText(en.fleet_lead_partial)} <code>{run.branch}</code></p>}
      {[false, true].map(idle => [idle, run.unfinished?.filter(item => Boolean(item.idle) === idle) ?? []] as const).map(([idle, list]) => list.length > 0 && <div key={String(idle)} role="note">
        <p>{uiText(idle ? en.fleet_lead_paid_before : list.some(item => item.kind === 'plan') ? en.fleet_lead_unfinished_plan : run.phase === 'interrupted' ? en.fleet_lead_unfinished : en.fleet_lead_unfinished_retry)}</p>
        <ul>{list.map(({ paid, ...item }, index) => <li key={index}>{uiText(costKinds[item.kind])}{item.task ? ' · ' + uiText(en.task_724742, item.task) : ''} · {presets[item.provider].label} · <bdi>{modelName(item)}</bdi>
          {paid && ' · ' + (paid.micros ? uiText(en.fleet_lead_paid_amount, leadSpentUp(paid.micros)) + (paid.unknown ? ' · ' + uiText(en.fleet_lead_cost_open) : '') : uiText(en.fleet_lead_paid_unknown))}</li>)}</ul>
      </div>)}
      {run.phase === 'interrupted' && <RunAccess run={run}/>}
      {run.canRetry && <Retry key={run.id + ' retry'} run={run} act={act} busy={blocked}/>}
      <div className="fleet-row-actions">
        {run.phase === 'interrupted' && <button className="primary" disabled={blocked} onClick={() => void act(() => window.orbit.fleetLeadAct('continue', run.unfinished && 'may-bill-again'))}>{uiText(en.fleet_lead_continue)}</button>}
        {/* Stop stays available while another request is pending or the last refresh failed. */}
        {leadActive(run.phase) && run.phase !== 'plan-review' && <button className="secondary" onClick={() => void act(() => window.orbit.fleetLeadAct('stop'))}>{uiText(en.stop_plan)}</button>}
        {!leadActive(run.phase) && <ClearRun key={run.id + run.phase} run={run} all={Boolean(status?.set)} act={act} busy={blocked}/>}
      </div>
      <RunCost run={run}/>
      <SaveRecord run={run}/>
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
  const toggle = useRef<HTMLInputElement>(null);
  useEffect(() => warning ? () => toggle.current?.focus() : undefined, [warning]);
  useEffect(() => {
    let current = true;
    const load = () => void window.orbit.fleetSnapshot().then(reply => { if (current && reply.ok) setOn(Boolean(reply.value.lead?.full)); }).catch(() => undefined);
    load();
    const stop = window.orbit.onSettingsAgent(load);
    return () => { current = false; stop(); };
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
    <div className="section-label"><div><h2 id="settings-autonomy">{uiText(en.fleet_autonomy_title)}</h2>
      <p>{uiText(en.fleet_autonomy_help)}</p></div></div>
    <label className="checkbox"><input type="checkbox" ref={toggle} checked={Boolean(on)} disabled={busy || on === undefined} onChange={event => {
      if (event.target.checked) { setRead(false); setWarning(true); } else void set(false);
    }}/>{uiText(en.fleet_autonomy_toggle)}</label>
    {on && <strong className="fleet-autonomy-badge">{uiText(en.fleet_autonomy_badge)}</strong>}
    {problem && <p className="error" role="alert">{translatedIssue(problem)}</p>}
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
          <p>{uiText(en.fleet_autonomy_warning_limits)} {uiText(en.fleet_autonomy_warning_yours)}</p>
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
