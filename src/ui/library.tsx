import { useEffect, useState } from 'react';
import type { AppData, PhoneHealth, PhoneStatus } from '../shared';
import { Icon } from './visuals';

export function Library({ data, update, close, usePrompt, initial = 'prompts' }: {
  data: AppData; update: (value: AppData) => void; close: () => void; usePrompt: (value: string) => void;
  initial?: 'prompts' | 'persona' | 'backups';
}) {
  const [tab, setTab] = useState(initial);
  const [code, setCode] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState(false);
  const [backupPending, setBackupPending] = useState(false);
  function note(text: string, failed = false) { setStatus(text); setError(failed); }
  async function fromCode() {
    if (tab === 'backups') return;
    const result = await window.orbit.importCode(tab, code);
    if (!result.ok) { note(result.error, true); return; }
    update(result.value); setCode(''); note(tab === 'prompts' ? 'Prompt pack imported.' : 'Persona added to the library.');
  }
  async function copy(type: 'prompts' | 'persona', name?: string) {
    const result = await window.orbit.copyShareCode(type, name);
    note(result.ok ? 'Share code copied.' : result.error, !result.ok);
  }
  async function importBackup() {
    setBackupPending(true);
    note('Choose a backup file to import…');
    const result = await window.orbit.importBackup();
    setBackupPending(false);
    if (!result.ok) { note(result.error, true); return; }
    if (result.value) {
      update(result.value.data);
      note('Imported ' + result.value.added + ' chats. Skipped ' + result.value.skipped + ' already in your history.');
    } else note('');
  }
  return <section className="settings scroll"><div className="page-inner">
    <div className="page-heading"><div><h1>Library</h1><p>Reuse prompts, share personas, and import Android chats.</p></div><button className="icon-plain" aria-label="Close library" title="Close library" onClick={close}><Icon name="close"/></button></div>
    <div className="segment library-tabs" aria-label="Library section">{(['prompts', 'persona', 'backups'] as const).map(value => <button key={value} className={value === tab ? 'selected' : ''} aria-pressed={value === tab} onClick={() => { setTab(value); setCode(''); note(''); }}>{value === 'persona' ? 'Personas' : value === 'backups' ? 'Chat backups' : 'Saved prompts'}</button>)}</div>
    {status && <p className={error ? 'error' : 'page-notice'} role="status">{status}</p>}
    {tab === 'prompts' && <>
      <section className="setting-card"><div className="section-label"><span className="section-icon"><Icon name="book"/></span><div><h2>Saved prompts</h2><p>Use a prompt to put it in the composer.</p></div></div>
        <div className="saved-list">{data.prompts.map(prompt => <button key={prompt.text} className="saved-item" onClick={() => usePrompt(prompt.text)}><span><strong>{prompt.title}</strong><small>{prompt.text}</small></span><Icon name="send" size={16}/></button>)}
          {!data.prompts.length && <p className="muted">Your saved prompts will appear here.</p>}</div>
        <form className="prompt-editor" onSubmit={event => {
          event.preventDefault();
          void window.orbit.savePrompt({ title, text: body }).then(result => {
            if (!result.ok) { note(result.error, true); return; }
            update(result.value); setTitle(''); setBody(''); note('Prompt saved.');
          });
        }}>
          <label>Title<input value={title} onChange={event => setTitle(event.target.value)} maxLength={60} placeholder="Optional name"/></label>
          <label>Prompt<textarea value={body} onChange={event => setBody(event.target.value)} maxLength={4000} rows={2} placeholder="Enter a prompt you use often"/></label>
          <div className="form-actions"><button type="button" className="secondary" disabled={!data.prompts.length} onClick={() => void copy('prompts')}>Copy prompt pack</button><button className="primary" disabled={!body.trim()}>Save prompt</button></div>
        </form>
      </section>
    </>}
    {tab === 'persona' && <section className="setting-card"><div className="section-label"><span className="section-icon"><Icon name="bulb"/></span><div><h2>Personas</h2><p>Choose the instructions to use for new chats.</p></div></div><div className="saved-list">
      {data.personas.map(persona => <div className="persona-item" key={persona.name}><span><strong>{persona.name}</strong><small>{persona.tagline || 'Imported Orbit persona'}</small></span><button className="secondary" onClick={() => void copy('persona', persona.name)}>Copy code</button><button className="primary" aria-pressed={persona.name === data.activePersona} onClick={() => {
        void window.orbit.persona(persona.name === data.activePersona ? undefined : persona.name).then(result => result.ok ? update(result.value) : note(result.error, true));
      }}>{persona.name === data.activePersona ? 'In use' : 'Use in new chats'}</button></div>)}
      {!data.personas.length && <p className="muted">Import a persona code from Orbit on Android.</p>}
    </div></section>}
    {tab !== 'backups' ? <section className="setting-card"><form className="prompt-editor" onSubmit={event => { event.preventDefault(); void fromCode(); }}>
      <label>{tab === 'prompts' ? 'Import an Orbit prompt pack' : 'Import an Orbit persona'}<textarea value={code} onChange={event => setCode(event.target.value)} placeholder={tab === 'prompts' ? 'orbit-prompts:v1:…' : 'orbit-persona:v1:…'} rows={2} maxLength={124000}/></label>
      <div className="form-actions align-end"><button className="primary" disabled={!code.trim()}>Import code</button></div>
    </form></section> : <section className="setting-card"><div className="section-label"><span className="section-icon"><Icon name="file"/></span><div><h2>Import Android chats</h2><p>Choose an Orbit chat backup JSON file. Existing chats stay in your library.</p></div></div><button className="primary" disabled={backupPending} onClick={() => void importBackup()}>Choose a backup</button></section>}
  </div></section>;
}

