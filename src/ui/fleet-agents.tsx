import { useEffect, useState } from 'react';
import type { FleetAccess } from '../fleet-access';
import type { FleetAgentChoice, FleetAgentNote, FleetTask } from '../fleet-types';
import * as en from './locales/en';
import { message as uiText } from './locale';
import { rich } from './text';
import { ErrorNote } from './error-note';
import { usd } from './lead-labels';

/** Names, titles and paths come from a program or its owner. They are never rendered as markup. */
const plain = (text: string) => text.replace(/[\p{Bidi_Control}\p{Cc}]/gu, ' ');

/** The agents on this PC, looked up when the form opens. Nothing is started. */
export function useAgents(active: boolean, found: (agents: FleetAgentChoice[]) => void) {
  useEffect(() => {
    let current = true;
    if (active) void window.orbit.fleetAgents?.().then(reply => { if (current && reply.ok) found(reply.value); }).catch(() => {});
    return () => { current = false; };
  }, [active]);
}

export const AgentOptions = ({ agents }: { agents: FleetAgentChoice[] }) => <optgroup label={uiText(en.fleet_agent_group)}>
  {agents.map(agent => <option key={agent.id} value={'agent:' + agent.id} disabled={!agent.found}>{agent.found ? agent.name : uiText(en.fleet_agent_missing, agent.name)}</option>)}
</optgroup>;

/** What the owner has to know before a program that isn't Pagoda's starts, and the yes that a spending cap needs. */
export function AgentTerms({ agent, capped, accepted, accept }: { agent: FleetAgentChoice; capped: boolean; accepted: boolean; accept: (yes: boolean) => void }) {
  return <div className="fleet-wide fleet-warning" role="note">
    <p>{uiText(en.fleet_agent_terms, agent.name)} {rich(en.fleet_agent_starts, <code>{agent.command}</code>)}</p>
    <p>{uiText(en.fleet_agent_copy)}</p>
    {agent.key && <p>{uiText(en.fleet_agent_key)}</p>}
    {capped && <label className="fleet-choice"><input type="checkbox" checked={accepted} onChange={event => accept(event.target.checked)}/>
      <span>{uiText(agent.key ? en.fleet_agent_key_cap_accept : en.fleet_agent_cap_accept, agent.name)}</span></label>}
  </div>;
}

/** Adds an agent by the command that starts it. The PC asks once more, with the exact command. */
export function AgentEditor({ agents, change }: { agents: FleetAgentChoice[]; change: (agents: FleetAgentChoice[]) => void }) {
  const [name, setName] = useState('');
  const [command, setCommand] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const own = agents.filter(agent => agent.own);
  async function run(work: () => ReturnType<typeof window.orbit.fleetAgents>, added = false) {
    setBusy(true);
    setProblem('');
    try {
      const reply = await work();
      if (!reply.ok) return setProblem(reply.error);
      if (added && reply.value.length > agents.length) { setName(''); setCommand(''); }
      change(reply.value);
    } catch { setProblem(uiText(en.l10n_orbit_could_not_confirm_the_change_check_fleet_b)); }
    finally { setBusy(false); }
  }
  return <details className="fleet-wide fleet-options">
    <summary>{uiText(en.fleet_agent_add_title)}</summary>
    <div className="fleet-form">
      {own.length > 0 && <ul className="fleet-wide fleet-keys" aria-label={uiText(en.fleet_agent_own)}>
        {own.map(agent => <li key={agent.id}><span className="fleet-key-name"><strong>{agent.name}</strong><small>{agent.command}</small></span>
          <span className="fleet-row-actions"><button type="button" className="secondary" disabled={busy} aria-label={uiText(en.flow_copy_27, agent.name)}
            onClick={() => void run(() => window.orbit.fleetRemoveAgent(agent.id))}>{uiText(en.remove)}</button></span></li>)}
      </ul>}
      <label>{uiText(en.fleet_agent_name)}<input value={name} maxLength={40} onChange={event => setName(event.target.value)}/></label>
      <label>{uiText(en.fleet_agent_command)}<input value={command} maxLength={1000} spellCheck={false} autoComplete="off" onChange={event => setCommand(event.target.value)}/>
        <small>{uiText(en.fleet_agent_command_help)}</small></label>
      {problem && <ErrorNote error={problem}/>}
      <div className="fleet-actions"><button type="button" className="secondary" disabled={busy || !name.trim() || !command.trim()}
        onClick={() => void run(() => window.orbit.fleetAddAgent({ name, command }), true)}>{uiText(en.fleet_agent_add)}</button></div>
    </div>
  </details>;
}

