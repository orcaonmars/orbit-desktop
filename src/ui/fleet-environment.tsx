import * as en from './locales/en';
import { useEffect, useId, useState } from 'react';
import { environmentLimits, type FleetEnvironment, type FleetTask } from '../fleet-types';
import { message as uiText, translatedIssue } from './locale';
import { Note } from './text';

const rows = (text: string) => text.split('\n').map(line => line.trim()).filter(Boolean);
/** NAME=value lines as the owner typed them. A line that isn't one gives nothing, so it can't be lost without a word. */
export function readVariables(text: string): Record<string, string> | undefined {
  const pairs = rows(text).map(line => [line.slice(0, line.indexOf('=')).trim(), line.slice(line.indexOf('=') + 1).trim()] as const);
  if (rows(text).some(line => line.indexOf('=') < 1) || new Set(pairs.map(([name]) => name.toUpperCase())).size !== pairs.length) return;
  return Object.fromEntries(pairs);
}
const count = (item: FleetEnvironment) => item.setup.length + item.services.length + Object.keys(item.variables).length;

/** Setup, variables and services for every separate copy of one project. */
export function ProjectEnvironment({ folder }: { folder: string }) {
  const [saved, setSaved] = useState<FleetEnvironment>();
  const [setup, setSetup] = useState(''), [variables, setVariables] = useState(''), [services, setServices] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ problem?: string; text?: string }>({});
  const values = useId(), lasting = useId();
  const show = (item: FleetEnvironment) => {
    setSaved(item);
    setSetup(item.setup.join('\n'));
    setVariables(Object.entries(item.variables).map(([name, value]) => name + '=' + value).join('\n'));
    setServices(item.services.join('\n'));
  };
  useEffect(() => {
    let current = true;
    setSaved(undefined);
    setNote({});
    void window.orbit.fleetEnvironment?.(folder).then(reply => { if (!current) return; if (reply.ok) show(reply.value); else setNote({ problem: reply.error }); }).catch(() => {});
    return () => { current = false; };
  }, [folder]);
  async function save() {
    const list = readVariables(variables);
    if (!list) return setNote({ problem: uiText(en.fleet_env_variables_problem) });
    setBusy(true);
    try {
      const reply = await window.orbit.fleetSaveEnvironment(folder, { setup: rows(setup), variables: list, services: rows(services) });
      if (!reply.ok) setNote({ problem: reply.error });
      else if (!reply.value) setNote({ text: uiText(en.fleet_env_not_saved) });
      else { show(reply.value); setNote({ text: uiText(en.fleet_env_saved) }); }
    } catch { setNote({ problem: uiText(en.l10n_orbit_could_not_confirm_the_change_check_fleet_b) }); }
    finally { setBusy(false); }
  }
  return <details className="fleet-wide fleet-options">
    <summary>{uiText(en.fleet_env_title)}<span>{(saved && count(saved)) || ''}</span></summary>
    <div className="fleet-form">
      <div className="fleet-wide"><Note className="fleet-note">{uiText(en.fleet_env_help)}</Note></div>
      <label className="fleet-wide">{uiText(en.fleet_env_setup)}<textarea rows={3} spellCheck={false} value={setup} disabled={!saved} onChange={event => setSetup(event.target.value)}/></label>
      <label className="fleet-wide">{uiText(en.fleet_env_variables)}<textarea rows={3} spellCheck={false} value={variables} disabled={!saved} aria-describedby={values} onChange={event => setVariables(event.target.value)}/></label>
      <p className="fleet-note fleet-wide" id={values}>{uiText(en.fleet_env_variables_help)}</p>
      <label className="fleet-wide">{uiText(en.fleet_env_services)}<textarea rows={2} spellCheck={false} value={services} disabled={!saved} aria-describedby={lasting} onChange={event => setServices(event.target.value)}/></label>
      <p className="fleet-note fleet-wide" id={lasting}>{uiText(en.fleet_env_services_help, environmentLimits.services)}</p>
      {note.problem && <p className="error fleet-wide" role="alert">{translatedIssue(note.problem)}</p>}
      {note.text && <p className="fleet-note fleet-wide" role="status">{note.text}</p>}
      <div className="fleet-row-actions fleet-wide"><button type="button" className="secondary" disabled={busy || !saved} onClick={() => void save()}>{uiText(en.fleet_env_save)}</button></div>
    </div>
  </details>;
}

/** What Pagoda started for a task by itself, and why a setup failed. */
export function TaskEnvironment({ task }: { task: Pick<FleetTask, 'environment'> }) {
  const { setup, output, services } = task.environment ?? {};
  if (setup !== 'running' && setup !== 'failed' && !services?.length) return null;
  return <div className="fleet-folder-note">
    {setup === 'running' && <p role="status">{uiText(en.fleet_env_running)}</p>}
    {setup === 'failed' && output && <details><summary>{uiText(en.fleet_env_output)}</summary><pre>{output}</pre></details>}
    {services && services.length > 0 && <ul aria-label={uiText(en.fleet_env_services_list)}>{services.map((item, index) => <li key={index}>
      <code>{item.command}</code> {item.state === 'running' ? uiText(en.fleet_env_service_running) : item.exitCode === undefined ? uiText(en.fleet_env_service_ended) : uiText(en.fleet_env_service_exit, item.exitCode)}
      {item.output && <details><summary>{uiText(en.fleet_env_output)}</summary><pre>{item.output}</pre></details>}
    </li>)}</ul>}
  </div>;
}
