import * as en from './locales/en';
import { interfaceLanguage, message as uiText, translatedLibraryFileImportIssue, translatedLibraryImportIssue, translatedSetupIssue } from './locale';
import { Note } from './text';
import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import type { AppData, PhoneHealth, PhoneCheck, PhoneStatus, SetupReply } from '../shared';
import { Icon } from './visuals';
import { HistoryPicker } from './history-picker';
import { ErrorNote } from './error-note';
import { moveFocus } from './keyboard';
import { rememberOpener } from './focus-return';
import { useTabFade } from './motion';
import { itemName } from './personal';
import { phoneDot } from './phone-health';
import { PhoneChats } from './phone-chats';
// Loaded on first use to keep the main bundle small.
const Plugins = lazy(() => import('./plugins').then(module => ({ default: module.Plugins })));

export function Library({ data, update, close, usePrompt, openChat, initial = 'prompts', reviewPlugin = false }: {
  data: AppData; update: React.Dispatch<React.SetStateAction<AppData>>; close: () => void; usePrompt: (value: string) => void; openChat?: (id: string) => void;
  initial?: 'prompts' | 'persona' | 'backups' | 'plugins'; reviewPlugin?: boolean;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const restore = rememberOpener();
    const page = heading.current?.closest('section');
    heading.current?.focus();
    return () => {
      if (document.activeElement === document.body || page?.contains(document.activeElement)) restore();
    };
  }, []);
  const [tab, setTab] = useState(initial);
  const panel = useTabFade(tab);
  const [code, setCode] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState(false);
  const [backupPending, setBackupPending] = useState(false);
  const [saving, setSaving] = useState(false);
  const blocked = backupPending || saving;
  const [codeInvalid, setCodeInvalid] = useState(false);
  const codeField = useRef<HTMLTextAreaElement>(null);
  function note(text: string, failed = false) { setStatus(text); setError(failed); }
  async function submit(message: string, work: () => Promise<void>) {
    if (blocked) return;
    setSaving(true);
    note(message);
    try { await work(); }
    catch { note(uiText(en.library_change_unconfirmed), true); }
    finally { setSaving(false); }
  }
  async function fromCode() {
    if (tab === 'backups' || tab === 'plugins') return;
    const result = await window.orbit.importCode(tab, code);
    if (!result.ok) { note(translatedLibraryImportIssue(result), true); setCodeInvalid(true); codeField.current?.focus(); return; }
    setCodeInvalid(false);
    update(result.value); setCode(''); note(tab === 'prompts' ? uiText(en.library_prompt_pack_imported) : uiText(en.library_persona_added));
  }
  async function copy(type: 'prompts' | 'persona', name?: string) {
    const result = await window.orbit.copyShareCode(type, name)
      .catch(() => ({ ok: false as const, error: uiText(en.library_share_copy_failure, uiText(en.library_share_code_noun)) }));
    note(result.ok ? uiText(en.library_code_copied) : result.error, !result.ok);
  }
  async function importSession() {
    const openError = uiText(en.library_file_not_open);
    setBackupPending(true);
    note(uiText(en.library_choose_session));
    const result = await window.orbit.importSession()
      .catch(() => ({ ok: false as const, error: openError }));
    setBackupPending(false);
    if (!result.ok) { note(translatedLibraryFileImportIssue(result), true); return; }
    if (!result.value) { note(''); return; }
    update(result.value.data);
    if (result.value.added && openChat) { openChat(result.value.id); return; }
    note(result.value.added ? uiText(en.review_copy_56, result.value.title) : uiText(en.library_title_in_history, result.value.title));
  }
  async function importBackup() {
    const openError = uiText(en.library_file_not_open);
    setBackupPending(true);
    note(uiText(en.library_choose_backup));
    const result = await window.orbit.importBackup()
      .catch(() => ({ ok: false as const, error: openError }));
    setBackupPending(false);
    if (!result.ok) { note(translatedLibraryFileImportIssue(result), true); return; }
    if (result.value) {
      update(result.value.data);
      note(uiText(en.library_imported_backup_count, result.value.added, result.value.skipped));
    } else note('');
  }
  return <section className="settings scroll library-page" aria-labelledby="library-title"><div className="page-inner">
    <div className="page-heading"><div><h1 id="library-title" tabIndex={-1} ref={heading}>{uiText(en.library)}</h1><p>{uiText(en.keep_the_prompts_personas_and_tools_you_use_again)}</p></div><button className="icon-plain" aria-label={uiText(en.close_library)} title={uiText(en.close_library)} onClick={close}><Icon name="close"/></button></div>
    <div className="segment library-tabs" role="group" aria-label={uiText(en.library_section)} onKeyDown={event => moveFocus(event, 'horizontal')}>{(['prompts', 'persona', 'plugins', 'backups'] as const).map(value => <button key={value} className={value === tab ? 'selected' : ''} disabled={blocked} aria-pressed={value === tab} onClick={() => { setTab(value); setCode(''); setCodeInvalid(false); note(''); }}>{value === 'persona' ? uiText(en.personas) : value === 'backups' ? uiText(en.chat_backups) : value === 'plugins' ? uiText(en.plugins) : uiText(en.saved_prompts)}</button>)}</div>
    {status && (error ? <ErrorNote id="library-error" error={status}/> : <p className="page-notice" role="status">{status}</p>)}
    <div ref={panel}>
    {tab === 'prompts' && <>
      <section className="setting-card"><div className="section-label"><div><h2>{uiText(en.saved_prompts)}</h2><p>{uiText(en.use_a_prompt_to_put_it_in_the_composer)}</p></div></div>
        <div className="saved-list" aria-busy={saving}>{data.prompts.map(prompt => <button key={prompt.text} className="saved-item" aria-label={uiText(en.library_use_prompt, [prompt.title, prompt.text].filter(Boolean).join(' '))} onClick={() => usePrompt(prompt.text)}><span><strong>{prompt.title}</strong>{' '}<small>{prompt.text}</small></span><Icon name="send" size={16}/></button>)}
          {!data.prompts.length && <p className="muted library-empty">{uiText(en.no_saved_prompts_yet_write_one_and_choose_save)}</p>}</div>
        <form className="prompt-editor" onSubmit={event => {
          event.preventDefault();
          void submit(uiText(en.library_saving_prompt), async () => {
            const result = await window.orbit.savePrompt({ title, text: body });
            if (!result.ok) { note(result.error, true); return; }
            update(result.value); setTitle(''); setBody(''); note(uiText(en.library_prompt_saved));
          });
        }}>
          <label>{uiText(en.title)}<input disabled={saving} value={title} onChange={event => setTitle(event.target.value)} maxLength={60} placeholder={uiText(en.optional_name)}/></label>
          <label>{uiText(en.prompt)}<textarea disabled={saving} value={body} onChange={event => setBody(event.target.value)} maxLength={4000} rows={2} placeholder={uiText(en.enter_a_prompt_you_use_often)}/></label>
          <div className="form-actions"><button type="button" className="secondary" disabled={saving || !data.prompts.length} aria-describedby={data.prompts.length ? undefined : 'prompt-pack-reason'} onClick={() => void copy('prompts')}>{uiText(en.copy_prompt_pack)}</button><button className="primary" disabled={saving || !body.trim()} aria-describedby={body.trim() ? undefined : 'save-prompt-reason'}>{uiText(en.save_prompt)}</button></div>
          {!data.prompts.length && <p id="prompt-pack-reason" className="visually-hidden">{uiText(en.save_a_prompt_first_to_copy_a_prompt_pack)}</p>}
          {!body.trim() && <p id="save-prompt-reason" className="visually-hidden">{uiText(en.enter_a_prompt_to_save_it)}</p>}
        </form>
      </section>
    </>}
    {tab === 'persona' && <section className="setting-card"><div className="section-label"><div><h2>{uiText(en.personas)}</h2><p>{uiText(en.choose_the_instructions_to_use_for_new_chats)}</p></div></div><div className="saved-list">
      {data.personas.map(persona => <div className="persona-item" key={persona.name}><span><strong>{persona.name}</strong><small>{persona.tagline || uiText(en.imported_orbit_persona)}</small></span><button className="secondary" disabled={saving} aria-label={uiText(en.library_copy_persona, itemName(persona.name))} onClick={() => void copy('persona', persona.name)}>{uiText(en.copy_code)}</button><button className="primary" disabled={saving} aria-label={uiText(persona.name === data.activePersona ? en.library_persona_in_use : en.library_persona_use_new, itemName(persona.name))} aria-pressed={persona.name === data.activePersona} onClick={() => {
        void submit(uiText(en.library_persona_updating), async () => {
          const result = await window.orbit.persona(persona.name === data.activePersona ? undefined : persona.name);
          if (result.ok) { update(result.value); note(''); }
          else note(result.error, true);
        });
      }}>{persona.name === data.activePersona ? uiText(en.in_use) : uiText(en.use_in_new_chats)}</button></div>)}
      {!data.personas.length && <p className="muted library-empty">{uiText(en.no_personas_yet_copy_a_persona_code_from_orbit)}</p>}
    </div></section>}
    {tab === 'plugins' && <Suspense fallback={<p className="muted" role="status">{uiText(en.loading_plugins)}</p>}><Plugins note={note} initialReview={reviewPlugin}/></Suspense>}
    {tab === 'plugins' ? null : tab !== 'backups' ? <details key={tab} className="setting-card library-import"
      open={tab === 'persona' && !data.personas.length}>
      <summary>{tab === 'prompts' ? uiText(en.import_a_prompt_pack) : uiText(en.import_a_persona)}</summary>
      <form className="prompt-editor" onSubmit={event => {
        event.preventDefault(); void submit(uiText(en.library_checking_code), fromCode);
      }}>
        <label>{tab === 'prompts' ? uiText(en.import_an_orbit_prompt_pack) : uiText(en.import_an_orbit_persona)}<textarea ref={codeField} readOnly={saving} value={code} aria-invalid={codeInvalid || undefined} aria-describedby={codeInvalid && error ? 'library-error' : undefined}
          onChange={event => { setCode(event.target.value); setCodeInvalid(false); }} placeholder={tab === 'prompts' ? uiText(en.orbit_prompts_v1) : uiText(en.orbit_persona_v1)} rows={2} maxLength={124000}/></label>
        <div className="form-actions align-end"><button className="primary" disabled={saving || !code.trim()} aria-describedby={code.trim() ? undefined : 'import-code-reason'}>{uiText(en.import_code)}</button></div>
        {!code.trim() && <p id="import-code-reason" className="visually-hidden">{uiText(en.paste_a_share_code_to_import_it)}</p>}
      </form>
    </details> : <section className="setting-card"><div className="section-label"><div><h2>{uiText(en.import_android_chats)}</h2><p>{uiText(en.choose_an_orbit_chat_backup_json_file_existing_chats)}</p></div></div><button className="primary" disabled={backupPending} onClick={() => void importBackup()}>{uiText(en.choose_a_backup)}</button></section>}
    {tab === 'backups' && <HistoryPicker blocked={blocked} busy={setBackupPending} update={update} open={openChat}/>}
    {tab === 'backups' && <details className="setting-card library-import"><summary>{uiText(en.import_a_session_file)}</summary><div className="section-label"><div><h2>{uiText(en.continue_a_claude_code_or_codex_session)}</h2><Note className="">{uiText(en.choose_a_session_file_jsonl_claude_code_keeps_them)}</Note></div></div><button className="secondary" disabled={backupPending} onClick={() => void importSession()}>{uiText(en.choose_a_session)}</button></details>}
    </div>
  </div></section>;
}

