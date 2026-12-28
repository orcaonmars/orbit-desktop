import { useEffect, useId, useState, type ReactNode } from 'react';
import type { AccessModel, FleetAccess, FleetAccessRequest } from '../fleet-access';
import { presets } from '../shared';
import * as en from './locales/en';
import { message as uiText } from './locale';
import { usd } from './lead-labels';
import { AgentFacts } from './fleet-agents';

// A plan's names come from a model. They are never rendered as markup or controls.
const plain = (text: string) => text.replace(/[\p{Bidi_Control}\p{Cc}]/gu, ' ');
const refreshMs = 5000;

/** One fact. The first line is the answer, and the others say where it stops being true. */
function Row({ name, answer, children }: { name: string; answer: ReactNode; children?: ReactNode }) {
  return <div><dt>{name}</dt><dd><p>{answer}</p>{children}</dd></div>;
}
const Path = ({ children }: { children?: string }) => children ? <code>{plain(children)}</code> : null;

/** The owner's own commands for this project, which wait for nobody. */
const Starts = ({ list }: { list?: string[] }) => list ? <><p>{uiText(en.fleet_access_starts)}</p><ul>{list.map((item, index) => <li key={index}><code>{plain(item)}</code></li>)}</ul></> : null;

function bill({ provider, billing, keys = 1, server = '' }: AccessModel) {
  const name = provider ? presets[provider].label : '';
  switch (billing) {
    case 'key': return keys > 1 ? uiText(en.fleet_access_bill_keys, name, keys) : uiText(en.fleet_access_bill_key, name);
    case 'custom': return uiText(en.fleet_access_bill_custom, plain(server));
    case 'codex': return uiText(en.fleet_access_bill_codex);
    case 'local': return uiText(en.fleet_access_bill_local);
    case 'ollama-cloud': return uiText(en.fleet_access_bill_cloud);
    case 'no-key': return uiText(en.fleet_access_bill_no_key);
    default: return uiText(en.fleet_access_bill_unknown);
  }
}

function user({ role, workers }: AccessModel) {
  if (role === 'lead') return uiText(en.fleet_lead_by_lead);
  if (!workers) return role && uiText(role === 'both' ? en.fleet_access_lead_workers : en.fleet_lead_cost_work);
  if (!workers.length) return uiText(role === 'both' ? en.fleet_lead_by_lead : en.fleet_access_workers_idle);
  return uiText(role === 'both' ? en.fleet_access_lead_tasks : en.fleet_access_worker_tasks, workers.join(', '));
}

const names = { write: en.fleet_access_write, read: en.fleet_access_read, network: en.fleet_access_network,
  credentials: en.fleet_access_credentials, cap: en.fleet_access_cap, models: en.fleet_access_models } as const;

