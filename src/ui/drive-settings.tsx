import * as en from './locales/en';
import { message as uiText } from './locale';
import { rich } from './text';
import { useEffect, useState } from 'react';
import DriveRow, { DriveWarning } from './drive-row';
import type { DriveAction, DriveAppNote, DriveApps, DriveDraft, DriveGrant, DriveLauncherOptions, DriveRequest, DriveSetup, DriveTiming } from '../drive-types';
import type { Connection } from '../shared';
import { Advanced } from './advanced';
import { TalkButton } from './drive-voice';
import { FullAutoHint, FullAutoSwitch } from './drive-full-auto';
import { DriveDemoPanel } from './drive-demo';
import { DriveSetupPanel } from './drive-setup';
import { DriveLauncherPanel } from './drive-launcher';
import { DriveTimingPanel } from './drive-timing';
import { DriveNotesEditor } from './drive-notes';
import { DriveDraftsPanel } from './drive-drafts';

const lines = (list: readonly string[] | undefined) => (list ?? []).join('\n');

/** The two app lists Drive checks before it reads a window. Saved when a box loses focus. */
export function DriveAppLists({ apps, onSaved }: { apps?: DriveApps; onSaved: (apps: DriveApps) => void }) {
  const [only, setOnly] = useState(lines(apps?.only));
  const [never, setNever] = useState(lines(apps?.never));
  const [notice, setNotice] = useState('');
  async function save() {
    const result = await window.orbit.driveApps({ only: only.split('\n'), never: never.split('\n') });
    if (!result.ok) { setNotice(result.error); return; }
    setOnly(lines(result.value.only));
    setNever(lines(result.value.never));
    setNotice('');
    onSaved(result.value);
  }
  return <div className="form-grid drive-apps">
    <label>{uiText(en.only_these_apps)}<textarea rows={3} value={only} spellCheck={false} placeholder={uiText(en.any_app)}
      aria-describedby="drive-apps-note drive-apps-refused" onChange={event => setOnly(event.target.value)} onBlur={() => void save()}/></label>
    <label>{uiText(en.never_these_apps)}<textarea rows={3} value={never} spellCheck={false} placeholder={uiText(en.outlook)}
      aria-describedby="drive-apps-note drive-apps-refused" onChange={event => setNever(event.target.value)} onBlur={() => void save()}/></label>
    <p id="drive-apps-note" className="muted wide">{uiText(en.one_app_per_line_by_name_or_program_file)}</p>
    <p id="drive-apps-refused" className="muted wide">{uiText(en.drive_apps_refused)}</p>
    {notice && <p className="muted wide" role="status">{notice}</p>}
  </div>;
}

/** Apps the owner allowed for two hours. `turn` changes after each session, which may have added one. */
export function DriveAllowedApps({ turn }: { turn: number }) {
  const [grants, setGrants] = useState<DriveGrant[]>([]);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let active = true;
    const load = () => void window.orbit.driveAllowed().then(result => { if (active && result.ok) setGrants(result.value); });
    load();
    const timer = window.setInterval(load, 60_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [turn]);
  async function remove(item: DriveGrant) {
    const result = await window.orbit.driveAllowed(item.exe);
    if (result.ok) setGrants(result.value);
    setNotice(result.ok ? uiText(en.drive_asks_again, item.app) : result.error);
  }
  return <div className="drive-allowed">
    <h3 id="drive-allowed">{uiText(en.allowed_apps)}</h3>
    {grants.length ? <ul aria-labelledby="drive-allowed">
      {grants.map(item => <li key={item.exe}><span>{item.app}</span>
        <span className="muted">{uiText(en.allowed_until, new Date(item.until).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }))}</span>
        <button type="button" className="secondary" aria-label={uiText(en.flow_copy_27, item.app)} onClick={() => void remove(item)}>{uiText(en.remove)}</button>
      </li>)}
    </ul> : <p className="muted">{uiText(en.drive_asks_before_each_app)}</p>}
    {notice && <p className="muted" role="status">{notice}</p>}
  </div>;
}

