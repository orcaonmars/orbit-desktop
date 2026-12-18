import { afterRelayEdit } from '../relay';
import { useEffect, useRef, useState, type FormEvent, type UIEvent } from 'react';
import { OllamaSetup } from './ollama-setup';
import RelaySettings from './relay-settings';
import { CodexSignIn } from './codex-sign-in';
import { rememberOpener } from './focus-return';
import { ErrorNote } from './error-note';
import { accentNames, defaultContinuity, presets, requiresProviderKey, readingFontNames, stallChoices, themeNames, zoomLevels, type Accent, type AppData,
  type Connection, type ReadingFont, type Theme, type Thread, type Zoom } from '../shared';
import { ArchivedChats, Memory, Personal } from './personal';
import { Icon } from './visuals';
import { quickConflict, quickDefault, quickKeys, snipKeys, type QuickOptions } from '../quick-ask';
import { connectionTestMessage, connectionTestSuccess, shortcutMessage } from '../friendly-error';
import { voiceHint } from './voice-input';
import { DriveSettings } from './drive-settings';
import { codeFonts, codeSizes, fontNameLimit, interfaceFonts, sanitizeFontName, type FontPrefs } from '../preferences';

const otherFont = '\u0000other';
function FontPicker({ label, value, choices, save }: {
  label: string; value?: string; choices: readonly string[]; save: (name: string | undefined) => Promise<string | undefined>;
}) {
  const listed = !value || choices.includes(value);
  const [other, setOther] = useState(!listed);
  const [text, setText] = useState(listed ? '' : value ?? '');
  const [error, setError] = useState('');
  const id = 'font-' + label.toLowerCase().replace(/\W+/g, '-');
  async function choose(name: string | undefined) {
    setError((await save(name)) ?? '');
  }
  function applyOther(event: FormEvent) {
    event.preventDefault();
    const name = sanitizeFontName(text);
    if (!name) { setError('Use up to ' + fontNameLimit + ' letters, digits, spaces or hyphens.'); return; }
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
      <option value="">Default</option>
      {choices.map(name => <option key={name} value={name} style={{ fontFamily: '"' + name + '"' }}>{name}</option>)}
      <option value={otherFont}>Other installed font</option>
    </select>
    {other && <form className="font-other" onSubmit={applyOther}>
      <input aria-label={label + ' name'} value={text} maxLength={fontNameLimit} placeholder="Font name, for example Aptos"
        aria-invalid={Boolean(error)} aria-describedby={error ? id + '-error' : undefined} onChange={event => { setText(event.target.value); setError(''); }}/>
      <button className="secondary">Use font</button>
    </form>}
    {error && <ErrorNote id={id + '-error'} error={error}/>}
  </div>;
}

function draftConnection(kind: Connection['kind'] = 'lmstudio'): Connection {
  return { id: '', kind, name: presets[kind].label, url: presets[kind].url, model: kind === 'codex' ? 'default' : '' };
}


/** Heading ids of the settings sections, in page order, with their names in the section list. */
export const settingsSections = [
  ['settings-general', 'General'], ['settings-connection', 'Model connection'], ['drive-title', 'Drive for Windows'],
  ['settings-approvals', 'Workspace approvals'], ['settings-continuity', 'Keep work going'], ['settings-appearance', 'Appearance'],
  ['settings-profile', 'Personal'], ['settings-memory', 'Memory'], ['settings-archive', 'Archived chats'],
] as const;

export default function Settings({ data, voiceMissing, update, close, runSetup, unarchive, deleteChat, openWhatsNew, focusDrive, onDriveFocus, focusConnection, onConnectionFocus }: {
  data: AppData; voiceMissing: boolean; update: (next: AppData | ((current: AppData) => AppData)) => void; close: () => void; runSetup: () => void;
  focusDrive?: boolean; onDriveFocus?: () => void; focusConnection?: boolean; onConnectionFocus?: () => void;
  unarchive: (chat: Thread) => void | Promise<string | undefined>; deleteChat: (chat: Thread) => void; openWhatsNew?: () => void;
}) {
  useEffect(() => {
    if (!focusDrive) return;
    document.getElementById('drive-title')?.focus();
    onDriveFocus?.();
  }, [focusDrive, onDriveFocus]);
  useEffect(() => {
    if (!focusConnection) return;
    const section = document.querySelector<HTMLElement>('[aria-labelledby="settings-connection"]');
    section?.scrollIntoView({ block: 'start' });
    section?.querySelector<HTMLElement>('select, input')?.focus();
    onConnectionFocus?.();
  }, [focusConnection, onConnectionFocus]);
  const [quickBusy, setQuickBusy] = useState(false);
  const quick = data.quickAsk ?? quickDefault;
  async function updateQuick(options: QuickOptions) {
    setQuickBusy(true);
    try {
      const result = await window.orbit.quickPreferences(options);
      if (result.ok) update({ ...data, quickAsk: result.value.options, quickAskNotice: result.value.notice });
      else update({ ...data, quickAskNotice: /available shortcuts/i.test(result.error) ? shortcutMessage('invalid', options.key) : result.error });
    } catch { update({ ...data, quickAskNotice: 'Quick ask could not save that shortcut. Try again.' }); }
    finally { setQuickBusy(false); }
  }
  const quickNotice = data.quickAskNotice === quickConflict ? shortcutMessage('taken', quick.key) : data.quickAskNotice;
  const [edit, setEdit] = useState(() => data.connections.find(item => item.id === data.activeConnection) ?? draftConnection());
  const [key, setKey] = useState('');
  const [signedIn, setSignedIn] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const disabled = edit.kind === 'codex' ? !signedIn : edit.kind === 'ollama' && !models.includes(edit.model);
  const [notice, setNotice] = useState('');
  const [bad, setBad] = useState(false);
  const [busy, setBusy] = useState(false);
  const failed = bad && !busy && Boolean(notice);
  const [preferenceError, setPreferenceError] = useState('');
  const preferenceFailed = () => setPreferenceError('That setting did not save. Try again.');
  const connectionFailed = () => {
    setBusy(false); setBad(true);
    setNotice('Orbit could not confirm this connection. Check the provider and try again.');
  };
  async function connect() {
    if (busy || disabled) return;
    setBusy(true); setBad(false); setNotice('');
    const provider = edit.kind === 'custom' ? edit.name.trim() || 'Your server' : presets[edit.kind].label;
    const model = edit.model.trim();
    const fail = (error: string) => { setBusy(false); setBad(true); setNotice(edit.kind === 'codex' ? error : connectionTestMessage(error, provider, model)); };
    const result = edit.kind === 'ollama' ? await window.orbit.probeLocal('ollama') : await window.orbit.models(edit, key);
    if (!result.ok) return fail(result.error);
    setModels(result.value);
    if (edit.kind === 'ollama' && !result.value.length) return fail('model not found');
    if (model && result.value.length && !result.value.includes(model)) return fail('model not found');
    if (model) {
      const reply = await window.orbit.testConnection(edit, key);
      if (!reply.ok) return fail(reply.error);
    }
    setBusy(false);
    setNotice(connectionTestSuccess(provider, model || undefined, result.value.length));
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
    if (!result) return 'The font could not be saved. Try again.';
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
    for (const [id] of settingsSections) {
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
    if (!focusDrive && !focusConnection) heading.current?.focus();
    return restore;
  }, []);
  return <section className="settings scroll" aria-labelledby="settings-heading" onScroll={follow}>
    <div className="page-inner">
      <div className="page-heading"><div><h1 id="settings-heading" tabIndex={-1} ref={heading}>Settings</h1><p>Manage your model connections and Orbit’s appearance.</p></div>
        <button className="icon-plain" aria-label="Close settings" title="Close settings" onClick={close}><Icon name="close"/></button>
      </div>
      {preferenceError && <div className="preference-error">
        <ErrorNote error={preferenceError}/>
        <button type="button" className="secondary" onClick={() => setPreferenceError('')}>Dismiss</button>
      </div>}
      <div className="settings-layout">
      <nav className="settings-nav" aria-label="Settings sections">
        {settingsSections.map(([id, label]) => <button type="button" key={id} aria-current={current === id ? 'true' : undefined}
          onClick={() => jump(id)}>{label}</button>)}
      </nav>
      <div className="settings-sections">
      <section className="setting-card general-settings" role="group" aria-labelledby="settings-general">
        <div className="section-label"><span className="section-icon"><Icon name="gear"/></span><div><h2 id="settings-general">General</h2></div></div>
        <div className="quick-settings" role="group" aria-label="Quick ask">
          <label className="checkbox"><input type="checkbox" role="switch" checked={quick.enabled} disabled={quickBusy}
            onChange={event => void updateQuick({ ...quick, enabled: event.target.checked })}/> Quick ask</label>
          <p className="muted">Open a small Orbit window from any app with a shortcut. Orbit has to be running.</p>
          <label>Quick ask shortcut<select value={quick.key} disabled={quickBusy}
            aria-describedby={data.quickAskNotice ? 'quick-ask-notice' : undefined} onChange={event => {
            const key = quickKeys.find(item => item === event.target.value);
            if (key) void updateQuick({ ...quick, key });
          }}>{quickKeys.map(key => <option key={key}>{key}</option>)}</select></label>
          {quickNotice && <p className="error" role="alert" id="quick-ask-notice">{quickNotice}</p>}
        </div>
        <div className="quick-settings" role="group" aria-label="Snip to ask">
          <label className="checkbox"><input type="checkbox" role="switch" checked={quick.enabled && quick.snip === true}
            disabled={quickBusy || !quick.enabled} onChange={event => void updateQuick({ ...quick, snip: event.target.checked })}/> Snip to ask</label>
          <p className="muted">{quick.enabled ? '' : 'Turn on Quick ask first. '}Drag over part of the window you're using, then ask about
            it in Quick ask. Nothing is sent until you ask. The app lists in Drive for Windows apply here too.</p>
          <label>Snip shortcut<select value={quick.snipKey ?? snipKeys[0]} disabled={quickBusy || !quick.enabled}
            aria-describedby={data.quickAskNotice ? 'quick-ask-notice' : undefined} onChange={event => {
            const snipKey = snipKeys.find(item => item === event.target.value);
            if (snipKey) void updateQuick({ ...quick, snipKey });
          }}>{snipKeys.map(key => <option key={key}>{key}</option>)}</select></label>
        </div>
        {voiceMissing && <p className="muted">{voiceHint}</p>}
        {openWhatsNew && <button type="button" className="secondary whats-new-reopen" onClick={openWhatsNew}>What's new</button>}
      </section>
      <section className="setting-card" role="group" aria-labelledby="settings-connection">
        <div className="section-label"><span className="section-icon"><Icon name="bolt"/></span><div><h2 id="settings-connection">Model connection</h2><p>Connect to a model you already use.</p></div></div>
        <form onSubmit={event => void save(event).catch(connectionFailed)} onChange={() => setNotice('')}>
          <div className="form-grid" role="group" aria-label="Connection details" aria-busy={busy}>
            <label>Provider<select disabled={busy} value={edit.kind} onChange={event => { setEdit(draftConnection(event.target.value as Connection['kind'])); setKey(''); setSignedIn(false); setModels([]); setNotice(''); }}>
              {Object.entries(presets).map(([kind, spec]) => <option key={kind} value={kind}>{spec.label}</option>)}
            </select></label>
            <label>Connection name<input value={edit.name} maxLength={80} onChange={event => setEdit({ ...edit, name: event.target.value })}/></label>
            {edit.kind === 'codex' ? <CodexSignIn disabled={busy} onReady={setSignedIn}/> : <label className="wide">Base URL<input value={edit.url} aria-describedby={failed ? 'connection-notice' : undefined} readOnly={edit.kind !== 'custom'} placeholder="http://localhost:8000/v1" onChange={event => setEdit({ ...edit, url: event.target.value })}/></label>}
            {edit.kind === 'ollama' ? <>
              <OllamaSetup disabled={busy} onModels={(list, preferred) => {
                setModels(list); setNotice('');
                if (list.length) setEdit(current => ({ ...current, model: preferred ?? (list.includes(current.model) ? current.model : list[0]) }));
              }}/>
              <label className="wide">Installed model<select disabled={busy || !models.length}
                value={models.includes(edit.model) ? edit.model : ''}
                onChange={event => { setEdit({ ...edit, model: event.target.value }); setNotice(''); }}>
                <option value="" disabled>Choose a model</option>
                {models.map(model => <option key={model} value={model}>{model}</option>)}
              </select></label>
            </> : <>
            <label>Model<input value={edit.model} aria-describedby={failed ? 'connection-notice' : undefined} list="available-models" placeholder="Enter a model ID" maxLength={256} onChange={event => setEdit({ ...edit, model: event.target.value })}/><datalist id="available-models">{models.map(model => <option key={model} value={model}/>)}</datalist></label>
            {edit.kind === 'codex' ? <p className="muted">Use default to let the CLI choose, or enter a model ID.</p> : <label>API key <span className="muted">{requiresProviderKey(edit.kind) ? '(required)' : '(optional)'}</span><input type="password" name="provider-pass" autoComplete="off"
              aria-required={requiresProviderKey(edit.kind) && !edit.keyMask} aria-describedby={failed ? 'connection-notice' : undefined} maxLength={4096} value={key} placeholder={edit.keyMask ? 'Saved ' + edit.keyMask : 'Enter an API key'} onChange={event => setKey(event.target.value)}/></label>}
            </>}
            <details className="wide settings-options" onInvalid={event => { event.currentTarget.open = true; }}>
              <summary>Advanced connection settings</summary>
              <div className="form-grid">
                <label>Context length (tokens)<input type="number" min={1} max={1000000000} step={1} value={edit.contextTokens ?? ''}
                  onChange={event => setEdit({ ...edit, contextTokens: event.target.value ? Number(event.target.value) : undefined })}/></label>
                {edit.kind !== 'codex' && <label>Agent tool protocol<select value={edit.toolProtocol ?? 'native'} onChange={event => setEdit({ ...edit, toolProtocol: event.target.value as Connection['toolProtocol'] })}><option value="native">Native tool calling</option><option value="text">Text block fallback</option></select></label>}
              </div>
            </details>
          </div>
          {(notice || busy) && <p id="connection-notice" className={failed ? 'error' : 'muted'} role={failed ? 'alert' : 'status'}>{busy ? 'Working with the model connection…' : notice}</p>}
          <div className="form-actions"><button type="button" disabled={busy || disabled} onClick={() => void connect().catch(connectionFailed)} className="secondary"><Icon name="bolt" size={16}/> Test connection</button><button className="primary" disabled={busy || disabled}>Save connection</button></div>
        </form>
        <RelaySettings key={JSON.stringify(data.connections.map(c => [c.id, c.url, c.name, c.model, c.contextTokens]))}
          active={data.activeConnection} connections={data.connections} saved={data.relay} disabled={busy} commit={async choice => {
            const result = await window.orbit.setRelay(choice);
            if (result.ok) update(current => ({ ...current, relay: result.value }));
            return result;
          }}/>
        <button className="setup-again" onClick={runSetup}>Run setup again</button>
      </section>
      <DriveSettings connection={data.connections.find(item => item.id === data.activeConnection)}
        apps={data.driveApps} onApps={driveApps => update({ ...data, driveApps })}
        notes={data.driveAppNotes} onNotes={driveAppNotes => update({ ...data, driveAppNotes })}
        tasks={data.driveTasks} onTasks={driveTasks => update({ ...data, driveTasks })}
        drafts={data.driveDrafts} onDrafts={driveDrafts => update({ ...data, driveDrafts })}
        launcherOptions={data.driveLauncher} onLauncher={driveLauncher => update({ ...data, driveLauncher })}/>
      <section className="setting-card" role="group" aria-labelledby="settings-approvals">
        <div className="section-label"><span className="section-icon"><Icon name="folder"/></span><div><h2 id="settings-approvals">Workspace approvals</h2><p>Choose which edits can proceed in Task controls. Commands always wait for approval.</p></div></div>
        <label className="checkbox"><input type="checkbox" checked={Boolean(data.approveReads)} onChange={event => {
          const value = event.target.checked;
          void window.orbit.approveReads(value).then(result => result.ok ? update({ ...data, approveReads: value }) : setPreferenceError(result.error)).catch(preferenceFailed);
        }}/> Allow read-only tools inside the chosen workspace without asking</label>
        <label className="checkbox"><input type="checkbox" checked={Boolean(data.browsePages)} aria-describedby="browse-pages-note" onChange={event => {
          const value = event.target.checked;
          void window.orbit.browsePages(value).then(result => result.ok ? update({ ...data, browsePages: value }) : setPreferenceError(result.error)).catch(preferenceFailed);
        }}/> Let tasks open public web pages</label>
        <p id="browse-pages-note" className="muted">Pages open in a private, hidden window with no saved sign-ins, and the task can click and type on them. You can allow page opens in Task controls. Confirm every click, entry or menu choice. Password fields and local addresses are off limits.</p>
        <p id="sandbox-note" className="muted">Approved PowerShell commands run in a separate write sandbox for each folder.
          They can still read files and use the network. Temporary files and caches go in that folder's sandbox.</p>
      </section>
      <section className="setting-card continuity" role="group" aria-labelledby="settings-continuity">
        <div className="section-label"><span className="section-icon"><Icon name="bolt"/></span><div><h2 id="settings-continuity">Keep work going</h2><p>Retry silent replies and continue interrupted chats when Orbit opens. Each retry sends a request to the same provider and may use credits.</p></div></div>
        <label className="checkbox"><input type="checkbox" checked={(data.continuity ?? defaultContinuity).autoContinue} onChange={event => {
          const next = { ...(data.continuity ?? defaultContinuity), autoContinue: event.target.checked };
          void window.orbit.continuity(next).then(result => result.ok ? update({ ...data, continuity: next }) : setPreferenceError(result.error)).catch(preferenceFailed);
        }}/> Keep work going on its own</label>
        <label className="field-inline">Restart a silent reply after <select disabled={!(data.continuity ?? defaultContinuity).autoContinue} value={(data.continuity ?? defaultContinuity).stallSeconds} onChange={event => {
          const next = { ...(data.continuity ?? defaultContinuity), stallSeconds: Number(event.target.value) };
          void window.orbit.continuity(next).then(result => result.ok ? update({ ...data, continuity: next }) : setPreferenceError(result.error)).catch(preferenceFailed);
        }}>{stallChoices.map(seconds => <option key={seconds} value={seconds}>{seconds < 120 ? seconds + ' seconds' : seconds / 60 + ' minutes'}</option>)}</select></label>
      </section>
      <section className="setting-card appearance" role="group" aria-labelledby="settings-appearance">
        <div className="section-label"><span className="section-icon"><Icon name="sun"/></span><div><h2 id="settings-appearance">Appearance</h2></div></div>
        <div className="appearance-row"><strong>Theme</strong><div className="segment" role="group" aria-label="Theme">
          {(Object.keys(themeNames) as Theme[]).map(value => <button key={value} onClick={() => void theme(value).catch(preferenceFailed)} aria-pressed={data.theme === value} className={data.theme === value ? 'selected' : ''}>{themeNames[value]}</button>)}
        </div></div>
        <div className="appearance-row"><strong>Accent</strong><div className="accent-choices" role="group" aria-label="Accent">
          {(Object.keys(accentNames) as Accent[]).map(value => <button key={value} data-swatch={value} onClick={() => void accent(value).catch(preferenceFailed)} aria-pressed={(data.accent ?? 'sun') === value}>
            <i aria-hidden="true"/>{accentNames[value]}
          </button>)}
        </div></div>
        <div className="appearance-row"><strong>Reading font</strong><div className="segment" role="group" aria-label="Reading font">
          {(Object.keys(readingFontNames) as ReadingFont[]).map(value => <button key={value} onClick={() => void readingFont(value).catch(preferenceFailed)} aria-pressed={(data.readingFont ?? 'sans') === value} className={(data.readingFont ?? 'sans') === value ? 'selected' : ''}>{readingFontNames[value]}</button>)}
        </div></div>
        <div className="appearance-row"><strong>Text size</strong><div className="segment" role="group" aria-label="Text size">
          {zoomLevels.map(value => <button key={value} onClick={() => void zoom(value).catch(preferenceFailed)} aria-pressed={(data.zoom ?? 1) === value}
            className={(data.zoom ?? 1) === value ? 'selected' : ''}>{value * 100}%</button>)}
        </div></div>
        <div className="settings-toggle">
          <label className="checkbox"><input type="checkbox" checked={!data.hideFollowUps} onChange={event => {
            const hide = !event.target.checked;
            void window.orbit.hideFollowUps(hide).then(result => result.ok ? update({ ...data, hideFollowUps: hide }) : setPreferenceError(result.error)).catch(preferenceFailed);
          }}/> Suggest follow-up questions</label>
          <p className="muted font-note">Two short questions under a finished chat reply. Orbit picks them on this PC, and choosing one only fills the message box.</p>
        </div>
        <details className="settings-options">
          <summary>Fonts and typing</summary>
          <FontPicker label="Interface font" value={fonts.ui} choices={interfaceFonts} save={name => setFonts({ ...fonts, ui: name })}/>
          <FontPicker label="Code font" value={fonts.code} choices={codeFonts} save={name => setFonts({ ...fonts, code: name })}/>
          <div className="appearance-row"><strong><label htmlFor="code-size">Code size</label></strong>
            <select id="code-size" value={fonts.codeSize ?? ''} onChange={event => {
              const size = codeSizes.find(item => String(item) === event.target.value);
              void setFonts({ ...fonts, codeSize: size }).then(error => { if (error) setPreferenceError(error); });
            }}>
              <option value="">Default</option>
              {codeSizes.map(size => <option key={size} value={size}>{size} px</option>)}
            </select>
          </div>
          <p className="muted font-note">Orbit uses the font only if it is installed. If it is missing, the default font shows instead.</p>
          <div className="settings-toggle">
            <label className="checkbox"><input type="checkbox" checked={Boolean(data.spellcheck)} onChange={event => {
              const value = event.target.checked;
              void window.orbit.spellcheck(value).then(result => result.ok ? update({ ...data, spellcheck: value }) : setPreferenceError(result.error)).catch(preferenceFailed);
            }}/> Check spelling as I type</label>
            <p className="muted font-note">Uses the Windows spell checker on this computer. Right-click an underlined word for suggestions.</p>
          </div>
          <div className="settings-toggle">
            <label className="checkbox"><input type="checkbox" checked={Boolean(data.vimKeys)} onChange={event => {
              const value = event.target.checked;
              void window.orbit.vimKeys(value).then(result => result.ok ? update({ ...data, vimKeys: value }) : setPreferenceError(result.error)).catch(preferenceFailed);
            }}/> Vim keys in the message box</label>
            <p className="muted font-note">Escape switches to Normal mode for moving and editing with keys such as h, j, k, l, w, b, x and dd. Press i to type again.</p>
          </div>
        </details>
      </section>
      <Personal data={data} update={update}/>
      <Memory data={data} update={update}/>
      <ArchivedChats chats={data.threads.filter(chat => chat.archived)} unarchive={unarchive} remove={deleteChat}/>
      </div>
      </div>
    </div>
  </section>;
}