function ago(time?: number) {
  if (!time) return 'Never connected';
  const minutes = Math.round((Date.now() - time) / 60_000);
  return minutes < 1 ? 'Seen just now' : minutes < 60 ? 'Seen ' + minutes + ' min ago' : 'Seen ' + new Date(time).toLocaleDateString();
}

export function phoneDot(status?: PhoneStatus): PhoneHealth {
  if (status?.devices?.some(device => device.connected)) return { status: 'paired' };
  return { status: status?.listening ? 'running' : 'unreachable' };
}

/** Pair Orbit Android with this PC, choose the folders it may work in, and revoke phones. */
export function Phone({ close, onHealth }: { close: () => void; onHealth?: (value: PhoneHealth) => void }) {
  const [status, setStatus] = useState<PhoneStatus>();
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  function show(result: { ok: true; value: PhoneStatus } | { ok: false; error: string }) {
    if (result.ok) { setStatus(result.value); onHealth?.(phoneDot(result.value)); setNotice(result.value.error ?? ''); }
    else setNotice(result.error);
  }
  async function act(work: () => Promise<{ ok: true; value: PhoneStatus } | { ok: false; error: string }>) {
    setBusy(true);
    try { show(await work()); } finally { setBusy(false); }
  }
  useEffect(() => {
    void window.orbit.phoneStatus().then(show);
    const stop = window.orbit.onPhone(() => void window.orbit.phoneStatus().then(show));
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => { stop(); clearInterval(timer); };
  }, []);
  const offer = status?.offer && status.offer.expires > now ? status.offer : undefined;
  const left = offer ? Math.max(0, Math.round((offer.expires - now) / 1000)) : 0;
  return <section className="settings scroll"><div className="page-inner">
    <div className="page-heading"><div><h1>Phone</h1><p>Start tasks, follow them and approve each change from Orbit on your Android phone.</p></div><button className="icon-plain" aria-label="Close phone" title="Close phone" onClick={close}><Icon name="close"/></button></div>
    {notice && <p className="error" role="status">{notice}</p>}
    {status && !status.available ? null : <>
    <section className="setting-card">
      <div className="section-label"><span className="section-icon"><Icon name="phone"/></span><div><h2>Phone access</h2>
        <p role="status">{!status ? 'Checking…' : status.listening ? 'On. Phones on this network can reach this PC on port ' + status.port + '.' : 'Off. Nothing on this PC listens for phones.'}</p></div></div>
      <label className="checkbox"><input type="checkbox" role="switch" checked={Boolean(status?.enabled)} disabled={busy || !status}
        onChange={event => void act(() => window.orbit.phoneSettings({ enabled: event.target.checked }))}/> Let paired phones connect</label>
      <label className="checkbox"><input type="checkbox" checked={Boolean(status?.tailnet)} disabled={busy || !status}
        onChange={event => void act(() => window.orbit.phoneSettings({ tailnet: event.target.checked }))}/> Also accept phones on my Tailscale network</label>
      <p className="muted">Off by default. With it on, phones signed in to your own Tailscale account can reach this PC away from home. Orbit never accepts connections from the open internet.</p>
    </section>
    <section className="setting-card">
      <div className="section-label"><span className="section-icon"><Icon name="folder"/></span><div><h2>Folders your phone can use</h2><p>Your phone can start tasks only in these folders and their subfolders. Every edit and command still waits for an approval.</p></div></div>
      {status?.folders?.length ? <ul className="phone-list">{status.folders.map(folder => <li key={folder.id}><span><strong>{folder.name}</strong><span className="muted">{folder.path}</span></span>
        <button className="secondary" disabled={busy} onClick={() => void act(() => window.orbit.phoneRemoveFolder(folder.id))}>Remove</button></li>)}</ul>
        : <p className="muted">No folders yet.</p>}
      <button className="secondary" disabled={busy || !status} onClick={() => void act(() => window.orbit.phoneAddFolder())}><Icon name="plus"/> Add a folder</button>
    </section>
    <section className="setting-card">
      <div className="section-label"><span className="section-icon"><Icon name="check"/></span><div><h2>Pair a phone</h2><p>In Orbit on your phone, open PC and scan this code. It works once and for five minutes.</p></div></div>
      {offer && status?.qr ? <div className="phone-pairing">
        <svg className="phone-qr" role="img" aria-label="Pairing code" viewBox={'-4 -4 ' + (status.qr.size + 8) + ' ' + (status.qr.size + 8)} shapeRendering="crispEdges">
          <rect x="-4" y="-4" width={status.qr.size + 8} height={status.qr.size + 8} fill="#ffffff"/><path d={status.qr.path} fill="#000000"/></svg>
        <div><p role="status">Expires in {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</p>
          {!status.hosts?.length && <p className="error">This PC has no local network address. Connect to Wi-Fi or Ethernet first.</p>}
          <div className="form-actions"><button className="secondary" onClick={() => void window.orbit.copy(offer.qr)}><Icon name="copy"/> Copy as text</button>
            <button className="secondary" disabled={busy} onClick={() => void act(() => window.orbit.phoneCancelPair())}>Cancel</button></div></div>
      </div> : <button className="primary" disabled={busy || !status?.listening} onClick={() => void act(() => window.orbit.phonePair())}>Show pairing code</button>}
      {!status?.listening && <p className="muted">Turn on phone access first.</p>}
    </section>
    <section className="setting-card">
      <div className="section-label"><span className="section-icon"><Icon name="phone"/></span><div><h2>Paired phones</h2><p>Check that the code matches the one your phone shows. Revoke a phone you lose or no longer use.</p></div></div>
      {status?.devices?.length ? <ul className="phone-list">{status.devices.map(device => <li key={device.id}><span><strong>{device.name}</strong>
        <span className="muted">{device.connected ? 'Connected now' : ago(device.lastSeen)} · {device.fingerprint}</span></span>
        <button className="secondary danger-text" disabled={busy} onClick={() => void act(() => window.orbit.phoneRevoke(device.id))}>Revoke</button></li>)}</ul>
        : <p className="muted">No phones are paired.</p>}
    </section></>}
  </div></section>;
}