export function DriveSettings({ connection, apps, onApps, tasks, onTasks, notes, onNotes, drafts, onDrafts, launcherOptions, onLauncher }: { connection?: Connection; apps?: DriveApps;
  onApps: (apps: DriveApps) => void; tasks?: boolean; onTasks?: (value: boolean) => void;
  notes?: DriveAppNote[]; onNotes?: (notes: DriveAppNote[]) => void;
  drafts?: DriveDraft[]; onDrafts?: (values: DriveDraft[]) => void;
  launcherOptions?: DriveLauncherOptions; onLauncher?: (value: DriveLauncherOptions) => void }) {
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [turn, setTurn] = useState(0);
  const [notice, setNotice] = useState('');
  const [timing, setTiming] = useState<DriveTiming>();
  const [{ actions, instructed }, setActions] = useState<{ actions: DriveAction[]; instructed: boolean }>({ actions: [], instructed: false });
  const [mode, setMode] = useState<DriveRequest['mode']>('dry');
  const [fullAuto, setFullAuto] = useState(false);
  const [vision, setVision] = useState(false);
  const [speakGuide, setSpeakGuide] = useState(false);
  const [listen, setListen] = useState(false);
  const acts = mode === 'ask' || mode === 'drive' || mode === 'semantic';
  const [noteConsent, setNoteConsent] = useState('');
  const notesScope = JSON.stringify([connection?.id, connection?.kind, connection?.model, connection?.url, notes]);
  const useNotes = noteConsent === notesScope;
  const [goal, setGoal] = useState('');
  const [speaking, setSpeaking] = useState(false);
  const [setup, setSetup] = useState<{ value: DriveSetup; revision: string }>();
  const connectionRevision = JSON.stringify([connection?.id, connection?.kind, connection?.model, connection?.url, Boolean(connection?.keyMask)]);
  const recipient = setup?.revision === connectionRevision ? setup.value.recipient : undefined;

  useEffect(() => () => { void window.orbit.driveEnable(false); }, []);

  async function toggle(value: boolean) {
    const result = await window.orbit.driveEnable(value);
    setEnabled(result.ok && value);
    setNotice(result.ok ? '' : result.error);
    setMode('dry');
    setFullAuto(false);
    setListen(false);
    if (!value) setGoal('');
    setVision(false);
    setSpeakGuide(false);
    setNoteConsent('');
    setSpeaking(false);
  }

  async function start() {
    setBusy(true);
    setTiming(undefined);
    setActions({ actions: [], instructed: false });
    setNotice(uiText(en.drive_active_status));
    try {
      setSpeakGuide(false);
      setNoteConsent('');
      const result = await window.orbit.driveRun({ mode, ...(mode === 'drive' && fullAuto && { fullAuto: true as const }), goal: goal.trim(), vision: mode === 'semantic' ? false : vision, ...(mode !== 'semantic' && useNotes && { useNotes: true }), ...(acts && listen && { listen: true }), ...(mode === 'guide' && speakGuide && { speakGuide: true }) });
      setNotice(result.ok ? result.value : result.error);
      if (result.ok) {
        const did = await window.orbit.driveActions();
        if (did.ok) setActions(did.value);
        const elapsed = await window.orbit.driveTiming();
        if (elapsed.ok) setTiming(elapsed.value);
      }
    } finally { setBusy(false); setTurn(value => value + 1); }
  }

  return <section className="setting-card" aria-labelledby="drive-title">
    <div className="section-label">
      <div><h2 id="drive-title" tabIndex={-1}>{uiText(en.drive_for_windows)}</h2><p>{uiText(en.plan_a_step_or_control_the_app_directly_behind)}</p></div>
    </div>
    <DriveAppLists apps={apps} onSaved={onApps}/>
    <DriveAllowedApps turn={turn}/>
    <label className="checkbox"><input type="checkbox" checked={Boolean(tasks)} aria-describedby="drive-tasks-note" onChange={event => {
      const value = event.target.checked;
      void window.orbit.driveTasks(value).then(result => result.ok ? onTasks?.(value) : setNotice(result.error));
    }}/>{uiText(en.let_tasks_use_drive)}</label>
    <p id="drive-tasks-note" className="muted">{uiText(en.in_act_the_model_can_ask_to_control_the)}</p>
    <label className="checkbox"><input type="checkbox" role="switch" checked={enabled}
      onChange={event => void toggle(event.target.checked)}/>{uiText(en.enable_drive_until_i_leave_settings)}</label>
    {enabled && <>
      <p className="muted">{uiText(en.open_the_app_you_want_directly_behind_orbit_start)}{' '}{mode === 'semantic' ? uiText(en.pointer_free_checks_the_named_control_locally_no_model)
          : uiText(vision ? en.drive_picture_disclosure : en.drive_window_disclosure, connection ? connection.name + ' · ' + connection.model : uiText(en.drive_selected_model))}
        {' '}{uiText(en.never_include_passwords_or_private_information)}</p>
      {mode !== 'semantic' && recipient && <p className="muted">{rich(en.request_destination, <strong>{recipient}</strong>)}</p>}
      <div className="form-grid">
        <label>{uiText(en.mode)}<select disabled={busy} value={mode} onChange={event => { setFullAuto(false); setMode(event.target.value as DriveRequest['mode']); }}>
          <option value="dry">{uiText(en.dry_run)}</option><option value="guide">{uiText(en.guide)}</option><option value="ask">{uiText(en.ask_each_step)}</option><option value="drive">{uiText(en.drive)}</option>
          <option value="semantic">{uiText(en.pointer_free)}</option>
        </select></label>
        <label className="wide">{uiText(en.what_should_drive_do)}<textarea className="drive-request" rows={2} disabled={busy} value={goal} autoComplete="off" spellCheck={false}
          maxLength={1200} placeholder={uiText(en.click_plus)} onChange={event => setGoal(event.target.value.replace(/\s*[\r\n]+\s*/g, ' '))}/></label>
      </div>
      {mode === 'drive' && <FullAutoSwitch value={fullAuto} disabled={busy} change={setFullAuto}/>}
      {!busy && <TalkButton connection={connection} setGoal={setGoal} setActive={setSpeaking}/>}
      {mode !== 'semantic' && Boolean(notes?.length) && <label className="checkbox"><input type="checkbox" checked={useNotes} disabled={busy}
        onChange={event => setNoteConsent(event.target.checked ? notesScope : '')}/>{uiText(en.share_the_matching_app_note_for_this_request)}</label>}
      {mode !== 'semantic' && <>
        <label className="checkbox"><input type="checkbox" checked={vision} disabled={busy} aria-describedby="drive-picture-note"
          onChange={event => setVision(event.target.checked)}/>{uiText(en.share_a_picture_of_the_window_with_the_model)}</label>
        <p id="drive-picture-note" className="muted">{uiText(en.the_model_sees_the_window_as_it_looks)}</p>
      </>}
      {mode === 'guide' && <label className="checkbox"><input type="checkbox" checked={speakGuide} disabled={busy}
        onChange={event => setSpeakGuide(event.target.checked)}/>{uiText(en.read_the_guide_marks_aloud_on_this_pc)}</label>}
      {acts && <>
        <label className="checkbox"><input type="checkbox" checked={listen} disabled={busy} aria-describedby="drive-listen-note"
          onChange={event => setListen(event.target.checked)}/>{uiText(en.drive_listen)}</label>
        <p id="drive-listen-note" className="muted">{uiText(en.drive_listen_note)}</p>
      </>}
      <p className="muted">{mode === 'dry' ? uiText(en.preview_one_step_without_sending_input)
        : mode === 'guide' ? uiText(en.mark_up_to_three_controls_in_order_you_do)
        : mode === 'semantic' ? uiText(en.name_a_visible_navigation_button_or_tab_such_as)
        : mode === 'ask' ? uiText(en.press_f8_to_confirm_each_step) : fullAuto ? <FullAutoHint/> : uiText(en.drive_runs_safe_steps_and_counts_down)}
        {' '}{uiText(mode === 'ask' || mode === 'drive' ? en.move_to_pause_press_esc_twice_to_stop_sessions : en.move_to_pause_press_esc_twice_to_stop)}</p>
      <div className="form-actions">
        {busy ? <button className="secondary" onClick={() => void window.orbit.driveStop()}>{uiText(en.stop_drive)}</button>
          : <button className="primary" disabled={speaking || !goal.trim() || (mode !== 'semantic' && !connection?.model)} onClick={() => void start()}>
            {mode === 'dry' ? uiText(en.start_dry_run) : mode === 'guide' ? uiText(en.show_me_where) : mode === 'ask' ? uiText(en.start_with_approvals) : mode === 'semantic' ? uiText(en.review_one_control) : uiText(en.start_drive)}</button>}
      </div>
    </>}
    {notice && <p className="muted" role="status">{notice}</p>}
    {actions.length > 0 ? <DriveRow actions={actions} instructed={instructed}/> : instructed && <DriveWarning/>}
    <Advanced section={uiText(en.drive_for_windows)}>
      {timing && <DriveTimingPanel timing={timing}/>}
      <DriveDemoPanel/>
      <DriveSetupPanel revision={connectionRevision} onChange={(value, revision) => setSetup({ value, revision })}/>
      <DriveNotesEditor notes={notes} onSaved={onNotes}/>
      <DriveDraftsPanel values={drafts} enabled={enabled} draft={goal} busy={busy || speaking} onSaved={onDrafts} onLoad={text => {
        setMode('dry');
        setFullAuto(false);
        setVision(false);
        setSpeakGuide(false);
        setNoteConsent('');
        setGoal(text);
        setNotice(uiText(en.drive_draft_dry_run));
      }}/>
      <DriveLauncherPanel value={launcherOptions} onSaved={onLauncher}/>
    </Advanced>
  </section>;
}
