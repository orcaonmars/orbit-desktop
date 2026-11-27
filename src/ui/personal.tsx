import { useState } from 'react';
import type { AppData, MemoryItem, PersonalSettings, Thread } from '../shared';
import { Icon } from './visuals';

interface SettingsProps { data: AppData; update: (next: AppData) => void }

export function Personal({ data, update }: SettingsProps) {
  const [fields, setFields] = useState<PersonalSettings>(() => data.personal ?? { name: '', about: '', reply: '' });
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      const result = await window.orbit.setPersonal(fields);
      if (result.ok) { setFields(result.value); update({ ...data, personal: result.value }); setStatus('Saved'); }
      else setStatus(result.error);
    } finally { setBusy(false); }
  }
  return <section className="setting-card"><div className="section-label"><h2>Personal</h2></div>
    <form className="personal-form" onSubmit={event => { event.preventDefault(); void save(); }}>
      <label>Name<input value={fields.name} maxLength={80} onChange={event => setFields({ ...fields, name: event.target.value })}/></label>
      <label>What should Orbit know about you?<textarea value={fields.about} maxLength={1500} rows={3}
        onChange={event => setFields({ ...fields, about: event.target.value })}/></label>
      <label>How should Orbit reply?<textarea value={fields.reply} maxLength={1500} rows={3}
        onChange={event => setFields({ ...fields, reply: event.target.value })}/></label>
      <div className="form-actions"><span role="status" className="muted">{status}</span><button className="primary" disabled={busy}>Save</button></div>
    </form>
  </section>;
}

export function Memory({ data, update }: SettingsProps) {
  const [error, setError] = useState('');
  async function toggle(value: boolean) {
    const result = await window.orbit.setUseMemory(value);
    if (result.ok) update({ ...data, useMemory: value }); else setError(result.error);
  }
  async function remove(item: MemoryItem) {
    const result = await window.orbit.removeMemory(item.id);
    if (result.ok) update({ ...data, memory: data.memory?.filter(memory => memory.id !== item.id) }); else setError(result.error);
  }
  return <section className="setting-card"><div className="section-label"><div><h2>Memory</h2>
    <p>Orbit uses these in every chat. Only you add them.</p></div></div>
    <label className="checkbox"><input type="checkbox" role="switch" checked={Boolean(data.useMemory)}
      onChange={event => void toggle(event.target.checked)}/> Use memory in chats</label>
    <div className="memory-list">{data.memory?.map(item => <div key={item.id}><p>{item.text}</p>
      <button type="button" className="icon-plain danger-text" aria-label="Delete memory" title="Delete memory"
        onClick={() => void remove(item)}><Icon name="close" size={16}/></button>
    </div>)}</div>
    {error && <p className="error" role="status">{error}</p>}
  </section>;
}

export function ArchivedChats({ chats, unarchive, remove }: {
  chats: Thread[]; unarchive: (chat: Thread) => void; remove: (chat: Thread) => void;
}) {
  return <section className="setting-card"><div className="section-label"><h2>Archived chats</h2></div>
    {chats.map(chat => <div className="archived-chat" key={chat.id}><span>{chat.title}</span>
      <button type="button" className="secondary" onClick={() => unarchive(chat)}>Unarchive</button>
      <button type="button" className="secondary danger-text" onClick={() => remove(chat)}>Delete</button>
    </div>)}
    {!chats.length && <p className="muted">No archived chats.</p>}
  </section>;
}
