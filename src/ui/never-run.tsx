import * as en from './locales/en';
import { message as uiText } from './locale';
import { useId, useState } from 'react';
import { defaultStops, patternLimits, removeWord, type DefaultStop, type NeverRun } from '../never-run';
import type { Reply } from '../shared';
import { ErrorNote } from './error-note';
import { Icon } from './visuals';

const names = {
  shutdown: en.danger_shutdown, disk: en.danger_disk, outside: en.danger_outside, gitfolder: en.danger_gitfolder, force: en.danger_force,
  wipe: en.danger_wipe, registry: en.danger_registry, firewall: en.danger_firewall, service: en.danger_service, download: en.danger_download,
  encoded: en.danger_encoded, credentials: en.danger_credentials,
} as const satisfies Record<DefaultStop, string>;

/** Removing a default takes the typed word. This only saves a round trip: the main process checks it too. */
export function RemoveWarning({ name, busy, close, confirm }: { name: string; busy: boolean; close: () => void; confirm: (typed: string) => void }) {
  const [typed, setTyped] = useState('');
  const id = useId();
  return <form className="never-run-warning" role="alertdialog" aria-labelledby={id} onKeyDown={event => {
    if (event.key === 'Escape') { event.stopPropagation(); close(); }
  }} onSubmit={event => { event.preventDefault(); confirm(typed); }}>
    <p id={id} className="danger-text"><strong>{uiText(en.never_run_warning, name)}</strong></p>
    <label>{uiText(en.never_run_type, removeWord)}
      <input autoFocus value={typed} autoComplete="off" spellCheck={false} onChange={event => setTyped(event.target.value)}/></label>
    <div className="form-actions">
      <button type="button" className="secondary" onClick={close}>{uiText(en.cancel)}</button>
      <button className="danger" disabled={busy || typed !== removeWord}>{uiText(en.never_run_remove)}</button>
    </div>
  </form>;
}

/** The commands Orbit never runs. The main process keeps the list and checks the typed word again. */
export function NeverRunSettings({ rules, saved }: { rules?: NeverRun; saved: (rules: NeverRun) => void }) {
  const { patterns, off } = rules ?? { patterns: [], off: [] };
  const [pattern, setPattern] = useState('');
  const [removing, setRemoving] = useState<DefaultStop>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const id = useId();
  async function change(work: () => Promise<Reply<NeverRun>>, done?: () => void) {
    setBusy(true);
    setProblem('');
    try {
      const reply = await work();
      if (reply.ok) { saved(reply.value); done?.(); } else setProblem(reply.error);
    } catch { setProblem(uiText(en.never_run_failed)); }
    finally { setBusy(false); }
  }
  return <section className="setting-card never-run" role="group" aria-labelledby="settings-never-run">
    <div className="section-label"><span className="section-icon"><Icon name="stop"/></span><div><h2 id="settings-never-run">{uiText(en.never_run_title)}</h2>
      <p>{uiText(en.never_run_help)}</p></div></div>
    <ul className="never-run-list">
      {defaultStops.map(stop => {
        const on = !off.includes(stop);
        const name = uiText(names[stop]);
        return <li key={stop}>
          <span>{name}{!on && <strong className="danger-text"> · {uiText(en.never_run_asks)}</strong>}</span>
          {on ? <button type="button" className="secondary" disabled={busy || removing === stop} aria-label={uiText(en.never_run_remove_name, name)}
            onClick={() => { setProblem(''); setRemoving(stop); }}>{uiText(en.remove)}</button>
            : <button type="button" className="secondary" disabled={busy} aria-label={uiText(en.never_run_restore_name, name)}
              onClick={() => void change(() => window.orbit.neverRun('on', stop))}>{uiText(en.never_run_restore)}</button>}
          {removing === stop && <RemoveWarning name={name} busy={busy} close={() => setRemoving(undefined)}
            confirm={typed => void change(() => window.orbit.neverRun('off', stop, typed), () => setRemoving(undefined))}/>}
        </li>;
      })}
    </ul>
    <h3 id={id + '-own'}>{uiText(en.never_run_own)}</h3>
    <p className="muted" id={id + '-hint'}>{uiText(en.never_run_hint)}</p>
    {patterns.length > 0 && <ul className="never-run-list" aria-labelledby={id + '-own'}>
      {patterns.map(item => <li key={item}><code>{item}</code>
        <button type="button" className="secondary" disabled={busy} aria-label={uiText(en.never_run_remove_name, item)}
          onClick={() => void change(() => window.orbit.neverRun('drop', item))}>{uiText(en.remove)}</button></li>)}
    </ul>}
    <form className="never-run-add" onSubmit={event => { event.preventDefault(); void change(() => window.orbit.neverRun('add', pattern), () => setPattern('')); }}>
      <input value={pattern} maxLength={patternLimits.length} aria-label={uiText(en.never_run_pattern)} aria-describedby={id + '-hint'} placeholder="npm publish"
        autoComplete="off" spellCheck={false} onChange={event => setPattern(event.target.value)}/>
      <button className="secondary" disabled={busy || !pattern.trim()}>{uiText(en.never_run_add)}</button>
    </form>
    {problem && <ErrorNote error={problem}/>}
    <p className="muted">{uiText(en.never_run_limits)}</p>
  </section>;
}
