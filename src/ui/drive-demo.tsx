import * as en from './locales/en';
import { message as uiText } from './locale';
import { useRef, useState } from 'react';
import type { DriveDemo, DriveDemoChoice } from '../drive-types';

const examples = {
  navigation: 'Point at Plus in Calculator',
  change: 'Review Save in a sample editor',
  refused: 'Try a blocked window',
} satisfies Record<DriveDemoChoice, string>;

export function DriveDemoPanel() {
  const [example, setExample] = useState<DriveDemoChoice>('navigation');
  const [trial, setTrial] = useState<DriveDemo>();
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const turn = useRef(0);

  async function show() {
    const id = ++turn.current;
    setBusy(true);
    setStatus(uiText(en.drive_checking_demo));
    setTrial(undefined);
    try {
      const result = await window.orbit.driveDemo(example);
      if (id !== turn.current) return;
      if (!result.ok) setStatus(result.error);
      else { setTrial(result.value); setStatus(uiText(en.drive_demo_complete_no_input)); }
    } catch {
      if (id === turn.current) setStatus(uiText(en.drive_demo_failed));
    } finally { if (id === turn.current) setBusy(false); }
  }

  return <details className="quick-settings" onToggle={event => {
    if (!event.currentTarget.open) { turn.current++; setStatus(''); setBusy(false); setTrial(undefined); }
  }}>
    <summary>{uiText(en.try_drive_without_sharing_your_screen)}</summary>
    <p className="muted">{uiText(en.these_are_sample_windows_no_model_screen_capture_microphone)}</p>
    <label>{uiText(en.demo_example)}<select value={example} disabled={busy} onChange={event => {
      setExample(event.target.value as DriveDemoChoice);
      setTrial(undefined);
      setStatus('');
    }}>
      {Object.entries(examples).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
    </select></label>
    <div className="form-actions"><button type="button" className="secondary" disabled={busy}
      onClick={() => void show()}>{uiText(en.run_demo)}</button></div>
    {trial && <dl className="form-grid" aria-label={uiText(en.demo_result)}>
      <div><dt>{uiText(en.window)}</dt><dd>{trial.window}</dd></div>
      <div><dt>{uiText(en.request)}</dt><dd>{trial.request}</dd></div>
      <div><dt>{uiText(en.would_happen)}</dt><dd>{trial.proposed ? trial.asks
        ? trial.proposed + ' waits for your F8 approval in a live session.'
        : 'Drive points out ' + trial.proposed + '. You click it in Guide.'
        : uiText(en.drive_refuses_this_window_without_reading_its_controls)}</dd></div>
      <div><dt>{uiText(en.did_happen)}</dt><dd>{uiText(en.preview_only)}</dd></div>
    </dl>}
    {status && <p className="muted" role="status">{status}</p>}
  </details>;
}
