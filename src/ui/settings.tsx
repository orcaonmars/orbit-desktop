import { useState, type FormEvent } from 'react';
import { accentNames, presets, readingFontNames, themeNames, zoomLevels, type Accent, type AppData,
  type Connection, type ReadingFont, type Theme, type Thread, type Zoom } from '../shared';
import { ArchivedChats, Memory, Personal } from './personal';
import { Icon } from './visuals';
import { quickDefault, quickKeys, type QuickOptions } from '../quick-ask';
import { voiceHint } from './voice-input';

function draftConnection(kind: Connection['kind'] = 'lmstudio'): Connection {
  return { id: '', kind, name: presets[kind].label, url: presets[kind].url, model: '' };
}

export default function Settings({ data, voiceMissing, update, close, runSetup, unarchive, deleteChat, openWhatsNew }: {
  data: AppData; voiceMissing: boolean; update: (next: AppData) => void; close: () => void; runSetup: () => void;
  unarchive: (chat: Thread) => void; deleteChat: (chat: Thread) => void; openWhatsNew?: () => void;
}) {
  const [quickBusy, setQuickBusy] = useState(false);
  const quick = data.quickAsk ?? quickDefault;
  async function updateQuick(options: QuickOptions) {
    setQuickBusy(true);
    try {
      const result = await window.orbit.quickPreferences(options);
      if (result.ok) update({ ...data, quickAsk: result.value.options, quickAskNotice: result.value.notice });
      else update({ ...data, quickAskNotice: result.error });
    } finally { setQuickBusy(false); }
  }
  const [edit, setEdit] = useState(() => data.connections.find(item => item.id === data.activeConnection) ?? draftConnection());
  const [key, setKey] = useState('');
  const [models, setModels] = useState<string[]>([]);
  const [notice, setNotice] = useState('');
  const [bad, setBad] = useState(false);
  const [busy, setBusy] = useState(false);
  async function connect() {
    setBusy(true); setBad(false); setNotice('');
    const result = await window.orbit.models(edit, key);
    setBusy(false);
    if (!result.ok) { setBad(true); setNotice(result.error); return; }
    setModels(result.value);
    setNotice(result.value.length ? 'Connected. Choose a model from the list.' : 'Connected. This server did not list any models.');
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    const result = await window.orbit.saveConnection(edit, key);
    setBusy(false);
    if (!result.ok) { setBad(true); setNotice(result.error); return; }
    setKey('');
    update({ ...data, activeConnection: result.value.id,
      connections: [...data.connections.filter(item => item.id !== result.value.id), result.value] });
    close();
  }
  async function theme(value: Theme) {
    const result = await window.orbit.setTheme(value);
    if (result.ok) update({ ...data, theme: value });
    else { setBad(true); setNotice(result.error); }
  }
  async function accent(value: Accent) {
    const result = await window.orbit.setAccent(value);
    if (result.ok) update({ ...data, accent: value });
    else { setBad(true); setNotice(result.error); }
  }
  async function readingFont(value: ReadingFont) {
    const result = await window.orbit.setReadingFont(value);
    if (result.ok) update({ ...data, readingFont: value });
    else { setBad(true); setNotice(result.error); }
  }
  async function zoom(value: Zoom) {
    const result = await window.orbit.setZoom(value);
    if (result.ok) update({ ...data, zoom: value });
    else { setBad(true); setNotice(result.error); }
  }
  return <section className="settings scroll">
    <div className="page-inner">
      <div className="page-heading"><div><h1>Settings</h1><p>Manage your model connections and Orbit’s appearance.</p></div>
        <button className="icon-plain" aria-label="Close settings" title="Close settings" onClick={close}><Icon name="close"/></button>
      </div>
      <section className="setting-card general-settings">
        <div className="section-label"><span className="section-icon"><Icon name="gear"/></span><div><h2>General</h2></div></div>
        <div className="quick-settings">
          <label className="checkbox"><input type="checkbox" role="switch" checked={quick.enabled} disabled={quickBusy}
            onChange={event => void updateQuick({ ...quick, enabled: event.target.checked })}/> Quick ask</label>
          <p className="muted">Open a small Orbit window from any app with a shortcut. Orbit has to be running.</p>
          <label>Quick ask shortcut<select value={quick.key} disabled={quickBusy} onChange={event => {
            const key = quickKeys.find(item => item === event.target.value);
            if (key) void updateQuick({ ...quick, key });
          }}>{quickKeys.map(key => <option key={key}>{key}</option>)}</select></label>
          {data.quickAskNotice && <p className="error" role="status">{data.quickAskNotice}</p>}
        </div>
        {voiceMissing && <p className="muted">{voiceHint}</p>}
        {openWhatsNew && <button type="button" className="secondary whats-new-reopen" onClick={openWhatsNew}>What's new</button>}
      </section>
      <section className="setting-card">
        <div className="section-label"><span className="section-icon"><Icon name="bolt"/></span><div><h2>Model connection</h2><p>Connect to a model you already use.</p></div></div>
        <form onSubmit={save}>
          <div className="form-grid">
            <label>Provider<select value={edit.kind} onChange={event => { setEdit(draftConnection(event.target.value as Connection['kind'])); setKey(''); setModels([]); setNotice(''); }}>
              {Object.entries(presets).map(([kind, spec]) => <option key={kind} value={kind}>{spec.label}</option>)}
            </select></label>
            <label>Connection name<input value={edit.name} maxLength={80} onChange={event => setEdit({ ...edit, name: event.target.value })}/></label>
            <label className="wide">Base URL<input value={edit.url} readOnly={edit.kind !== 'custom'} placeholder="http://localhost:8000/v1" onChange={event => setEdit({ ...edit, url: event.target.value })}/></label>
            <label>Model<input value={edit.model} list="available-models" placeholder="Enter a model ID" maxLength={256} onChange={event => setEdit({ ...edit, model: event.target.value })}/><datalist id="available-models">{models.map(model => <option key={model} value={model}/>)}</datalist></label>
            <label>API key <span className="muted">{edit.kind === 'google' ? '(required)' : '(optional)'}</span><input type="password" name="provider-pass" autoComplete="off" maxLength={4096} value={key} placeholder={edit.keyMask ? 'Saved ' + edit.keyMask : 'Enter an API key'} onChange={event => setKey(event.target.value)}/></label>
            <label>Context length (tokens)<input type="number" min={1} max={1000000000} step={1} value={edit.contextTokens ?? ''}
              onChange={event => setEdit({ ...edit, contextTokens: event.target.value ? Number(event.target.value) : undefined })}/></label>
            <label>Agent tool protocol<select value={edit.toolProtocol ?? 'native'} onChange={event => setEdit({ ...edit, toolProtocol: event.target.value as Connection['toolProtocol'] })}><option value="native">Native tool calling</option><option value="text">Text block fallback</option></select></label>
          </div>
          {(notice || busy) && <p className={bad && !busy ? 'error' : 'muted'} role="status">{busy ? 'Working with the model connection…' : notice}</p>}
          <div className="form-actions"><button type="button" disabled={busy} onClick={() => void connect()} className="secondary"><Icon name="bolt" size={16}/> Test connection</button><button className="primary" disabled={busy}>Save connection</button></div>
        </form>
        <button className="secondary setup-again" onClick={runSetup}>Run first-run again</button>
      </section>
      <section className="setting-card">
        <div className="section-label"><span className="section-icon"><Icon name="folder"/></span><div><h2>Workspace approvals</h2><p>Every edit and command requires your approval.</p></div></div>
        <label className="checkbox"><input type="checkbox" checked={Boolean(data.approveReads)} onChange={event => {
          const value = event.target.checked;
          void window.orbit.approveReads(value).then(result => result.ok ? update({ ...data, approveReads: value }) : setNotice(result.error));
        }}/> Allow read-only tools inside the chosen workspace without asking</label>
      </section>
      <section className="setting-card appearance">
        <div className="section-label"><span className="section-icon"><Icon name="sun"/></span><div><h2>Appearance</h2></div></div>
        <div className="appearance-row"><strong>Theme</strong><div className="segment" role="group" aria-label="Theme">
          {(Object.keys(themeNames) as Theme[]).map(value => <button key={value} onClick={() => void theme(value)} aria-pressed={data.theme === value} className={data.theme === value ? 'selected' : ''}>{themeNames[value]}</button>)}
        </div></div>
        <div className="appearance-row"><strong>Accent</strong><div className="accent-choices" role="group" aria-label="Accent">
          {(Object.keys(accentNames) as Accent[]).map(value => <button key={value} data-swatch={value} onClick={() => void accent(value)} aria-pressed={(data.accent ?? 'sun') === value}>
            <i aria-hidden="true"/>{accentNames[value]}
          </button>)}
        </div></div>
        <div className="appearance-row"><strong>Reading font</strong><div className="segment" role="group" aria-label="Reading font">
          {(Object.keys(readingFontNames) as ReadingFont[]).map(value => <button key={value} onClick={() => void readingFont(value)} aria-pressed={(data.readingFont ?? 'sans') === value} className={(data.readingFont ?? 'sans') === value ? 'selected' : ''}>{readingFontNames[value]}</button>)}
        </div></div>
        <div className="appearance-row"><strong>Text size</strong><div className="segment" role="group" aria-label="Text size">
          {zoomLevels.map(value => <button key={value} onClick={() => void zoom(value)} aria-pressed={(data.zoom ?? 1) === value}
            className={(data.zoom ?? 1) === value ? 'selected' : ''}>{value * 100}%</button>)}
        </div></div>
      </section>
      <Personal data={data} update={update}/>
      <Memory data={data} update={update}/>
      <ArchivedChats chats={data.threads.filter(chat => chat.archived)} unarchive={unarchive} remove={deleteChat}/>
    </div>
  </section>;
}
