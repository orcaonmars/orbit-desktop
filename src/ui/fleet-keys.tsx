import * as en from './locales/en';
import { message as uiText } from './locale';
import { Note } from './text';
import { compact, localFleetNote } from './fleet-notes';
import { externalKey, permissions, type Permission } from '../preferences';
import { useEffect, useRef, useState } from 'react';
import { keyedConnections, presets } from '../shared';
import { fleetLimits, type FleetKey, type FleetSnapshot } from '../fleet-types';
import type { McpServerStatus, McpStatus } from '../main/mcp/registry';
import { ErrorNote } from './error-note';

const pollMs = 1500;
type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const keyLabels = {
  ready: en.fleet_key_ready,
  busy: en.in_use,
  cooling: en.fleet_key_cooling,
  disabled: en.off,
} as const satisfies Record<FleetKey['state'], string>;

/** Tooltips that say what each key state means and what happens next. */
export const keyHints = { cooling: en.fleet_key_cooldown_hint, disabled: en.fleet_key_disabled_hint } as const;

function formatWait(ms: number) {
  const seconds = Math.max(1, Math.ceil(ms / 1000));
  if (seconds < 90) return `${seconds} s`;
  return `${Math.ceil(seconds / 60)} min`;
}

/** Settings: the keys Fleet shares between its tasks, and how many tasks run at once. */
export function FleetKeys() {
  const [snapshot, setSnapshot] = useState<FleetSnapshot>();
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  /** A calm confirmation, kept apart from errors so success never reads as a problem. */
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [provider, setProvider] = useState<(typeof keyedConnections)[number]>('openai');
  const [keysText, setKeysText] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [label, setLabel] = useState('');
  const refreshing = useRef(false);
  const keys = snapshot?.keys ?? [];

  async function refresh() {
    if (refreshing.current) return;
    refreshing.current = true;
    try {
      const result = await window.orbit.fleetSnapshot();
      if (result.ok) { setSnapshot(result.value); setLoadError(''); } else setLoadError(result.error);
    } catch { setLoadError(uiText(en.l10n_orbit_could_not_refresh_fleet_it_will_try_again)); }
    finally { refreshing.current = false; }
  }
  async function run<T>(work: () => Promise<Result<T>>, done?: (value: T) => void) {
    setBusy(true); setConfirmation('');
    try {
      const result = await work();
      if (result.ok) { setNotice(''); done?.(result.value); } else setNotice(localFleetNote(result.error));
      await refresh();
    } catch { setNotice(uiText(en.l10n_orbit_could_not_confirm_the_change_check_fleet_b)); }
    finally { setBusy(false); }
  }
  useEffect(() => {
    void refresh();
    const poll = setInterval(() => { setNow(Date.now()); void refresh(); }, pollMs);
    return () => clearInterval(poll);
  }, []);

  return <section className="setting-card" role="group" aria-labelledby="settings-keys">
      <div className="section-label"><div><h2 id="settings-keys" tabIndex={-1}>{uiText(en.fleet_keys)}</h2>
        <p>{uiText(en.windows_encrypts_up_to_keys_orbit_switches_keys_when, fleetLimits.maxKeys)}</p></div></div>
      {notice && <ErrorNote error={notice}/>}
      {confirmation && !notice && <p className="fleet-confirmation" role="status">{confirmation}</p>}
      {loadError && <div className="fleet-recover">
        <ErrorNote error={loadError}/>
        {snapshot && <span>{uiText(en.showing_the_last_update)}</span>}
        <button className="secondary" onClick={() => void refresh()}>{uiText(en.try_again)}</button>
      </div>}
      {snapshot?.savedKeys?.length ? <ul className="fleet-keys fleet-saved-keys" aria-label={uiText(en.keys_saved_in_settings)}>
        {snapshot.savedKeys.map(saved => <li key={saved.connectionId}>
          <span className="fleet-key-name"><strong>{saved.name}</strong><small>{uiText(en.saved_in_settings, presets[saved.provider].label, saved.mask)}</small></span>
          <span className="fleet-row-actions"><button className="secondary" disabled={busy} onClick={() => void run(() => window.orbit.fleetUseSavedKey(saved.connectionId), () => setConfirmation(uiText(en.l10n_fleet_can_now_use_the_key_saved_for_0, saved.name)))}>{uiText(en.use_in_fleet)}</button></span>
        </li>)}
      </ul> : null}
      <div className="fleet-form">
        <label>{uiText(en.provider)}<select value={provider} onChange={event => setProvider(event.target.value as typeof provider)}>
            {keyedConnections.map(item => <option key={item} value={item}>{presets[item].label}</option>)}
          </select>
        </label>
        {provider === 'custom' && <label>{uiText(en.api_address)}<input value={baseUrl} placeholder={uiText(en.https_example_com_v1)} onChange={event => setBaseUrl(event.target.value)}/>
        </label>}
        <label>{uiText(en.name_prefix_optional)}<input value={label} maxLength={40} placeholder={presets[provider].label} onChange={event => setLabel(event.target.value)}/>
        </label>
        <label className="fleet-wide">{uiText(en.keys_one_per_line)}<textarea rows={4} value={keysText} spellCheck={false} placeholder={uiText(en.paste_keys_here_blank_lines_are_ignored)} onChange={event => setKeysText(event.target.value)}/>
        </label>
        <div className="fleet-actions">
          <button className="primary" disabled={busy || !keysText.trim()} onClick={() => void run(() => window.orbit.fleetAddKeys({ provider, text: keysText, baseUrl, label }), result => {
            setKeysText('');
            setConfirmation(uiText(result.added === 1 ? en.fleet_one_key_added : en.fleet_more_keys_added, result.added)
              + (result.duplicates ? ' ' + uiText(en.fleet_key_already_present, result.duplicates) : '')
              + (result.rejected ? ' ' + uiText(en.fleet_key_rows_skipped, result.rejected) : ''));
          })}>{uiText(en.add_keys)}</button>
        </div>
      </div>
      {!snapshot && !loadError && <p className="fleet-note" role="status">{uiText(en.loading_keys)}</p>}
      {snapshot && !loadError && keys.length === 0 && <p className="fleet-note">{snapshot.savedKeys?.length ? uiText(en.no_keys_yet_use_a_key_saved_in_settings) : uiText(en.no_keys_yet_paste_one_or_more_keys_above)}</p>}
      {keys.length > 0 && <ul className="fleet-keys" aria-label={uiText(en.saved_keys)}>
        {keys.map(key => <li key={key.id}>
          <span className="fleet-key-name"><strong>{key.label}</strong><small>{presets[key.provider].label} · {key.mask}{key.connectionId ? ' · ' + uiText(en.from_settings) : ''}</small></span>
          <span className={'fleet-pill ' + key.state} title={key.state === "cooling" || key.state === "disabled" ? uiText(keyHints[key.state]) : undefined}>{uiText(keyLabels[key.state])}{key.state === 'cooling' && key.cooldownUntil ? ` · ${formatWait(key.cooldownUntil - now)}` : ''}</span>
          <span className="fleet-key-usage">{uiText(en.fleet_key_usage, key.requests, compact.format(key.tokens))}{key.rateLimits ? ' · ' + uiText(en.fleet_key_limit_count, key.rateLimits) : ''}</span>
          {key.disabledReason && <span className="fleet-key-note">{localFleetNote(key.disabledReason)}</span>}
          <span className="fleet-row-actions">
            <button className="secondary" aria-label={uiText(key.enabled ? en.fleet_key_turn_off : en.fleet_key_turn_on, key.label)} disabled={busy} onClick={() => void run(() => window.orbit.fleetUpdateKey(key.id, { enabled: !key.enabled }))}>{key.enabled ? uiText(en.turn_off) : uiText(en.turn_on)}</button>
            <button className="secondary" aria-label={uiText(en.flow_copy_27, key.label)} disabled={busy || key.state === 'busy'} title={key.state === 'busy' ? uiText(en.stop_the_task_using_this_key_first) : uiText(en.remove_this_key)} onClick={() => void run(() => window.orbit.fleetRemoveKey(key.id))}>{uiText(en.remove)}</button>
          </span>
        </li>)}
      </ul>}
      <label className="fleet-concurrency">{uiText(en.tasks_at_once)}<input type="range" min={fleetLimits.minConcurrency} max={fleetLimits.maxConcurrency} value={snapshot?.concurrency ?? fleetLimits.defaultConcurrency}
          onChange={event => void run(() => window.orbit.fleetConcurrency(Number(event.target.value)))}/>
        <strong>{snapshot?.concurrency ?? fleetLimits.defaultConcurrency}</strong>
      </label>
    </section>;
}