const answers = { approved: en.fleet_agent_approved, declined: en.fleet_agent_declined, refused: en.fleet_agent_refused, rule: en.fleet_agent_rule } as const satisfies Record<FleetAgentNote['answer'], string>;

/** Who pays, what the agent asked for, and what really changed. */
export function AgentStatus({ task }: { task: FleetTask }) {
  const agent = task.agent!, { changed, notes = [] } = agent;
  return <div className="fleet-copy">
    <p className="fleet-folder-note">{uiText(agent.key ? en.fleet_agent_key_bill : en.fleet_agent_bill)}{agent.ownBill && task.spendCapMicros !== undefined ? ' ' + uiText(en.fleet_agent_cap_open) : ''} {uiText(en.fleet_agent_free)}</p>
    {agent.latest && <p className="fleet-note">{uiText(en.fleet_agent_says)} <bdi>{plain(agent.latest)}</bdi></p>}
    {changed && <details><summary>{uiText(changed.count === 1 ? en.fleet_agent_changed_one : en.fleet_agent_changed, changed.count)}</summary>
      <ul>{changed.paths.map(path => <li key={path}><code>{plain(path)}</code></li>)}{changed.count > changed.paths.length && <li>…</li>}</ul></details>}
    {changed?.link && <ErrorNote error={uiText(en.fleet_link_outside, plain(changed.link))}/>}
    {notes.length > 0 && <details><summary>{uiText(en.fleet_agent_requests, notes.length)}</summary>
      <ul>{[...notes].reverse().map((note, index) => <li key={index}>{uiText(answers[note.answer])}: <bdi>{plain(note.title)}</bdi>{note.reason ? ' · ' + plain(note.reason) : ''}</li>)}</ul></details>}
  </div>;
}

/** What Pagoda does and doesn't limit when another program does the work. */
export function AgentFacts({ access }: { access: FleetAccess }) {
  const row = (name: string, ...lines: string[]) => <div key={name}><dt>{uiText(name as typeof en.fleet_access_write)}</dt><dd>{lines.map(line => <p key={line}>{line}</p>)}</dd></div>;
  const name = plain(access.agent!), { cap } = access;
  return <dl>
    <div><dt>{uiText(en.fleet_access_write)}</dt><dd><p>{uiText(en.fleet_agent_access_write, name)}</p><p>{uiText(en.fleet_agent_access_place)} <code>{plain(access.path ?? '')}</code></p>
      <p>{uiText(access.edits === 'ask' ? en.fleet_agent_access_asks : en.fleet_agent_access_sensitive)}</p><p>{uiText(en.fleet_agent_access_result)}</p></dd></div>
    {row(en.fleet_agent_access_commands, uiText(en.fleet_agent_access_commands_free), uiText(en.fleet_agent_access_never))}
    {row(en.fleet_access_read, uiText(en.fleet_agent_access_read))}
    {row(en.fleet_access_network, uiText(en.fleet_agent_access_network))}
    {row(en.fleet_access_credentials, ...access.agentKey ? [uiText(en.fleet_agent_key)] : [uiText(en.fleet_agent_access_credentials), uiText(en.fleet_agent_access_reach)])}
    {row(en.fleet_access_cap, cap ? uiText(en.fleet_agent_access_cap, cap.micros === 'unknown' ? '?' : usd(cap.micros)) : uiText(access.agentKey ? en.fleet_agent_key_no_cap : en.fleet_agent_access_no_cap))}
    {row(en.fleet_access_models, name + '. ' + uiText(access.agentKey ? en.fleet_agent_key_bill : en.fleet_agent_bill))}
  </dl>;
}