function Facts({ access, kind, repeats, full }: { access: FleetAccess; kind: FleetAccessRequest['kind']; repeats?: boolean; full?: boolean }) {
  const { place, path, workers, edits, commands, checks, web, cap, models } = access;
  const remote = commands === 'server', runs = typeof commands === 'object', tests = typeof checks === 'object';
  const lead = kind === 'lead' || kind === 'run', codex = models.some(item => item.billing === 'codex');
  const write = ({ none: en.fleet_access_write_none, folder: en.fleet_access_write_folder, server: en.fleet_access_write_server, copy: en.fleet_access_write_copy, 'worker-copy': en.fleet_access_write_workers } as const)[place];
  const pages = web === 'page' ? en.fleet_access_network_page : web === 'ask' ? en.fleet_access_network_ask : web === 'open' ? en.fleet_access_network_open : undefined;
  const free = models.every(item => item.billing === 'local');
  return <dl>
    <Row name={uiText(names.write)} answer={<>{uiText(write)} <Path>{path}</Path></>}>
      {place === 'worker-copy' && (workers ? <ul>{workers.map(item => <li key={item.number}>{item.number}. <bdi>{plain(item.name)}</bdi>: {uiText(item.writes ? en.fleet_access_write_scope : en.fleet_access_read_scope)} <Path>{item.scope}</Path></li>)}</ul>
        : <p>{uiText(en.fleet_access_write_unplanned)}</p>)}
      {edits && <p>{uiText(edits === 'ask' ? en.fleet_access_edits_ask : edits === 'auto' ? en.fleet_access_edits_auto : en.fleet_access_edits_sensitive)}</p>}
      {place === 'copy' && <p>{uiText(en.fleet_access_project_copy)}</p>}
      {place === 'worker-copy' && <p>{uiText(lead ? en.fleet_access_project_lead : en.fleet_access_project_plan)}</p>}
      {runs && <p>{uiText(en.fleet_access_write_commands)} <Path>{commands.temp}</Path></p>}
      {remote && <p>{uiText(en.fleet_access_write_server_commands)}</p>}
      <Starts list={access.starts}/>
      {tests && <p>{uiText(en.fleet_access_write_checks)} <Path>{checks.temp}</Path></p>}
    </Row>
    <Row name={uiText(names.read)} answer={uiText(place === 'none' ? en.fleet_access_read_none : remote ? en.fleet_access_read_server : runs ? en.fleet_access_read_commands : en.fleet_access_read_scope_only)}>
      {runs && <p>{uiText(en.fleet_access_read_commands_rule)}</p>}
      {tests && <p>{uiText(en.fleet_access_read_checks)}</p>}
      {codex && <p>{uiText(en.fleet_access_read_codex)}</p>}
    </Row>
    <Row name={uiText(names.network)} answer={uiText(pages ?? (remote ? en.fleet_access_network_server : runs ? en.fleet_access_network_commands : commands === 'unavailable' ? en.fleet_access_network_no_commands : en.fleet_access_network_no))}>
      {pages && remote && <p>{uiText(en.fleet_access_network_server)}</p>}
      {pages && runs && <p>{uiText(en.fleet_access_network_commands)}</p>}
      {tests && <p>{uiText(en.fleet_access_network_checks)}</p>}
      <p>{uiText(en.fleet_access_network_models)}</p>
    </Row>
    <Row name={uiText(names.credentials)} answer={uiText(remote ? en.fleet_access_credentials_server : runs ? en.fleet_access_credentials_reach : en.fleet_access_credentials_none)}>
      {remote && <p>{uiText(en.fleet_access_credentials_server_commands)}</p>}
      {runs && <p>{uiText(en.fleet_access_credentials_commands)}</p>}
      {tests && <p>{uiText(en.fleet_access_credentials_checks)}</p>}
      {place !== 'none' && <p>{uiText(en.fleet_access_credentials_files)}</p>}
      {(web === 'ask' || web === 'open') && <p>{uiText(en.fleet_access_credentials_web)}</p>}
      {models.some(item => item.keys) && <p>{uiText(en.fleet_access_credentials_keys)}</p>}
      {codex && <p>{uiText(en.fleet_access_credentials_codex)}</p>}
    </Row>
    <Row name={uiText(names.cap)} answer={!cap ? uiText(lead ? en.fleet_access_cap_unset : free ? en.fleet_access_cap_none : en.fleet_access_cap_none_paid)
      : cap.micros === 'unknown' ? uiText(en.l10n_unknown) : uiText(lead ? en.fleet_access_cap_run : repeats ? en.fleet_access_cap_each : en.fleet_access_cap_task, usd(cap.micros))}>
      {cap?.workerMicros !== undefined && <p>{uiText(full ? en.fleet_access_cap_worker_full : en.fleet_access_cap_worker, usd(cap.workerMicros))}</p>}
      {cap?.held && <p>{uiText(en.fleet_access_cap_held)}</p>}
      {cap?.open.map(name => <p key={name}>{uiText(en.fleet_access_cap_open, plain(name))}</p>)}
      {cap?.thinking?.map(name => <p key={name}>{uiText(en.fleet_access_cap_thinking, plain(name))}</p>)}
      {Boolean(cap?.open.length) && !lead && <p>{uiText(en.fleet_access_cap_lost)}</p>}
      {cap?.unpriced.map(name => <p key={name}>{uiText(en.fleet_access_cap_unpriced, plain(name))}</p>)}
    </Row>
    <div><dt>{uiText(names.models)}</dt><dd>
      <ul>{models.map((item, index) => <li key={index}><strong>{item.provider ? presets[item.provider].label + ' · ' : ''}<bdi>{plain(item.model)}</bdi></strong>{item.role ? ' (' + user(item) + ')' : ''}. {bill(item)}</li>)}</ul>
      {models.length > 1 && <p>{uiText(lead ? en.fleet_access_models_shared : en.fleet_access_models_any)}</p>}
    </dd></div>
  </dl>;
}

/** What the run can touch. Without facts every line says that it isn't known. */
export function AccessFacts({ access, state, ...about }: { access?: FleetAccess; state: 'ready' | 'checking' | 'unavailable'; kind: FleetAccessRequest['kind']; repeats?: boolean; full?: boolean }) {
  const title = useId();
  return <section className="fleet-access" aria-labelledby={title} aria-busy={state === 'checking'}>
    <h3 id={title}>{uiText(en.fleet_access_title)}{state === 'checking' && <span>{uiText(en.checking_ec963f)}</span>}</h3>
    {state === 'unavailable' && <p role="status">{uiText(en.fleet_access_unavailable)}</p>}
    {access?.agent && state !== 'unavailable' ? <><AgentFacts access={access}/><Starts list={access.starts}/></> : access && state !== 'unavailable' ? <Facts access={access} {...about}/>
      : <dl>{Object.values(names).map(name => <Row key={name} name={uiText(name)} answer={uiText(state === 'checking' ? en.checking_ec963f : en.l10n_unknown)}/>)}</dl>}
  </section>;
}

/** The facts for one request, or nothing when they can't be had. */
export async function readAccess(request: FleetAccessRequest): Promise<FleetAccess | undefined> {
  try {
    const reply = await window.orbit.fleetAccess(request);
    return reply.ok ? reply.value : undefined;
  } catch { return; }
}

/** `stamp` changes when the main process would answer differently for the same request. */
export function AccessPanel({ request, stamp = '', repeats, full }: { request: FleetAccessRequest; stamp?: string; repeats?: boolean; full?: boolean }) {
  const asked = JSON.stringify(request), key = asked + stamp + Boolean(full);
  const [found, setFound] = useState<{ key: string; access?: FleetAccess }>();
  useEffect(() => {
    let current = true;
    const load = async () => {
      const access = await readAccess(JSON.parse(asked) as FleetAccessRequest);
      if (current) setFound({ key, access });
    };
    void load();
    // Keys, Settings and what Ollama says about a model can change while the panel is open.
    const timer = setInterval(() => void load(), refreshMs);
    return () => { current = false; clearInterval(timer); };
  }, [asked, key]);
  const fresh = found?.key === key;
  return <AccessFacts access={found?.access} state={!fresh ? 'checking' : found.access ? 'ready' : 'unavailable'} kind={request.kind} repeats={repeats} full={full}/>;
}
