import * as en from './locales/en';
import { message as uiText } from './locale';
import { useRef, useState } from 'react';
import type { DriveDemo, DriveDemoChoice } from '../drive-types';

const examples = {
  navigation: en.demo_guide_calculator,
  change: en.demo_review_editor,
  refused: en.demo_refused_window,
} as const satisfies Record<DriveDemoChoice, string>;

const sampleLabels = [en.demo_window_calculator, en.demo_window_editor, en.demo_window_system, en.demo_request_save, en.demo_request_plus, en.demo_request_window, en.demo_label_plus, en.save] as const;
export function localizedDemoLabel(label: string): string {
  const sample = sampleLabels.find(value => value === label);
  return sample ? uiText(sample) : label;
}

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
      {Object.entries(examples).map(([key, title]) => <option key={key} value={key}>{uiText(title)}</option>)}
    </select></label>
    <div className="form-actions"><button type="button" className="secondary" disabled={busy}
      onClick={() => void show()}>{uiText(en.run_demo)}</button></div>
    {trial && <dl className="form-grid" aria-label={uiText(en.demo_result)}>
      <div><dt>{uiText(en.window)}</dt><dd>{localizedDemoLabel(trial.window)}</dd></div>
      <div><dt>{uiText(en.request)}</dt><dd>{localizedDemoLabel(trial.request)}</dd></div>
      <div><dt>{uiText(en.would_happen)}</dt><dd>{trial.proposed ? trial.asks
        ? uiText(en.demo_live_requires_approval, localizedDemoLabel(trial.proposed))
        : uiText(en.demo_guide_points_only, localizedDemoLabel(trial.proposed))
        : uiText(en.drive_refuses_this_window_without_reading_its_controls)}</dd></div>
      <div><dt>{uiText(en.did_happen)}</dt><dd>{uiText(en.preview_only)}</dd></div>
    </dl>}
    {status && <p className="muted" role="status">{status}</p>}
  </details>;
}
