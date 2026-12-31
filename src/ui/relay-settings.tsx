import * as en from './locales/en';
import { message as uiText } from './locale';
import { Note } from './text';
import { AdvancedGroup } from './advanced';
import { useEffect, useState } from 'react';
import { maxRelayTargets, relayAllows, relayCache, relayDailyUsd, relayMayCost, relayOnThisPc, relayRoute, relayService, relayTarget, type RelayAuto, type RelayCarry, type RelayRoute, type RelaySwitch, type RelayTarget } from '../relay';
import { RelayLog } from './relay-note';
import { SpendMeter } from './spend-meter';
import type { Connection, Reply } from '../shared';
import './relay-settings.css';

type Props = {
  connections: Connection[]; active?: string; saved?: RelayRoute; disabled: boolean;
  commit: (choice: RelayRoute | null) => Promise<Reply<RelayRoute | undefined>>;
};
const dollars = (value: number) => '$' + value.toFixed(2);
const costTag = (target: RelayTarget) => uiText(relayOnThisPc(target) ? en.on_this_pc : relayMayCost(target) ? en.relay_tag_paid : en.relay_tag_free);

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
  const [automatic, setAutomatic] = useState(Boolean(current?.auto));
  const [pcOnly, setPcOnly] = useState(current?.auto?.pcOnly === true);
  const [paid, setPaid] = useState(current?.auto?.dailyUsd !== undefined);
  const [daily, setDaily] = useState(String(current?.auto?.dailyUsd ?? relayDailyUsd.usual));
  const [status, setStatus] = useState<{ log: RelaySwitch[]; usedToday: number }>();
  const amount = Number(daily);
  const amountWrong = automatic && paid && !pcOnly && !(daily.trim() && amount >= relayDailyUsd.min && amount <= relayDailyUsd.max);
  const auto: RelayAuto | undefined = automatic ? { ...(pcOnly ? { pcOnly: true } : paid ? { dailyUsd: amount } : {}) } : undefined;
  const reachable = !auto || rows.slice(1).some(row => row && relayAllows(auto, row));
  useEffect(() => {
    if (!current?.auto) return;
    let alive = true;
    void window.orbit.relayStatus().then(result => { if (alive && result.ok) setStatus(result.value); }).catch(() => undefined);
    return () => { alive = false; };
  }, [Boolean(current?.auto)]);
  const next = relayRoute({ enabled: true, carry, order: rows, ...(cache && supportsCache ? { cache: true } : {}), ...(auto ? { auto } : {}) }, connections);
  // Two keys at one provider only help when the owner's own order may use both.
  const count = automatic ? options.length : new Set(options.map(relayService)).size;
  const unavailable = saving || disabled;
  async function save(route: RelayRoute | null) {
    if (unavailable) return;
    setSaving(true);
    setNotice('');
    try {
      const result = await commit(route);
      if (result.ok && !result.value) setCache(false);
      setNotice(result.ok ? result.value ? uiText(result.value.auto ? en.relay_auto_saved : en.relay_saved_order) : uiText(en.relay_disabled) : result.error);
    } catch { setNotice(uiText(en.relay_save_error)); }
    finally { setSaving(false); }
  }
  const how = <label>{uiText(en.relay_switch_how)}<select disabled={unavailable} value={automatic ? 'auto' : 'ask'} onChange={event => { setAutomatic(event.target.value === 'auto'); setNotice(''); }}>
    <option value="ask">{uiText(en.relay_switch_ask)}</option>
    <option value="auto">{uiText(en.relay_switch_auto)}</option>
  </select></label>;
  return <AdvancedGroup className="relay-settings" title={uiText(current ? en.relay_is_on : en.relay_is_off)}>
    {automatic ? <><p>{uiText(en.relay_auto_note)}</p><p>{uiText(en.relay_auto_never)}</p></>
      : <Note className="">{uiText(en.when_the_first_service_is_busy_out_of_credits)}</Note>}
    {count < 2 ? <><p className="muted">{uiText(en.save_two_text_connections_on_different_servers_first_use)}</p>{options.length > 1 && how}</> : <>
      {automatic && <p className="muted">{uiText(en.relay_auto_when)}</p>}
      <p className="muted">{uiText(automatic ? en.relay_auto_for : en.for_saved_chats_without_web_search_or_personal_context)}</p>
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
            <option value="">{uiText(en.choose_a_model)}</option>
            {options.map(item => <option key={item.id} value={item.id}>{item.name} · {item.model} · {new URL(item.url).host}</option>)}
          </select>
        </label>
        {choice && <span className="muted"><bdi>{choice.model}</bdi> · <bdi>{choice.url}</bdi>
          {choice.contextTokens ? ' · ' + uiText(en.label_0_tokens, choice.contextTokens.toLocaleString()) : ''}{automatic && ' · ' + costTag(choice)}</span>}
        {auto && index > 0 && choice && !relayAllows(auto, choice) && <span className="muted">{uiText(en.relay_auto_skipped)}</span>}
        {order.length > 2 && <button type="button" className="secondary" disabled={unavailable} aria-label={uiText(en.l10n_remove_choice_0, index + 1)}
          onClick={() => { setOrder(order.filter((_, i) => i !== index)); setCache(false); setNotice(''); }}>{uiText(en.remove)}</button>}
      </div>)}
      {!next && !automatic && rows.every(Boolean) && <p role="status" className="error">{uiText(en.choose_different_services_not_two_connections_on_the_same)}</p>}
      {order.length < Math.min(maxRelayTargets, count) && <button type="button" className="secondary" disabled={unavailable || !next}
        onClick={() => { setOrder([...order, '']); setNotice(''); }}>{uiText(en.add_another_connection)}</button>}
      {how}
      <label>{uiText(en.carry_into_the_next_provider)}<select disabled={unavailable} value={carry} onChange={event => { setCarry(event.target.value as RelayCarry); setNotice(''); }}>
          <option value="light">{uiText(en.light_summary_and_last_4_turns)}</option>
          <option value="balanced">{uiText(en.balanced_summary_and_last_10_turns)}</option>
          <option value="full">{uiText(en.full_all_chat_text)}</option>
        </select>
      </label>
      {supportsCache && <label className="checkbox">
        <input type="checkbox" checked={cache} disabled={unavailable} onChange={event => { setCache(event.target.checked); setNotice(''); }}/>{uiText(en.ask_anthropic_models_to_cache_shared_text_for_five)}</label>}
      {automatic && <>
        {new Set(rows.filter(row => row !== undefined).map(relayService)).size < rows.filter(Boolean).length && <p className="muted">{uiText(en.relay_auto_same_account)}</p>}
        <label className="checkbox"><input type="checkbox" checked={pcOnly} disabled={unavailable} onChange={event => { setPcOnly(event.target.checked); setNotice(''); }}/>{uiText(en.relay_pc_only)}</label>
        {!pcOnly && <label className="checkbox"><input type="checkbox" checked={paid} disabled={unavailable} onChange={event => { setPaid(event.target.checked); setNotice(''); }}/>{uiText(en.relay_paid)}</label>}
        {!pcOnly && <p className="muted">{uiText(en.relay_paid_note)}</p>}
        {!pcOnly && paid && <>
          <label>{uiText(en.relay_daily)}<input type="number" min={relayDailyUsd.min} max={relayDailyUsd.max} step="0.1" value={daily} disabled={unavailable}
            aria-invalid={amountWrong} aria-describedby="relay-daily-note" onChange={event => { setDaily(event.target.value); setNotice(''); }}/></label>
          {amountWrong && <p className="error" role="status">{uiText(en.relay_daily_wrong, dollars(relayDailyUsd.min), dollars(relayDailyUsd.max))}</p>}
          <p id="relay-daily-note" className="muted">{uiText(en.relay_daily_note)}</p>
          {status && current?.auto?.dailyUsd !== undefined && <p className="muted">{uiText(en.relay_used_today, dollars(status.usedToday), dollars(current.auto.dailyUsd))} <SpendMeter spent={status.usedToday} cap={current.auto.dailyUsd}/></p>}
        </>}
        {rows.every(Boolean) && !amountWrong && !reachable && <p className="error" role="status">{uiText(en.relay_auto_none)}</p>}
      </>}
      <p className="muted">{uiText(automatic ? en.relay_editing_note : en.orbit_summarizes_locally_with_excerpts_it_can_retry_a)}</p>
      <div className="form-actions">
        {current && <button type="button" className="secondary" disabled={unavailable} onClick={() => void save(null)}>{uiText(en.turn_off)}</button>}
        <button type="button" className="primary" disabled={unavailable || !next} onClick={() => next && void save(next)}>
          {current ? uiText(en.save_order) : uiText(en.turn_on_relay)}</button>
      </div>
    </>}
    {notice && <p role="status">{notice}</p>}
    {status && <div><strong>{uiText(en.relay_recent)}</strong><RelayLog log={status.log}/></div>}
  </AdvancedGroup>;
}