/** Settings: tool servers from mcp.json, and what each of their tools may do. */
export function McpServers({ policy, change }: { policy?: Record<string, Permission>; change: (key: string, mode: Permission) => void }) {
  const [mcp, setMcp] = useState<McpStatus>();
  const [serverError, setServerError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState<string>();
  const [signingIn, setSigningIn] = useState<string>();
  const [changed, setChanged] = useState<{ server: string; tools: string[] }>();
  const serverRequest = useRef(0);

  async function refreshMcp() {
    const request = ++serverRequest.current;
    try {
      const result = await window.orbit.mcpStatus();
      if (request !== serverRequest.current) return;
      if (result.ok) { setMcp(result.value); setServerError(''); }
      else setServerError(result.error);
    } catch {
      if (request === serverRequest.current) setServerError(uiText(en.l10n_orbit_could_not_load_your_servers));
    }
  }
  /** Tools that changed since they were allowed ask first again, here and in the app process. */
  function checked(result: Result<McpServerStatus>) {
    if (!result.ok) { setNotice(result.error); return; }
    const { name, config, changed } = result.value;
    if (!changed?.length) return;
    for (const tool of changed) change(externalKey(name, tool, config), 'ask');
    setChanged({ server: name, tools: changed });
  }
  async function save(key: string, mode: Permission) {
    setBusy(true);
    try {
      const result = await window.orbit.externalPolicy(key, mode);
      if (result.ok) { setNotice(''); change(key, mode); } else setNotice(result.error);
    } catch { setNotice(uiText(en.l10n_orbit_could_not_confirm_the_change_check_fleet_b)); }
    finally { setBusy(false); }
  }
  useEffect(() => { void refreshMcp(); }, []);

  return <section className="setting-card fleet-mcp" role="group" aria-labelledby="settings-mcp">
      <div className="section-label"><div><h2 id="settings-mcp">{uiText(en.mcp_servers)}</h2>
        <Note className="">{uiText(en.check_starts_a_local_server_s_program_or_opens)}</Note></div></div>
      {notice && <ErrorNote error={notice}/>}
      {!mcp && !serverError && <p className="fleet-note" role="status">{uiText(en.loading_mcp_servers)}</p>}
      {serverError && <div className="fleet-recover">
        <ErrorNote error={serverError}/>
        {mcp && <span>{uiText(en.showing_the_last_update)}</span>}
        <button className="secondary" onClick={() => void refreshMcp()}>{uiText(en.try_again)}</button>
      </div>}
      {mcp?.problems.map(problem => <ErrorNote key={problem} error={problem}/>)}
      {mcp && !serverError && mcp.servers.length === 0 && mcp.problems.length === 0 && <Note className="fleet-note">{uiText(en.add_a_server_to_mcp_json_in_the_orbit)}</Note>}
      {mcp && mcp.servers.length > 0 && <ul className="fleet-keys">
        {mcp.servers.map(server => <li key={server.name}>
          <span className="fleet-key-name"><strong>{server.name}</strong><small>{server.transport === 'http' ? uiText(en.http) : uiText(en.local)} · {server.command}</small></span>
          <span className={'fleet-pill ' + (server.error ? 'disabled' : server.tools ? 'ready' : '')}>{server.signIn === 'needed' && !server.tools ? uiText(en.sign_in_needed) : server.error ? uiText(en.failed) : server.tools ? `${server.tools.length} tools` : uiText(en.not_checked)}</span>
          <span className="fleet-row-actions">
            <button className="secondary" aria-label={(checking === server.name ? 'Checking ' : 'Check ') + server.name} disabled={busy || checking !== undefined || signingIn !== undefined} onClick={() => {
              setChecking(server.name); setChanged(undefined);
              void window.orbit.mcpCheck(server.name, server.revision)
                .then(checked)
                .catch(() => setNotice(uiText(en.l10n_orbit_lost_contact_with_the_server_check_its_sta)))
                .finally(() => { setChecking(undefined); void refreshMcp(); });
            }}>{checking === server.name ? uiText(en.checking) : uiText(en.check)}</button>
            {signingIn === server.name
              ? <button className="secondary" aria-label={uiText(en.l10n_cancel_sign_in_to_0, server.name)} onClick={() => { void window.orbit.mcpCancelSignIn(server.name); }}>{uiText(en.cancel_sign_in)}</button>
              : server.signIn === 'needed'
                ? <button className="primary" aria-label={uiText(en.l10n_sign_in_to_0, server.name)} disabled={busy || checking !== undefined || signingIn !== undefined} onClick={() => {
                  setSigningIn(server.name);
                  void window.orbit.mcpSignIn(server.name, server.revision)
                    .then(checked)
                    .catch(() => setNotice(uiText(en.l10n_orbit_lost_contact_with_the_server_check_its_sta)))
                    .finally(() => { setSigningIn(undefined); void refreshMcp(); });
                }}>{uiText(en.sign_in)}</button>
                : server.signIn === 'signed-in' && <button className="secondary" aria-label={uiText(en.l10n_sign_out_of_0, server.name)} disabled={busy || checking !== undefined || signingIn !== undefined} onClick={() => {
                  void window.orbit.mcpSignOut(server.name)
                    .then(result => { if (!result.ok) setNotice(result.error); })
                    .catch(() => setNotice(uiText(en.l10n_orbit_lost_contact_with_the_server_check_its_sta)))
                    .finally(() => { void refreshMcp(); });
                }}>{uiText(en.sign_out)}</button>}
          </span>
          {signingIn === server.name && <p className="fleet-note fleet-mcp-error" role="status">{uiText(en.finish_signing_in_to_in_your_browser_orbit_checks, server.name)}</p>}
          {server.signIn === 'needed' && !server.tools && signingIn !== server.name
            ? <p className="fleet-note fleet-mcp-error">{uiText(en.asks_you_to_sign_in_choose_sign_in_then, server.name)}</p>
            : server.error && <ErrorNote error={server.error} name={server.name} className="error fleet-mcp-error"/>}
          {changed?.server === server.name && <p className="fleet-note" role="status">{uiText(en.mcp_tools_changed, changed.tools.join(', '))}</p>}
          {server.tools?.map(tool => {
            const key = externalKey(server.name, tool, server.config);
            return <label className="fleet-key-usage tool-rule" key={key}>{tool}
              <select aria-label={server.name + ' · ' + tool} value={policy?.[key] ?? 'ask'} disabled={busy}
                onChange={event => {
                  const mode = event.target.value as Permission;
                  void save(key, mode);
                }}>
                {permissions.map(p => <option value={p} key={p}>{p === 'ask' ? uiText(en.ask_first) : p === 'allow' ? uiText(en.always_allow) : uiText(en.deny)}</option>)}
              </select></label>;
          })}
        </li>)}
      </ul>}
    </section>;
}