type PhoneResult = SetupReply<PhoneStatus>;
const phoneRefreshFailed = en.phone_refresh_failed;

function ago(time?: number) {
  if (!time) return uiText(en.phone_never_connected);
  const minutes = Math.round((Date.now() - time) / 60_000);
  return minutes < 1 ? uiText(en.phone_seen_now) : minutes < 60 ? uiText(en.phone_seen_minutes, minutes)
    : uiText(en.phone_seen_date, new Date(time).toLocaleDateString(interfaceLanguage() === 'zh-CN' ? 'zh-CN' : undefined));
}

export const pairingExpiredNote = en.phone_pairing_expired;

/** True once a pairing code that was on screen has run out without a phone using it. */
export function pairingExpired(showing: boolean, shownUntil: number | undefined, now: number) {
  return !showing && shownUntil !== undefined && shownUntil <= now;
}

/** Pair Pagoda Android with this PC, choose the folders it may work in, and revoke phones. */
export function Phone({ close, onHealth }: { close: () => void; onHealth?: (value: PhoneHealth) => void }) {
  const [status, setStatus] = useState<PhoneStatus>();
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const request = useRef(0);
  const [now, setNow] = useState(Date.now());
  const [shownUntil, setShownUntil] = useState<number>();
  /** No phone has got through for a while, so the firewall or the network may be in the way. */
  const [unreached, setUnreached] = useState(false);
  const [checked, setChecked] = useState<PhoneCheck>();
  function show(result: PhoneResult) {
    if (result.ok) {
      setStatus(result.value); onHealth?.(phoneDot(result.value)); setNotice(result.value.error ? translatedSetupIssue({ ...result.value, error: result.value.error }) : '');
      const offer = result.value.offer;
      // Remember when the last code ran out, so an expired code is explained instead of silently vanishing.
      setShownUntil(previous => offer ? offer.expires : previous !== undefined && previous <= Date.now() ? previous : undefined);
    }
    else setNotice(translatedSetupIssue(result));
  }
  async function refresh() {
    const order = ++request.current;
    const result = await window.orbit.phoneStatus(true).catch(() => ({ ok: false as const, error: uiText(phoneRefreshFailed) }));
    if (request.current !== order) return;
    setRefreshFailed(!result.ok);
    show(result);
  }
  async function act(work: () => Promise<PhoneResult>) {
    if (busy) return;
    request.current++;
    setBusy(true);
    try {
      const result = await work().catch(() => ({ ok: false as const, error: uiText(en.phone_change_failed) }));
      if (result.ok) {
        request.current++;
        setRefreshFailed(false);
      }
      show(result);
    } finally { setBusy(false); }
  }
  useEffect(() => {
    void refresh();
    const stop = window.orbit.onPhone(() => void refresh());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => { request.current++; stop(); clearInterval(timer); };
  }, []);
  const offer = status?.offer && status.offer.expires > now ? status.offer : undefined;
  const left = offer ? Math.max(0, Math.round((offer.expires - now) / 1000)) : 0;
  const expired = pairingExpired(Boolean(offer), shownUntil, now);
  const away = Boolean(status?.listening && status.devices?.length && !status.devices.some(device => device.connected));
  const code = offer?.qr;
  useEffect(() => {
    setUnreached(false);
    setChecked(undefined);
    if (!code && !away) return;
    const from = Date.now();
    const timer = setTimeout(() => void window.orbit.phoneStatus().then(result => {
      if (result.ok && !((result.value.knocked ?? 0) >= from)) setUnreached(true);
    }).catch(() => undefined), code ? 25_000 : 30_000);
    return () => clearTimeout(timer);
  }, [code, away]);
  async function check() {
    setBusy(true);
    const result = await window.orbit.phoneCheck().catch(() => undefined);
    setBusy(false);
    if (result?.ok) setChecked(result.value); else setNotice(uiText(en.phone_check_failed));
  }
  /** One click: a code is of no use while phones can't connect. */
  async function pair(): Promise<PhoneResult> {
    if (!status?.listening) {
      const on = await window.orbit.phoneSettings({ enabled: true });
      if (!on.ok || !on.value.listening) return on;
    }
    return window.orbit.phonePair();
  }
  return <section className="settings scroll phone-page" aria-labelledby="phone-title"><div className="page-inner">
    <div className="page-heading"><div><h1 id="phone-title">{uiText(en.phone)}</h1><p>{uiText(en.start_and_follow_tasks_from_orbit_on_android_review)}</p></div><button className="icon-plain" aria-label={uiText(en.close_phone)} title={uiText(en.close_phone)} onClick={close}><Icon name="close"/></button></div>
    {notice && <ErrorNote error={notice}/>}
    {refreshFailed && <button type="button" className="secondary phone-retry" disabled={busy} onClick={() => {
      setRefreshFailed(false); setNotice(''); void refresh();
    }}>{uiText(en.try_again)}</button>}
    {!status ? (!refreshFailed && <p className="setting-card muted" role="status">{uiText(en.checking_phone_access)}</p>)
      : !status.available ? (!notice && <p className="setting-card muted">{uiText(en.phone_pairing_is_not_available_on_this_pc)}</p>) : <>
    <section className="setting-card phone-access">
      <div className="section-label"><div><h2>{uiText(en.phone_access)}</h2>
        <p role="status">{status.listening ? uiText(en.on_paired_phones_can_reach_this_pc) : uiText(en.off_nothing_on_this_pc_listens_for_phones)}</p></div></div>
      <label className="checkbox"><input type="checkbox" role="switch" checked={Boolean(status?.enabled)} disabled={busy || !status}
        onChange={event => void act(() => window.orbit.phoneSettings({ enabled: event.target.checked }))}/>{uiText(en.let_paired_phones_connect)}</label>
      <details className="phone-network"><summary>{uiText(en.network_and_task_access)}</summary>
      {status.listening && <p className="muted">{uiText(en.listening_on_port, status.port)}</p>}
      <div className="settings-toggle"><label className="checkbox"><input type="checkbox" checked={Boolean(status?.fleetAccess)} disabled={busy || !status}
        onChange={event => void act(() => window.orbit.phoneSettings({ fleetAccess: event.target.checked }))}/>{uiText(en.allow_fleet_access)}</label>
      <Note className="muted font-note">{uiText(en.paired_phones_can_control_text_tasks_and_tasks_in)}</Note></div>
      <div className="settings-toggle"><label className="checkbox"><input type="checkbox" checked={Boolean(status?.approveResults)} disabled={busy || !status || (!status.fleetAccess && !status.approveResults)}
        onChange={event => void act(() => window.orbit.phoneSettings({ approveResults: event.target.checked }))}/>{uiText(en.phone_approve_results)}</label>
      <Note className="muted font-note">{uiText(en.phone_approve_results_help)}</Note></div>
      <div className="settings-toggle"><label className="checkbox"><input type="checkbox" checked={Boolean(status?.approveSettings)} disabled={busy || !status}
        onChange={event => void act(() => window.orbit.phoneSettings({ approveSettings: event.target.checked }))}/>{uiText(en.phone_approve_settings)}</label>
      <Note className="muted font-note">{uiText(en.phone_approve_settings_help)}</Note></div>
      <div className="settings-toggle"><label className="checkbox"><input type="checkbox" checked={Boolean(status?.approvePulls)} disabled={busy || !status || (!status.fleetAccess && !status.approvePulls)}
        onChange={event => void act(() => window.orbit.phoneSettings({ approvePulls: event.target.checked }))}/>{uiText(en.phone_approve_pulls)}</label>
      <Note className="muted font-note">{uiText(en.phone_approve_pulls_help)}</Note></div>
      <div className="settings-toggle"><label className="checkbox"><input type="checkbox" checked={Boolean(status?.tailnet)} disabled={busy || !status}
        onChange={event => void act(() => window.orbit.phoneSettings({ tailnet: event.target.checked }))}/>{uiText(en.also_accept_phones_on_my_tailscale_network)}</label>
      <Note className="muted font-note">{uiText(en.off_by_default_with_it_on_phones_signed_in)}</Note></div>
      </details>
    </section>
    <section className="setting-card">
      <div className="section-label"><div><h2>{uiText(en.pair_a_phone)}</h2><Note className="">{uiText(en.open_orbit_desktop_from_your_profile_on_android_scan)}</Note></div></div>
      {offer && status?.qr ? <div className="phone-pairing">
        <svg className="phone-qr" role="img" aria-label={uiText(en.pairing_code)} viewBox={'-4 -4 ' + (status.qr.size + 8) + ' ' + (status.qr.size + 8)} shapeRendering="crispEdges">
          <rect x="-4" y="-4" width={status.qr.size + 8} height={status.qr.size + 8} fill="#ffffff"/><path d={status.qr.path} fill="#000000"/></svg>
        <div><p role="status">{uiText(en.expires_in, Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0'))}</p>
          <p>{uiText(en.pc_fingerprint)}<br/><strong className="mono">{offer.fingerprint}</strong></p>
          {!status.hosts?.length && <p className="error" role="alert">{uiText(en.this_pc_has_no_local_network_address_connect_to)}</p>}
          <div className="form-actions"><button className="secondary" onClick={() => void window.orbit.copy(offer.qr).then(result => {
            setNotice(result.ok ? '' : result.error);
          }).catch(() => setNotice(uiText(en.phone_copy_code_failed)))}><Icon name="copy"/>{uiText(en.copy_as_text)}</button>
            <button className="secondary" disabled={busy} onClick={() => void act(() => window.orbit.phoneCancelPair())}>{uiText(en.cancel)}</button></div></div>
      </div> : <>
        {expired && <p className="muted" role="status">{uiText(pairingExpiredNote)}</p>}
        <button className="primary" disabled={busy} aria-describedby={status?.listening ? undefined : 'pair-reason'}
          onClick={() => void act(pair)}>{uiText(en.show_pairing_code)}</button></>}
      {!status?.listening && <p id="pair-reason" className="muted">{uiText(en.phone_pair_turns_on)}</p>}
      {unreached && (offer || away) && <div className="phone-unreached">
        <p role="status">{uiText(window.orbit.platform === 'win32' ? en.phone_unreached : en.phone_unreached_other)}</p>
        <div className="form-actions">
          <button type="button" className="secondary" disabled={busy} onClick={() => void check()}>{uiText(en.phone_check)}</button>
          {window.orbit.platform === 'win32' && <button type="button" className="secondary" disabled={busy} onClick={() => void window.orbit.phoneFirewall().then(result => {
            if (!result.ok) setNotice(uiText(en.phone_firewall_failed));
          }).catch(() => setNotice(uiText(en.phone_firewall_failed)))}>{uiText(en.phone_open_firewall)}</button>}
        </div>
        {checked && <p role="status">{uiText(!checked.answers ? en.phone_check_silent : checked.network === 'public' ? en.phone_check_public
          : checked.network === 'private' ? en.phone_check_private : en.phone_check_unknown)}</p>}
      </div>}
    </section>
    <section className="setting-card">
      <div className="section-label"><div><h2>{uiText(en.paired_phones)}</h2><p>{uiText(en.check_that_the_code_matches_the_one_your_phone)}</p></div></div>
      {status?.devices?.length ? <ul className="phone-list">{status.devices.map(device => <li key={device.id}><span><strong>{device.name}</strong>
        <span className="muted">{device.connected ? uiText(en.connected_now) : ago(device.lastSeen)} · {device.fingerprint}</span>
        {!device.connected && (status.listening || !status.enabled) && <span className="muted">{status.listening
          ? uiText(en.phone_reconnect_network) : uiText(en.phone_reconnect_off, uiText(en.let_paired_phones_connect))}</span>}</span>
        <button className="secondary danger-text" disabled={busy} aria-label={uiText(en.phone_revoke_access, itemName(device.name))} onClick={() => void act(() => window.orbit.phoneRevoke(device.id))}>{uiText(en.revoke)}</button></li>)}</ul>
        : <p className="muted">{uiText(en.no_phones_are_paired)}</p>}
    </section>
    <section className="setting-card">
      <div className="section-label"><div><h2>{uiText(en.folders_your_phone_can_use)}</h2><p>{uiText(en.phone_coding_tasks_stay_in_shared_folders_task_controls)}</p></div></div>
      {status?.folders?.length ? <ul className="phone-list">{status.folders.map(folder => <li key={folder.id}><span><strong>{folder.name}</strong><span className="muted">{folder.path}</span></span>
        <button className="secondary" disabled={busy} aria-label={uiText(en.phone_remove_folder, itemName(folder.name))} onClick={() => void act(() => window.orbit.phoneRemoveFolder(folder.id))}>{uiText(en.remove)}</button></li>)}</ul>
        : <p className="muted">{uiText(en.no_folders_yet_choose_add_a_folder_to_let)}</p>}
      <button className="secondary phone-add-folder" disabled={busy || !status} onClick={() => void act(() => window.orbit.phoneAddFolder())}><Icon name="plus"/>{uiText(en.add_a_folder)}</button>
    </section>
    <section className="setting-card" aria-labelledby="phone-models">
      <div className="section-label"><div><h2 id="phone-models">{uiText(en.phone_models)}</h2><p>{uiText(en.phone_models_intro)}</p></div></div>
      <div className="settings-toggle"><label className="checkbox"><input type="checkbox" role="switch" checked={Boolean(status?.models)} disabled={busy || !status} aria-describedby="phone-models-help"
        onChange={event => void act(() => window.orbit.phoneSettings({ models: event.target.checked }))}/>{uiText(en.phone_models_switch)}</label>
      <Note id="phone-models-help" className="muted font-note">{uiText(en.phone_models_help)}</Note></div>
    </section>
    <PhoneChats on={Boolean(status?.chatSync)} busy={busy || !status} change={chatSync => void act(() => window.orbit.phoneSettings({ chatSync }))}/>
    </>}
  </div></section>;
}
