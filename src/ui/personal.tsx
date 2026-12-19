import * as en from './locales/en';
import { message as uiText } from './locale';
import { useState } from 'react';
import type { AppData, MemoryItem, PersonalSettings, Thread } from '../shared';
import { Icon } from './visuals';
import { ErrorNote } from './error-note';

/** Shortens an item's text so an action button can name it without reading out a whole paragraph. */
export function itemName(text: string, limit = 60) {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (!flat) return 'without a name';
  return flat.length > limit ? flat.slice(0, limit - 3).trimEnd() + '...' : flat;
}

interface SettingsProps { data: AppData; update: (next: AppData) => void }

export function Personal({ data, update }: SettingsProps) {
  const [fields, setFields] = useState<PersonalSettings>(() => data.personal ?? { name: '', about: '', reply: '' });
  const [status, setStatus] = useState<{ kind: 'saved' } | { kind: 'error'; message: string }>();
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      const result = await window.orbit.setPersonal(fields);
      if (result.ok) { setFields(result.value); update({ ...data, personal: result.value }); setStatus({ kind: 'saved' }); }
      else setStatus({ kind: 'error', message: result.error });
    } catch { setStatus({ kind: 'error', message: uiText(en.flow_copy_1) }); }
    finally { setBusy(false); }
  }
  return <section className="setting-card" role="group" aria-labelledby="settings-profile"><div className="section-label">
    <span className="section-icon"><Icon name="profile"/></span><h2 id="settings-profile">{uiText(en.personal)}</h2></div>
    <form className="personal-form" onSubmit={event => { event.preventDefault(); void save(); }}>
      <label>{uiText(en.name)}<input value={fields.name} maxLength={80} onChange={event => setFields({ ...fields, name: event.target.value })}/></label>
      <label>{uiText(en.what_should_orbit_know_about_you)}<textarea value={fields.about} maxLength={1500} rows={3}
        onChange={event => setFields({ ...fields, about: event.target.value })}/></label>
      <label>{uiText(en.how_should_orbit_reply)}<textarea value={fields.reply} maxLength={1500} rows={3}
        onChange={event => setFields({ ...fields, reply: event.target.value })}/></label>
      <div className="form-actions">{!busy && status?.kind === 'error' ? <ErrorNote error={status.message}/>
        : <span role="status" className="muted">{busy ? uiText(en.saving) : status?.kind === 'saved' ? uiText(en.flow_copy_0) : ''}</span>}<button className="primary" disabled={busy}>{uiText(en.save)}</button></div>
    </form>
  </section>;
}

export function Memory({ data, update }: SettingsProps) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function change(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError('');
    try { await work(); }
    catch { setError(uiText(en.memory_update_failed)); }
    finally { setBusy(false); }
  }
  async function toggle(value: boolean) {
    const result = await window.orbit.setUseMemory(value);
    if (result.ok) update({ ...data, useMemory: value }); else setError(result.error);
  }
  async function remove(item: MemoryItem) {
    const result = await window.orbit.removeMemory(item.id);
    if (result.ok) update({ ...data, memory: data.memory?.filter(memory => memory.id !== item.id) }); else setError(result.error);
  }
  return <section className="setting-card" role="group" aria-labelledby="settings-memory"><div className="section-label">
    <span className="section-icon"><Icon name="book"/></span><div><h2 id="settings-memory">{uiText(en.memory)}</h2>
    <p>{uiText(en.orbit_uses_these_in_every_chat_only_you_add)}</p></div></div>
    <label className="checkbox"><input type="checkbox" role="switch" checked={Boolean(data.useMemory)}
      disabled={busy} onChange={event => {
        const value = event.target.checked;
        void change(() => toggle(value));
      }}/>{uiText(en.use_memory_in_chats)}</label>
    <div className="memory-list" aria-busy={busy}>{data.memory?.map(item => <div key={item.id}><p>{item.text}</p>
      <button type="button" className="icon-plain danger-text" aria-label={uiText(en.l10n_delete_memory_0, itemName(item.text))} title={uiText(en.delete_memory)}
        disabled={busy} onClick={() => void change(() => remove(item))}><Icon name="close" size={16}/></button>
    </div>)}</div>
    {busy && <p className="muted" role="status">{uiText(en.updating_memory)}</p>}
    {!data.memory?.length && <p className="muted">{uiText(en.nothing_saved_yet_choose_remember_this_on_a_message)}</p>}
    {error && <ErrorNote error={error}/>}
  </section>;
}

export function ArchivedChats({ chats, unarchive, remove }: {
  chats: Thread[]; unarchive: (chat: Thread) => void | Promise<string | undefined>; remove: (chat: Thread) => void;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function restore(chat: Thread) {
    if (busy) return;
    setBusy(true); setError('');
    try { setError((await unarchive(chat)) || ''); }
    catch { setError(uiText(en.chat_could_not_restore)); }
    finally { setBusy(false); }
  }
  return <section className="setting-card" role="group" aria-labelledby="settings-archive"><div className="section-label">
    <span className="section-icon"><Icon name="archive"/></span><h2 id="settings-archive">{uiText(en.archived_chats)}</h2></div>
    {busy && <p className="muted" role="status">{uiText(en.restoring_chat)}</p>}
    {error && <ErrorNote error={error}/>}
    {chats.map(chat => <div className="archived-chat" key={chat.id}><span>{chat.title}</span>
      <button type="button" className="secondary" aria-label={uiText(en.l10n_unarchive_chat_0, itemName(chat.title))} disabled={busy} onClick={() => void restore(chat)}>{uiText(en.unarchive)}</button>
      <button type="button" className="secondary danger-text" aria-label={uiText(en.l10n_delete_chat_0, itemName(chat.title))} disabled={busy} onClick={() => remove(chat)}>{uiText(en.msg_delete)}</button>
    </div>)}
    {!chats.length && <p className="muted">{uiText(en.no_archived_chats_choose_archive_in_a_chat_s)}</p>}
  </section>;
}
