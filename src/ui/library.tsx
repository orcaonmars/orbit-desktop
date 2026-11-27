import { useEffect, useState } from 'react';
import type { AppData, PhoneHealth } from '../shared';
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

export function Phone({ close, onHealth }: { close: () => void; onHealth?: (value: PhoneHealth) => void }) {
  const [health, setHealth] = useState<PhoneHealth>();
  const [busy, setBusy] = useState(false);
  async function refresh() {
    setBusy(true);
    const result = await window.orbit.phoneHealth();
    onHealth?.(result.ok ? result.value : { status: 'unreachable' });
    setHealth(result.ok ? result.value : { status: 'unreachable' });
    setBusy(false);
  }
  useEffect(() => { void refresh(); }, []);
  return <section className="settings scroll"><div className="page-inner">
    <div className="page-heading"><div><h1>Phone</h1><p>Check the PC Companion and connect your Orbit Android app.</p></div><button className="icon-plain" aria-label="Close phone" title="Close phone" onClick={close}><Icon name="close"/></button></div>
    <section className="setting-card phone-status"><div className="section-label"><span className="section-icon"><Icon name="phone"/></span><div><h2>Orbit PC Companion</h2><p role="status">{busy || !health ? 'Checking local status…' : health.status === 'unreachable' ? 'Companion not reachable on this PC' : health.status === 'paired' ? 'Running · phone paired' : 'Running on this PC'}{!busy && health?.version ? ' · v' + health.version : ''}</p></div></div><button className="secondary" disabled={busy} onClick={() => void refresh()}>Refresh</button></section>
    <section className="setting-card"><div className="section-label"><span className="section-icon"><Icon name="check"/></span><div><h2>Pair a phone</h2><p>Use the Windows Companion’s owner dashboard.</p></div></div>
      <ol className="pairing-steps"><li>Open the Orbit PC Companion owner dashboard on this PC.</li><li>Create a pairing code in the dashboard.</li><li>Open Companion in Orbit Android and enter the code using your configured private connection.</li></ol>
      <p className="muted">Review phone requests in the PC Companion dashboard.</p>
    </section>
  </div></section>;
}
