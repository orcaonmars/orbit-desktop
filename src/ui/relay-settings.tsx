import * as en from './locales/en';
import { message as uiText } from './locale';
import { Note } from './text';
import { AdvancedGroup } from './advanced';
import { useState } from 'react';
import { maxRelayTargets, relayCache, relayRoute, relayService, relayTarget, type RelayCarry, type RelayRoute } from '../relay';
import type { Connection, Reply } from '../shared';
import './relay-settings.css';

type Props = {
  connections: Connection[]; active?: string; saved?: RelayRoute; disabled: boolean;
  commit: (choice: RelayRoute | null) => Promise<Reply<RelayRoute | undefined>>;
};
export default function RelaySettings({ connections, active, saved, disabled, commit }: Props) {
  const current = relayRoute(saved, connections);
  const options = connections.flatMap(connection => relayTarget(connection) ?? []);
  const suggested = options.find(option => option.id === active)?.id ?? '';
  const [order, setOrder] = useState(() => current?.order.map(option => option.id) ?? [suggested, '']);
  const [carry, setCarry] = useState<RelayCarry>(current?.carry ?? 'balanced');
  const [cache, setCache] = useState(current?.cache === true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const rows = order.map(id => options.find(item => item.id === id));
  const supportsCache = rows.slice(1).some(relayCache);
  const next = relayRoute({ enabled: true, carry, order: rows, ...(cache && supportsCache ? { cache: true } : {}) }, connections);
  const count = new Set(options.map(relayService)).size;
  const unavailable = saving || disabled;
  async function save(route: RelayRoute | null) {
    if (unavailable) return;
    setSaving(true);
    setNotice('');
    try {
      const result = await commit(route);
      if (result.ok && !result.value) setCache(false);
      setNotice(result.ok ? result.value ? uiText(en.relay_saved_order) : uiText(en.relay_disabled) : result.error);
    } catch { setNotice(uiText(en.relay_save_error)); }
    finally { setSaving(false); }
  }
  return <AdvancedGroup className="relay-settings" title={uiText(current ? en.relay_is_on : en.relay_is_off)}>
    <Note className="">{uiText(en.when_the_first_service_is_busy_out_of_credits)}</Note>
    {count < 2 ? <p className="muted">{uiText(en.save_two_text_connections_on_different_servers_first_use)}</p> : <>
      <p className="muted">{uiText(en.for_saved_chats_without_web_search_or_personal_context)}</p>
      {rows.map((choice, index) => <div key={index} className="relay-setting">
        <label>{index === 0 ? uiText(en.first_choice) : uiText(en.l10n_next_choice_0, index + 1)}
          <select disabled={unavailable} value={choice?.id ?? ''} onChange={event => {
            const id = event.target.value;
            const other = order.indexOf(id);
            const updated = order.slice();
            if (id && other !== -1) updated[other] = order[index];
            updated[index] = id;
            setOrder(updated);
            setCache(false);
            setNotice('');
          }}>
            <option value="">{uiText(en.choose_a_connection)}</option>
            {options.map(item => <option key={item.id} value={item.id}>{item.name} · {item.model} · {new URL(item.url).host}</option>)}
          </select>
        </label>
        {choice && <span className="muted"><bdi>{choice.model}</bdi> · <bdi>{choice.url}</bdi>
          {choice.contextTokens ? ' · ' + uiText(en.label_0_tokens, choice.contextTokens.toLocaleString()) : ''}</span>}
        {order.length > 2 && <button type="button" className="secondary" disabled={unavailable} aria-label={uiText(en.l10n_remove_choice_0, index + 1)}
          onClick={() => { setOrder(order.filter((_, i) => i !== index)); setCache(false); setNotice(''); }}>{uiText(en.remove)}</button>}
      </div>)}
      {!next && rows.every(Boolean) && <p role="status" className="error">{uiText(en.choose_different_services_not_two_connections_on_the_same)}</p>}
      {order.length < Math.min(maxRelayTargets, count) && <button type="button" className="secondary" disabled={unavailable || !next}
        onClick={() => { setOrder([...order, '']); setNotice(''); }}>{uiText(en.add_another_connection)}</button>}
      <label>{uiText(en.carry_into_the_next_provider)}<select disabled={unavailable} value={carry} onChange={event => { setCarry(event.target.value as RelayCarry); setNotice(''); }}>
          <option value="light">{uiText(en.light_summary_and_last_4_turns)}</option>
          <option value="balanced">{uiText(en.balanced_summary_and_last_10_turns)}</option>
          <option value="full">{uiText(en.full_all_chat_text)}</option>
        </select>
      </label>
      {supportsCache && <label className="checkbox">
        <input type="checkbox" checked={cache} disabled={unavailable} onChange={event => { setCache(event.target.checked); setNotice(''); }}/>{uiText(en.ask_anthropic_models_to_cache_shared_text_for_five)}</label>}
      <p className="muted">{uiText(en.orbit_summarizes_locally_with_excerpts_it_can_retry_a)}</p>
      <div className="form-actions">
        {current && <button type="button" className="secondary" disabled={unavailable} onClick={() => void save(null)}>{uiText(en.turn_off)}</button>}
        <button type="button" className="primary" disabled={unavailable || !next} onClick={() => next && void save(next)}>
          {current ? uiText(en.save_order) : uiText(en.turn_on_relay)}</button>
      </div>
    </>}
    {notice && <p role="status">{notice}</p>}
  </AdvancedGroup>;
}
