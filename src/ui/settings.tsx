import * as en from './locales/en';
import { CloudNote } from './cloud-note';
import { asChoice, chooseLanguage, interfaceLanguage, interpolate, languageChoice, message as uiText, translatedIssue, translatedSetupIssue } from './locale';
import { Note } from './text';
import { afterRelayEdit, relayRoute } from '../relay';
import { useEffect, useRef, useState, type FormEvent, type UIEvent } from 'react';
import { useSystemCalm } from './motion';
import { OllamaSetup } from './ollama-setup';
import RelaySettings from './relay-settings';
import { CodexSignIn } from './codex-sign-in';
import { rememberOpener } from './focus-return';
import { openedForSection } from './settings-focus';
import { ErrorNote } from './error-note';
import { accentNames, defaultAccent, defaultContinuity, noticeSounds, presets, requiresProviderKey, readingFontNames, stallChoices, themeNames, zoomLevels, type Accent, type AppData,
  type Connection, type ReadingFont, type SetupFailure, type Theme, type Thread, type Zoom } from '../shared';
import { ArchivedChats, Memory, Personal } from './personal';
import { ProfileSettings } from './profiles';
import { Icon } from './visuals';
import { Advanced } from './advanced';
import { OpenSourceLicenses } from './licenses';
import { normalizeBaseUrl } from '../base-url';
import { quickConflict, quickDefault, quickKeys, snipKeys, type QuickOptions } from '../quick-ask';
import { connectionTestMessage, connectionTestSuccess, shortcutMessage } from '../friendly-error';
import { voiceHint } from './voice-input';
import { DriveSettings } from './drive-settings';
import { FullAutonomySetting } from './fleet-lead';
import { SettingsAgent } from './settings-agent';
import { FleetKeys, McpServers } from './fleet-keys';
import { GrantList } from './grants';
import { NeverRunSettings } from './never-run';
import { checkDraft } from './connection-check';
import { codeFonts, codeSizes, fontNameLimit, interfaceFonts, sanitizeFontName, type FontPrefs } from '../preferences';

const soundLabels = { never: en.notice_never, background: en.notice_background, always: en.notice_always } as const;
const otherFont = '\u0000other';
const translatedThemeNames = { system: en.label_system, dark: en.label_night, light: en.label_paper, midnight: en.label_midnight } as const;

const translatedAccentNames = { signal: en.label_signal, sun: en.label_sun, tide: en.label_tide, nebula: en.label_nebula, ember: en.label_ember, glacier: en.label_glacier } as const;

const translatedReadingFontNames = { sans: en.label_sans, serif: en.label_serif } as const;

function FontPicker({ id, label, value, choices, save }: {
  id: 'font-interface-font' | 'font-code-font'; label: string; value?: string; choices: readonly string[]; save: (name: string | undefined) => Promise<string | undefined>;
}) {
  const listed = !value || choices.includes(value);
  const [other, setOther] = useState(!listed);
  const [text, setText] = useState(listed ? '' : value ?? '');
  const [error, setError] = useState('');
  async function choose(name: string | undefined) {
    setError((await save(name)) ?? '');
  }
  function applyOther(event: FormEvent) {
    event.preventDefault();
    const name = sanitizeFontName(text);
    if (!name) { setError(uiText(en.label_use_up_to_0_letters_digits_spaces_or_hyphens, fontNameLimit)); return; }
    setText(name);
    void choose(name);
  }
  return <div className="appearance-row font-row">
    <strong><label htmlFor={id}>{label}</label></strong>
    <select id={id} value={other ? otherFont : value ?? ''} onChange={event => {
      const next = event.target.value;
      if (next === otherFont) { setOther(true); setError(''); return; }
      setOther(false); setText('');
      void choose(next || undefined);
    }}>
      <option value="">{uiText(en.msg_default)}</option>
      {choices.map(name => <option key={name} value={name} style={{ fontFamily: '"' + name + '"' }}>{name}</option>)}
      <option value={otherFont}>{uiText(en.other_installed_font)}</option>
    </select>
    {other && <form className="font-other" onSubmit={applyOther}>
      <input aria-label={uiText(en.label_0_name, label)} value={text} maxLength={fontNameLimit} placeholder={uiText(en.font_name_for_example_aptos)}
        aria-invalid={Boolean(error)} aria-describedby={error ? id + '-error' : undefined} onChange={event => { setText(event.target.value); setError(''); }}/>
      <button className="secondary">{uiText(en.use_font)}</button>
    </form>}
    {error && <ErrorNote id={id + '-error'} error={error}/>}
  </div>;
}

