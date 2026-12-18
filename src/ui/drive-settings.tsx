import { useEffect, useState } from 'react';
import type { DriveAppNote, DriveApps, DriveDraft, DriveLauncherOptions, DriveRequest, DriveSetup, DriveTiming } from '../drive-types';
import type { Connection } from '../shared';
import { Icon } from './visuals';
import { TalkButton } from './drive-voice';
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
    <label>Only these apps<textarea rows={3} value={only} spellCheck={false} placeholder="Any app"
      aria-describedby="drive-apps-note" onChange={event => setOnly(event.target.value)} onBlur={() => void save()}/></label>
    <label>Never these apps<textarea rows={3} value={never} spellCheck={false} placeholder="Outlook"
      aria-describedby="drive-apps-note" onChange={event => setNever(event.target.value)} onBlur={() => void save()}/></label>
    <p id="drive-apps-note" className="muted wide">One app per line, by name or program file, such as Notepad or chrome.exe.
      Leave the first box empty to allow any app. Terminals, sign-in and permission prompts, password managers, remote
      desktops and Orbit itself are always refused.</p>
    {notice && <p className="muted wide" role="status">{notice}</p>}
  </div>;
}

export function DriveSettings({ connection, apps, onApps, tasks, onTasks, notes, onNotes, drafts, onDrafts, launcherOptions, onLauncher }: { connection?: Connection; apps?: DriveApps;
  onApps: (apps: DriveApps) => void; tasks?: boolean; onTasks?: (value: boolean) => void;
  notes?: DriveAppNote[]; onNotes?: (notes: DriveAppNote[]) => void;
  drafts?: DriveDraft[]; onDrafts?: (values: DriveDraft[]) => void;
  launcherOptions?: DriveLauncherOptions; onLauncher?: (value: DriveLauncherOptions) => void }) {
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [timing, setTiming] = useState<DriveTiming>();
  const [mode, setMode] = useState<DriveRequest['mode']>('dry');
  const [vision, setVision] = useState(false);
  const [speakGuide, setSpeakGuide] = useState(false);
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
    if (!value) setGoal('');
    setVision(false);
    setSpeakGuide(false);
    setNoteConsent('');
    setSpeaking(false);
  }

  async function start() {
    setBusy(true);
    setTiming(undefined);
    setNotice('Screen session active. Move to pause or press Esc twice to stop.');
    try {
      setSpeakGuide(false);
      setNoteConsent('');
      const result = await window.orbit.driveRun({ mode, goal: goal.trim(), vision: mode === 'semantic' ? false : vision, ...(mode !== 'semantic' && useNotes && { useNotes: true }), ...(mode === 'guide' && speakGuide && { speakGuide: true }) });
      setNotice(result.ok ? result.value : result.error);
      if (result.ok) {
        const elapsed = await window.orbit.driveTiming();
        if (elapsed.ok) setTiming(elapsed.value);
      }
    } finally { setBusy(false); }
  }

  return <section className="setting-card" aria-labelledby="drive-title">
    <div className="section-label"><span className="section-icon"><Icon name="desktop"/></span>
      <div><h2 id="drive-title" tabIndex={-1}>Drive for Windows</h2><p>Plan a step or control the app directly behind Orbit.</p></div>
    </div>
    <DriveDemoPanel/>
    <DriveSetupPanel revision={connectionRevision} onChange={(value, revision) => setSetup({ value, revision })}/>
    <DriveLauncherPanel value={launcherOptions} onSaved={onLauncher}/>
    <DriveDraftsPanel values={drafts} draft={goal} busy={busy || speaking} onSaved={onDrafts} onLoad={text => {
      setMode('dry');
      setVision(false);
      setSpeakGuide(false);
      setNoteConsent('');
      setGoal(text);
      setNotice('Loaded as a dry run. Review the request before starting.');
    }}/>
    <DriveAppLists apps={apps} onSaved={onApps}/>
    <DriveNotesEditor notes={notes} onSaved={onNotes}/>
    <label className="checkbox"><input type="checkbox" checked={Boolean(tasks)} aria-describedby="drive-tasks-note" onChange={event => {
      const value = event.target.checked;
      void window.orbit.driveTasks(value).then(result => result.ok ? onTasks?.(value) : setNotice(result.error));
    }}/> Let tasks use Drive</label>
    <p id="drive-tasks-note" className="muted">In Act, the model can ask to control the app behind Orbit for one short goal.
      Tasks preview by default. Confirm each request in Orbit and each click or keystroke with F8 on the PC.</p>
    <label className="checkbox"><input type="checkbox" role="switch" checked={enabled}
      onChange={event => void toggle(event.target.checked)}/> Enable Drive until I leave Settings</label>
    {enabled && <>
      <p className="muted">Open the app you want directly behind Orbit. Start minimizes Orbit.
        {mode === 'semantic' ? ' Pointer-free checks the named control locally. No model or image is used.'
          : ' Your request and the window’s numbered controls (never their contents) go to '
            + (connection ? connection.name + ' · ' + connection.model : 'the selected model') + '.'}
        {' '}Never include passwords or private information.</p>
      {mode !== 'semantic' && recipient && <p className="muted">Request destination: <strong>{recipient}</strong></p>}
      <div className="form-grid">
        <label>Mode<select disabled={busy} value={mode} onChange={event => setMode(event.target.value as DriveRequest['mode'])}>
          <option value="dry">Dry-run</option><option value="guide">Guide</option><option value="ask">Ask each step</option><option value="drive">Drive</option>
          <option value="semantic">Pointer-free</option>
        </select></label>
        <label className="wide">What should Drive do?<input disabled={busy} value={goal} autoComplete="off" spellCheck={false}
          maxLength={240} placeholder="Click plus" onChange={event => setGoal(event.target.value)}/></label>
      </div>
      {!busy && <TalkButton connection={connection} setGoal={setGoal} setActive={setSpeaking}/>}
      {mode !== 'semantic' && Boolean(notes?.length) && <label className="checkbox"><input type="checkbox" checked={useNotes} disabled={busy}
        onChange={event => setNoteConsent(event.target.checked ? notesScope : '')}/> Share the matching app note for this request</label>}
      {mode !== 'semantic' && <label className="checkbox"><input type="checkbox" checked={vision} disabled={busy}
        onChange={event => setVision(event.target.checked)}/> Include changed, masked images for a vision model</label>}
      {mode === 'guide' && <label className="checkbox"><input type="checkbox" checked={speakGuide} disabled={busy}
        onChange={event => setSpeakGuide(event.target.checked)}/> Read the Guide marks aloud on this PC</label>}
      <p className="muted">{mode === 'dry' ? 'Preview one step without sending input.'
        : mode === 'guide' ? 'Mark up to three controls in order. You do the clicking.'
        : mode === 'semantic' ? 'Name a visible navigation button or tab, such as “Click Back”. F8 uses it without moving the pointer.'
        : mode === 'ask' ? 'Press F8 to confirm each step.' : 'Drive can scroll or follow a simple click you name. Confirm each planned step with F8 or reject it in the corner.'}
        {' '}Move to pause. Press Esc twice to stop. Sessions end after 12 steps or two minutes.</p>
      <div className="form-actions">
        {busy ? <button className="secondary" onClick={() => void window.orbit.driveStop()}>Stop Drive</button>
          : <button className="primary" disabled={speaking || !goal.trim() || (mode !== 'semantic' && !connection?.model)} onClick={() => void start()}>
            {mode === 'dry' ? 'Start dry-run' : mode === 'guide' ? 'Show me where' : mode === 'ask' ? 'Start with approvals' : mode === 'semantic' ? 'Review one control' : 'Start Drive'}</button>}
      </div>
    </>}
    {notice && <p className="muted" role="status">{notice}</p>}
    {timing && <DriveTimingPanel timing={timing}/>}
  </section>;
}