function draftConnection(kind: Connection['kind'] = 'lmstudio'): Connection {
  return { id: '', kind, name: presets[kind].label, url: presets[kind].url, model: kind === 'codex' ? 'default' : '' };
}


/** Heading ids of the settings sections, in page order, with their names in the section list. */
export const settingsSections = [
  ['settings-general', en.general], ['settings-agent', en.settings_agent_title], ['settings-connection', en.models],
  ['settings-keys', en.fleet_keys], ['settings-mcp', en.mcp_servers], ['drive-title', en.drive_for_windows],
  ['settings-approvals', en.workspace_approvals], ['settings-continuity', en.keep_work_going], ['settings-appearance', en.appearance],
  ['settings-profile', en.personal], ['settings-memory', en.memory], ['settings-profiles', en.profiles], ['settings-archive', en.archived_chats],
  ['settings-about', en.about_orbit],
] as const;

/** Drive only works on Windows, so the list leaves it out elsewhere. */
export const shownSections = (platform = typeof window === 'undefined' ? undefined : window.orbit?.platform) =>
  settingsSections.filter(([id]) => id !== 'drive-title' || !platform || platform === 'win32');

export const sourceCode = (version: string) => 'https://github.com/orcaonmars/orbit-desktop/tree/v' + version;

export default function Settings({ data, voiceMissing, update, close, runSetup, unarchive, deleteChat, openWhatsNew, focusDrive, onDriveFocus }: {
  data: AppData; voiceMissing: boolean; update: (next: AppData | ((current: AppData) => AppData)) => void; close: () => void; runSetup: () => void;
  focusDrive?: boolean; onDriveFocus?: () => void;
  unarchive: (chat: Thread) => void | Promise<string | undefined>; deleteChat: (chat: Thread) => void; openWhatsNew?: () => void;
}) {
  const calm = useSystemCalm();
  // These two forms keep what is being typed, so they start over only when the settings agent changed what they show.
  const latest = useRef(data);
  latest.current = data;
  const [outside, setOutside] = useState({ relay: 0, personal: 0 });
  useEffect(() => window.orbit.onSettingsAgent(next => {
    const moved = (key: 'relay' | 'personal') => Number(JSON.stringify(next[key]) !== JSON.stringify(latest.current[key]));
    const relay = moved('relay'), personal = moved('personal');
    if (relay || personal) setOutside(current => ({ relay: current.relay + relay, personal: current.personal + personal }));
  }), []);
  useEffect(() => {
    if (!focusDrive) return;
    document.getElementById('drive-title')?.focus();
    onDriveFocus?.();
  }, [focusDrive, onDriveFocus]);
  const [quickBusy, setQuickBusy] = useState(false);
  const quick = data.quickAsk ?? quickDefault;
  async function updateQuick(options: QuickOptions) {
    setQuickBusy(true);
    try {
      const result = await window.orbit.quickPreferences(options);
      if (result.ok) update({ ...data, quickAsk: result.value.options, quickAskNotice: result.value.notice });
      else update({ ...data, quickAskNotice: /available shortcuts/i.test(result.error) ? shortcutMessage('invalid', options.key) : result.error });
    } catch { update({ ...data, quickAskNotice: uiText(en.l10n_quick_ask_could_not_save_that_shortcut_try_again) }); }
    finally { setQuickBusy(false); }
  }
  const quickNotice = data.quickAskNotice === quickConflict ? shortcutMessage('taken', quick.key) : data.quickAskNotice;
  const [edit, setEdit] = useState(() => data.connections.find(item => item.id === data.activeConnection) ?? draftConnection());
  const [key, setKey] = useState('');
  // A test that finishes after the form changed describes a connection that is no longer on screen.
  const shown = useRef({ edit, key: '' });
  const [signedIn, setSignedIn] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const disabled = edit.kind === 'codex' ? !signedIn : edit.kind === 'ollama' && !models.includes(edit.model);
  const [notice, setNotice] = useState('');
  const [bad, setBad] = useState(false);
  const [busy, setBusy] = useState(false);
  const failed = bad && !busy && Boolean(notice);
  const [preferenceError, setPreferenceError] = useState('');
  const [diagnosed, setDiagnosed] = useState(false);
  const preferenceFailed = () => setPreferenceError(uiText(en.preference_save_failed));
  const connectionFailed = () => {
    setBusy(false); setBad(true);
    setNotice(uiText(en.settings_connection_confirm_failed));
  };
  shown.current = { edit, key };
  async function connect() {
    if (busy || disabled) return;
    setBusy(true); setBad(false); setNotice('');
    const provider = edit.kind === 'custom' ? edit.name.trim() || en.setup_your_server : presets[edit.kind].label;
    const displayProvider = edit.kind === 'custom' && !edit.name.trim() ? uiText(en.setup_your_server) : provider;
    const model = edit.model.trim();
    const fail = (failure: SetupFailure) => {
      const { error } = failure;
      setBusy(false); setBad(true);
      const message = edit.kind === 'codex' ? error : connectionTestMessage(error, provider, model, edit.kind !== 'ollama');
      // A message that Settings has no closer words for keeps the key it came with.
      setNotice(message === error ? translatedSetupIssue(failure, provider) : localizedConnectionFailure(message, provider, model, displayProvider));
    };
    const result = await checkDraft({ edit, key }, () => shown.current, window.orbit);
    if (result === 'changed') return setBusy(false);
    if (result.models) setModels(result.models);
    if (!result.ok) return fail(result);
    setBusy(false);
    setNotice(interfaceLanguage() === 'en' ? connectionTestSuccess(provider, model || undefined, result.models.length)
      : uiText(model ? en.settings_connection_answered : result.models.length ? en.settings_connection_listed_models : en.settings_connection_no_list, displayProvider, model));
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || disabled) return;
    setBusy(true);
    const result = await window.orbit.saveConnection(edit, key);
    setBusy(false);
    if (!result.ok) { setBad(true); setNotice(result.error); return; }
    setKey('');
    update(current => ({ ...current, activeConnection: result.value.id, relay: afterRelayEdit(current.relay, result.value.id),
      connections: [...current.connections.filter(item => item.id !== result.value.id), result.value] }));
    close();
  }
  async function theme(value: Theme) {
    setPreferenceError('');
    const result = await window.orbit.setTheme(value);
    if (result.ok) update({ ...data, theme: value });
    else setPreferenceError(result.error);
  }
  async function accent(value: Accent) {
    setPreferenceError('');
    const result = await window.orbit.setAccent(value);
    if (result.ok) update({ ...data, accent: value });
    else setPreferenceError(result.error);
  }
  async function readingFont(value: ReadingFont) {
    setPreferenceError('');
    const result = await window.orbit.setReadingFont(value);
    if (result.ok) update({ ...data, readingFont: value });
    else setPreferenceError(result.error);
  }
  const fonts = data.fonts ?? {};
  async function setFonts(next: FontPrefs) {
    setPreferenceError('');
    const result = await window.orbit.setFonts(next).catch(() => undefined);
    if (!result) return uiText(en.l10n_the_font_could_not_be_saved_try_again);
    if (result.ok) { update({ ...data, fonts: result.value }); return undefined; }
    return result.error;
  }
  async function zoom(value: Zoom) {
    setPreferenceError('');
    const result = await window.orbit.setZoom(value);
    if (result.ok) update({ ...data, zoom: value });
    else setPreferenceError(result.error);
  }
  const [current, setCurrent] = useState<string>(settingsSections[0][0]);
  // The section list follows the page: the last section whose heading has reached the top is current.
  function follow(event: UIEvent<HTMLElement>) {
    const top = event.currentTarget.getBoundingClientRect().top + 96;
    let found: string = settingsSections[0][0];
    for (const [id] of shownSections()) {
      const element = document.getElementById(id);
      if (element && element.getBoundingClientRect().top <= top) found = id;
    }
    setCurrent(found);
  }
  function jump(id: string) {
    const target = document.getElementById(id);
    target?.closest('section')?.scrollIntoView({ block: 'start' });
    if (target) { target.tabIndex = -1; target.focus({ preventScroll: true }); }
    setCurrent(id);
  }
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const restore = rememberOpener();
    // Opened for one section: that section's effect above already moved focus there.
    if (!openedForSection() && !focusDrive) heading.current?.focus();
    return restore;
  }, []);
  return <section className="settings scroll" aria-labelledby="settings-heading" onScroll={follow}>
    <div className="page-inner">
      <div className="page-heading"><div><h1 id="settings-heading" tabIndex={-1} ref={heading}>{uiText(en.settings)}</h1><p>{uiText(en.manage_your_model_connections_and_orbit_s_appearance)}</p></div>
        <button className="icon-plain" aria-label={uiText(en.close_settings)} title={uiText(en.close_settings)} onClick={close}><Icon name="close"/></button>
      </div>
      {preferenceError && <div className="preference-error">
        <ErrorNote error={preferenceError}/>
        <button type="button" className="secondary" onClick={() => setPreferenceError('')}>{uiText(en.dismiss)}</button>
      </div>}
      <div className="settings-layout">
      <nav className="settings-nav" aria-label={uiText(en.settings_sections)}>
        {/* On a narrow page the list scrolls sideways, and the browser takes one visible pixel of a button for enough. */}
        {shownSections().map(([id, label]) => <button type="button" key={id} aria-current={current === id ? 'true' : undefined}
          onFocus={event => event.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' })} onClick={() => jump(id)}>{uiText(label)}</button>)}
      </nav>
      <div className="settings-sections">
      <section className="setting-card general-settings" role="group" aria-labelledby="settings-general">
        <div className="section-label"><div><h2 id="settings-general">{uiText(en.general)}</h2></div></div>
        <div className="quick-settings" role="group" aria-label={uiText(en.quick_ask)}>
          <label className="checkbox"><input type="checkbox" role="switch" checked={quick.enabled} disabled={quickBusy}
            onChange={event => void updateQuick({ ...quick, enabled: event.target.checked })}/>{uiText(en.quick_ask)}</label>
          <p className="muted">{uiText(en.open_a_small_orbit_window_from_any_app_with)}</p>
          <label>{uiText(en.quick_ask_shortcut)}<select value={quick.key} disabled={quickBusy}
            aria-describedby={data.quickAskNotice ? 'quick-ask-notice' : undefined} onChange={event => {
            const key = quickKeys.find(item => item === event.target.value);
            if (key) void updateQuick({ ...quick, key });
          }}>{quickKeys.map(key => <option key={key}>{key}</option>)}</select></label>
          {quickNotice && <p className="error" role="alert" id="quick-ask-notice">{quickNotice}</p>}
        </div>
        <div className="quick-settings" role="group" aria-label={uiText(en.snip_to_ask)}>
          <label className="checkbox"><input type="checkbox" role="switch" checked={quick.enabled && quick.snip === true}
            disabled={quickBusy || !quick.enabled} onChange={event => void updateQuick({ ...quick, snip: event.target.checked })}/>{uiText(en.snip_to_ask)}</label>
          <p className="muted">{uiText(quick.enabled ? en.drag_over_part_of_the_window_you_re_using : en.turn_on_quick_ask_first)}</p>
          <label>{uiText(en.snip_shortcut)}<select value={quick.snipKey ?? snipKeys[0]} disabled={quickBusy || !quick.enabled}
            aria-describedby={data.quickAskNotice ? 'quick-ask-notice' : undefined} onChange={event => {
            const snipKey = snipKeys.find(item => item === event.target.value);
            if (snipKey) void updateQuick({ ...quick, snipKey });
          }}>{snipKeys.map(key => <option key={key}>{key}</option>)}</select></label>
        </div>
        <div className="quick-settings" role="group" aria-label={uiText(en.notifications)}>
          <label>{uiText(en.notice_sound)}<select value={data.noticeSound ?? 'never'} aria-describedby="notice-sound-note" onChange={event => {
            const noticeSound = noticeSounds.find(item => item === event.target.value)!;
            void window.orbit.setNoticeSound(noticeSound).then(result => result.ok ? update(current => ({ ...current, noticeSound })) : setPreferenceError(result.error)).catch(preferenceFailed);
          }}>{noticeSounds.map(value => <option key={value} value={value}>{uiText(soundLabels[value])}</option>)}</select></label>
          <p className="muted" id="notice-sound-note">{uiText(en.notice_note)}</p>
        </div>
        {voiceMissing && <p className="muted">{uiText(voiceHint)}</p>}
      </section>
      <SettingsAgent/>
      <section className="setting-card" role="group" aria-labelledby="settings-connection">
        <div className="section-label"><div><h2 id="settings-connection">{uiText(en.models)}</h2><p>{uiText(en.connect_to_a_model_you_already_use)}</p></div></div>
        <form id="connection-form" onSubmit={event => void save(event).catch(connectionFailed)} onChange={() => setNotice('')}>
          <div className="form-grid" role="group" aria-label={uiText(en.connection_details)} aria-busy={busy}>
            <label>{uiText(en.provider)}<select disabled={busy} value={edit.kind} onChange={event => { setEdit(draftConnection(event.target.value as Connection['kind'])); setKey(''); setSignedIn(false); setModels([]); setNotice(''); }}>
              {Object.entries(presets).map(([kind, spec]) => <option key={kind} value={kind}>{spec.label}</option>)}
            </select></label>
            <label>{uiText(en.connection_name)}<input value={edit.name} maxLength={80} onChange={event => setEdit({ ...edit, name: event.target.value })}/></label>
            {edit.kind === 'codex' ? <CodexSignIn disabled={busy} onReady={setSignedIn}/> : <label className="wide">{uiText(en.base_url)}<input value={edit.url} aria-describedby={failed ? 'connection-notice' : undefined} readOnly={edit.kind !== 'custom'} placeholder={uiText(en.http_localhost_8000_v1)} id="connection-url" onBlur={() => { const url = normalizeBaseUrl(edit.url); if (edit.kind === 'custom' && url !== edit.url) setEdit({ ...edit, url }); }} onChange={event => setEdit({ ...edit, url: event.target.value })}/></label>}
            {edit.kind === 'ollama' ? <>
              <OllamaSetup disabled={busy} onModels={(list, preferred) => {
                setModels(list); setNotice('');
                if (list.length) setEdit(current => ({ ...current, model: preferred ?? (list.includes(current.model) ? current.model : list[0]) }));
              }}>
                <label>{uiText(en.installed_model)}<select disabled={busy || !models.length}
                  value={models.includes(edit.model) ? edit.model : ''}
                  onChange={event => { setEdit({ ...edit, model: event.target.value }); setNotice(''); }}>
                  <option value="" disabled>{uiText(en.choose_a_model)}</option>
                  {models.map(model => <option key={model} value={model}>{model}</option>)}
                </select></label>
              </OllamaSetup>
              <div className="wide"><CloudNote kind={edit.kind} model={edit.model}/></div>
            </> : <>
            <label>{uiText(en.model)}<input id="connection-model" value={edit.model} aria-describedby={failed ? 'connection-notice' : undefined} list="available-models" placeholder={uiText(en.enter_a_model_id)} maxLength={256} onChange={event => setEdit({ ...edit, model: event.target.value })}/><datalist id="available-models">{models.map(model => <option key={model} value={model}/>)}</datalist></label>
            {edit.kind === 'codex' ? <p className="muted">{uiText(en.use_default_to_let_the_cli_choose_or_enter)}</p> : <label>{uiText(en.api_key)} <span className="muted">{requiresProviderKey(edit.kind) ? uiText(en.required) : uiText(en.optional)}</span><input id="connection-key" type="password" name="provider-pass" autoComplete="off"
              aria-required={requiresProviderKey(edit.kind) && !edit.keyMask} aria-describedby={failed ? 'connection-notice' : undefined} maxLength={4096} value={key} placeholder={edit.keyMask ? uiText(en.saved_key_mask, edit.keyMask) : uiText(en.enter_an_api_key)} onChange={event => setKey(event.target.value)}/></label>}
            </>}
          </div>
          {(notice || busy) && <p id="connection-notice" className={failed ? 'error' : 'muted'} role={failed ? 'alert' : 'status'}>{busy ? uiText(en.working_with_the_model_connection) : notice}</p>}
          <div className="form-actions"><button type="button" disabled={busy || disabled} onClick={() => void connect().catch(connectionFailed)} className="secondary"><Icon name="bolt" size={16}/>{uiText(en.test_connection)}</button><button className="primary" disabled={busy || disabled}>{uiText(en.save_connection)}</button></div>
        </form>
        <Advanced section={uiText(en.models)} status={relayRoute(data.relay, data.connections) && uiText(en.relay_is_on)}>
          <div className="form-grid" role="group" aria-label={uiText(en.connection_details)} onChange={() => setNotice('')}>
            <label>{uiText(en.context_length_tokens)}<input form="connection-form" type="number" min={1} max={1000000000} step={1} value={edit.contextTokens ?? ''}
              aria-describedby="connection-advanced-note" onChange={event => setEdit({ ...edit, contextTokens: event.target.value ? Number(event.target.value) : undefined })}/></label>
            {edit.kind !== 'codex' && <label>{uiText(en.agent_tool_protocol)}<select form="connection-form" aria-describedby="connection-advanced-note" value={edit.toolProtocol ?? 'native'} onChange={event => setEdit({ ...edit, toolProtocol: event.target.value as Connection['toolProtocol'] })}><option value="native">{uiText(en.native_tool_calling)}</option><option value="text">{uiText(en.text_block_fallback)}</option></select></label>}
            <p id="connection-advanced-note" className="muted wide">{uiText(en.connection_advanced_note)}</p>
          </div>
          <RelaySettings key={outside.relay + JSON.stringify(data.connections.map(c => [c.id, c.url, c.name, c.model, c.contextTokens]))}
            active={data.activeConnection} connections={data.connections} saved={data.relay} disabled={busy} commit={async choice => {
              const result = await window.orbit.setRelay(choice);
              if (result.ok) update(current => ({ ...current, relay: result.value }));
              return result;
            }}/>
        </Advanced>
        <button className="setup-again" onClick={runSetup}>{uiText(en.run_setup_again)}</button>
      </section>
      <FleetKeys/>
      <McpServers policy={data.externalPolicy} change={(key, mode) => update(current => ({ ...current, externalPolicy: { ...current.externalPolicy, [key]: mode } }))}/>
      <DriveSettings connection={data.connections.find(item => item.id === data.activeConnection)}
        apps={data.driveApps} onApps={driveApps => update({ ...data, driveApps })}
        notes={data.driveAppNotes} onNotes={driveAppNotes => update({ ...data, driveAppNotes })}
        tasks={data.driveTasks} onTasks={driveTasks => update({ ...data, driveTasks })}
        drafts={data.driveDrafts} onDrafts={driveDrafts => update({ ...data, driveDrafts })}
        launcherOptions={data.driveLauncher} onLauncher={driveLauncher => update({ ...data, driveLauncher })}/>
      <section className="setting-card" role="group" aria-labelledby="settings-approvals">
        <div className="section-label"><div><h2 id="settings-approvals">{uiText(en.workspace_approvals)}</h2><p>{uiText(en.choose_which_edits_can_proceed_in_task_controls_commands)}</p></div></div>
        <label className="checkbox"><input type="checkbox" checked={Boolean(data.approveReads)} onChange={event => {
          const value = event.target.checked;
          void window.orbit.approveReads(value).then(result => result.ok ? update({ ...data, approveReads: value }) : setPreferenceError(result.error)).catch(preferenceFailed);
        }}/>{uiText(en.allow_read_only_tools_inside_the_chosen_workspace_without)}</label>
        <label className="checkbox"><input type="checkbox" id="browse-pages" checked={Boolean(data.browsePages)} aria-describedby="browse-pages-note" onChange={event => {
          const value = event.target.checked;
          void window.orbit.browsePages(value).then(result => result.ok ? update({ ...data, browsePages: value }) : setPreferenceError(result.error)).catch(preferenceFailed);
        }}/>{uiText(en.let_tasks_open_public_web_pages)}</label>
        <p id="browse-pages-note" className="muted">{uiText(en.pages_open_in_a_private_hidden_window_with_no)}</p>
        <p id="sandbox-note" className="muted">{uiText(en.approved_powershell_commands_run_in_a_separate_write_sandbox)}</p>
        <GrantList/>
      </section>
      <NeverRunSettings rules={data.neverRun} saved={neverRun => update({ ...data, neverRun })}/>
      <FullAutonomySetting/>
      <section className="setting-card continuity" role="group" aria-labelledby="settings-continuity">
        <div className="section-label"><div><h2 id="settings-continuity">{uiText(en.keep_work_going)}</h2><p>{uiText(en.retry_silent_replies_and_continue_interrupted_chats_when_orbit)}</p></div></div>
        <label className="checkbox"><input type="checkbox" checked={(data.continuity ?? defaultContinuity).autoContinue} onChange={event => {
          const next = { ...(data.continuity ?? defaultContinuity), autoContinue: event.target.checked };
          void window.orbit.continuity(next).then(result => result.ok ? update({ ...data, continuity: next }) : setPreferenceError(result.error)).catch(preferenceFailed);
        }}/>{uiText(en.keep_work_going_on_its_own)}</label>
        <label className="field-inline">{uiText(en.restart_a_silent_reply_after)}<select disabled={!(data.continuity ?? defaultContinuity).autoContinue} value={(data.continuity ?? defaultContinuity).stallSeconds} onChange={event => {
          const next = { ...(data.continuity ?? defaultContinuity), stallSeconds: Number(event.target.value) };
          void window.orbit.continuity(next).then(result => result.ok ? update({ ...data, continuity: next }) : setPreferenceError(result.error)).catch(preferenceFailed);
        }}>{stallChoices.map(seconds => <option key={seconds} value={seconds}>{seconds < 120 ? uiText(en.continuity_seconds, seconds) : uiText(en.continuity_minutes, seconds / 60)}</option>)}</select></label>
        <label className="checkbox"><input type="checkbox" aria-describedby="resend-hosted-note" disabled={!(data.continuity ?? defaultContinuity).autoContinue} checked={Boolean(data.continuity?.resendHosted)} onChange={event => {
          const next = { ...(data.continuity ?? defaultContinuity), resendHosted: event.target.checked };
          void window.orbit.continuity(next).then(result => result.ok ? update({ ...data, continuity: next }) : setPreferenceError(result.error)).catch(preferenceFailed);
        }}/>{uiText(en.resend_hosted)}</label>
        <p id="resend-hosted-note" className="muted">{uiText(en.resend_hosted_note)}</p>
      </section>
      <section className="setting-card appearance" role="group" aria-labelledby="settings-appearance">
        <div className="section-label"><div><h2 id="settings-appearance">{uiText(en.appearance)}</h2></div></div>
        <div className="appearance-row"><strong><label htmlFor="interface-language">{uiText(en.language)}</label></strong>
          <select id="interface-language" value={languageChoice()} onChange={event => {
            void chooseLanguage(asChoice(event.target.value)).catch(() => setPreferenceError(uiText(en.language_preference_could_not_be_saved)));
          }}>
            <option value="system">{uiText(en.system_language)}</option>
            <option value="en" lang="en">English</option>
            <option value="zh-CN" lang="zh-CN">简体中文</option>
          </select></div>
        <div className="appearance-row"><strong>{uiText(en.theme)}</strong><div className="segment" role="group" aria-label={uiText(en.theme)}>
          {(Object.keys(themeNames) as Theme[]).map(value => <button key={value} onClick={() => void theme(value).catch(preferenceFailed)} aria-pressed={data.theme === value} className={data.theme === value ? 'selected' : ''}>{uiText(translatedThemeNames[value])}</button>)}
        </div></div>
        <div className="appearance-row"><strong>{uiText(en.accent)}</strong><div className="accent-choices" role="group" aria-label={uiText(en.accent)}>
          {(Object.keys(accentNames) as Accent[]).map(value => <button key={value} data-swatch={value} onClick={() => void accent(value).catch(preferenceFailed)} aria-pressed={(data.accent ?? defaultAccent) === value}>
            <i aria-hidden="true"/>{uiText(translatedAccentNames[value])}
          </button>)}
        </div></div>
        <div className="appearance-row"><strong>{uiText(en.reading_font)}</strong><div className="segment" role="group" aria-label={uiText(en.reading_font)}>
          {(Object.keys(readingFontNames) as ReadingFont[]).map(value => <button key={value} onClick={() => void readingFont(value).catch(preferenceFailed)} aria-pressed={(data.readingFont ?? 'sans') === value} className={(data.readingFont ?? 'sans') === value ? 'selected' : ''}>{uiText(translatedReadingFontNames[value])}</button>)}
        </div></div>
        <div className="appearance-row"><strong>{uiText(en.text_size)}</strong><div className="segment" role="group" aria-label={uiText(en.text_size)}>
          {zoomLevels.map(value => <button key={value} onClick={() => void zoom(value).catch(preferenceFailed)} aria-pressed={(data.zoom ?? 1) === value}
            className={(data.zoom ?? 1) === value ? 'selected' : ''}>{Math.round(value * 100)}%</button>)}
        </div></div>
        <div className="settings-toggle">
          <label className="checkbox"><input type="checkbox" checked={calm || Boolean(data.reduceMotion)} disabled={calm} aria-describedby="reduce-motion-note" onChange={event => {
            const reduceMotion = event.target.checked;
            void window.orbit.reduceMotion(reduceMotion).then(result => result.ok ? update(current => ({ ...current, reduceMotion })) : setPreferenceError(result.error)).catch(preferenceFailed);
          }}/>{uiText(en.reduce_motion)}</label>
          <p id="reduce-motion-note" className="muted font-note">{uiText(calm ? en.reduce_motion_system : en.reduce_motion_note)}</p>
        </div>
        <div className="settings-toggle">
          <label className="checkbox"><input type="checkbox" checked={!data.hideFollowUps} onChange={event => {
            const hide = !event.target.checked;
            void window.orbit.hideFollowUps(hide).then(result => result.ok ? update({ ...data, hideFollowUps: hide }) : setPreferenceError(result.error)).catch(preferenceFailed);
          }}/>{uiText(en.suggest_follow_up_questions)}</label>
          <p className="muted font-note">{uiText(en.two_short_questions_under_a_finished_chat_reply_orbit)}</p>
        </div>
        <div className="settings-toggle">
          <label className="checkbox"><input type="checkbox" checked={Boolean(data.showThinking)} onChange={event => {
            const showThinking = event.target.checked;
            void window.orbit.showThinking(showThinking).then(result => result.ok ? update(current => ({ ...current, showThinking })) : setPreferenceError(result.error)).catch(preferenceFailed);
          }}/>{uiText(en.show_thinking)}</label>
          <p className="muted font-note">{uiText(en.show_thinking_note)}</p>
        </div>
        <Advanced section={uiText(en.appearance)}>
          <FontPicker id="font-interface-font" label={uiText(en.interface_font)} value={fonts.ui} choices={interfaceFonts} save={name => setFonts({ ...fonts, ui: name })}/>
          <FontPicker id="font-code-font" label={uiText(en.code_font)} value={fonts.code} choices={codeFonts} save={name => setFonts({ ...fonts, code: name })}/>
          <div className="appearance-row"><strong><label htmlFor="code-size">{uiText(en.code_size)}</label></strong>
            <select id="code-size" value={fonts.codeSize ?? ''} onChange={event => {
              const size = codeSizes.find(item => String(item) === event.target.value);
              void setFonts({ ...fonts, codeSize: size }).then(error => { if (error) setPreferenceError(error); });
            }}>
              <option value="">{uiText(en.msg_default)}</option>
              {codeSizes.map(size => <option key={size} value={size}>{uiText(en.px, size)}</option>)}
            </select>
          </div>
          <p className="muted font-note">{uiText(en.orbit_uses_the_font_only_if_it_is_installed)}</p>
          <div className="settings-toggle">
            <label className="checkbox"><input type="checkbox" checked={Boolean(data.spellcheck)} onChange={event => {
              const value = event.target.checked;
              void window.orbit.spellcheck(value).then(result => result.ok ? update({ ...data, spellcheck: value }) : setPreferenceError(result.error)).catch(preferenceFailed);
            }}/>{uiText(en.check_spelling_as_i_type)}</label>
            <p className="muted font-note">{uiText(en.uses_the_windows_spell_checker_on_this_computer_right)}</p>
          </div>
          <div className="settings-toggle">
            <label className="checkbox"><input type="checkbox" checked={Boolean(data.vimKeys)} onChange={event => {
              const value = event.target.checked;
              void window.orbit.vimKeys(value).then(result => result.ok ? update({ ...data, vimKeys: value }) : setPreferenceError(result.error)).catch(preferenceFailed);
            }}/>{uiText(en.vim_keys_in_the_message_box)}</label>
            <p className="muted font-note">{uiText(en.escape_switches_to_normal_mode_for_moving_and_editing)}</p>
          </div>
        </Advanced>
      </section>
      <Personal key={outside.personal} data={data} update={update}/>
      <Memory data={data} update={update}/>
      <ProfileSettings/>
      <ArchivedChats chats={data.threads.filter(chat => chat.archived)} unarchive={unarchive} remove={deleteChat}/>
      <section className="setting-card about-orbit" role="group" aria-labelledby="settings-about">
        <div className="section-label"><div><h2 id="settings-about">{uiText(en.about_orbit)}</h2><p>{uiText(en.answers_can_be_wrong_double_check_anything_important)}</p></div></div>
        {data.version && <p>Pagoda Desktop {data.version}</p>}
        {data.updatable && <div className="settings-toggle">
          <label className="checkbox"><input type="checkbox" role="switch" checked={Boolean(data.checkUpdates)} onChange={event => {
            const value = event.target.checked;
            void window.orbit.checkUpdates(value).then(result => result.ok ? update(current => ({ ...current, checkUpdates: value })) : setPreferenceError(result.error)).catch(preferenceFailed);
          }}/>{uiText(en.check_for_updates)}</label>
          <Note className="muted font-note">{uiText(en.check_for_updates_note)}</Note>
        </div>}
        <div>
          <button type="button" className="secondary" onClick={() => {
            void window.orbit.copyDiagnostics().then(result => result.ok ? setDiagnosed(true) : setPreferenceError(result.error)).catch(preferenceFailed);
          }}>{uiText(diagnosed ? en.copied : en.copy_diagnostics)}</button>
          <p className="muted font-note">{uiText(en.copy_diagnostics_note)}</p>
        </div>
        {openWhatsNew && <button type="button" className="secondary whats-new-reopen" onClick={openWhatsNew}>{uiText(en.what_s_new)}</button>}
        <button type="button" className="secondary" onClick={() => void window.orbit.openPrivacy()}>{uiText(en.privacy)}</button>
        {data.version && <button type="button" className="secondary" onClick={() => void window.orbit.openLink(sourceCode(data.version!))}>{uiText(en.source_code)}</button>}
        <OpenSourceLicenses/>
      </section>
      </div>
      </div>
    </div>
  </section>;
}

export function localizedConnectionFailure(message: string, provider: string, model: string, displayProvider = provider): string {
  const englishModel = model ? interpolate(en.settings_known_model, [model]) : en.settings_unknown_model;
  const args = [provider, englishModel] as const;
  const pattern = ([
    en.settings_connection_key_needed,
    en.settings_connection_proxy,
    en.settings_connection_certificate,
    en.settings_connection_model_missing,
    en.settings_connection_key_rejected,
    en.settings_connection_access_refused_local,
    en.settings_connection_no_answer_local,
    en.settings_connection_no_answer,
    en.settings_connection_timeout_local,
    en.settings_connection_timeout,
    en.settings_connection_refused_local,
    en.settings_connection_refused,
  ] as const).find(key => interpolate(key, args) === message);
  return pattern ? uiText(pattern, displayProvider, uiText(model ? en.settings_known_model : en.settings_unknown_model, model)) : translatedIssue(message, provider);
}
