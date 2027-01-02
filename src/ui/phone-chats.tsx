import * as en from './locales/en';
import { chatTitle, interfaceLanguage, message as uiText } from './locale';
import { Note } from './text';
import { useEffect, useRef, useState } from 'react';
import type { PhoneChat, Reply } from '../shared';
import { ErrorNote } from './error-note';

const shownChats = 8;
/** What the PC can refuse here, so it reads in the chosen language. */
export const phoneChatProblems: readonly string[] = [en.phone_chats_problem_kind, en.phone_chats_problem_count, en.phone_chats_problem_long];
const problem = (text: string) => phoneChatProblems.includes(text) ? uiText(text as typeof en.phone_chats_problem_kind) : text;

/** Chosen chats first, then the newest. A search looks through all of them. */
export function listedChats(chats: PhoneChat[], find: string) {
  const words = find.trim().toLowerCase();
  const found = chats.filter(chat => !words || chat.title.toLowerCase().includes(words))
    .sort((a, b) => Number(b.synced) - Number(a.synced) || b.updated - a.updated);
  // A refresh can shorten the list while it is filtered. Keep the field so the query can still be cleared.
  const showSearch = chats.length > shownChats || find.length > 0;
  return { chats: found.slice(0, Math.max(shownChats, found.filter(chat => chat.synced).length)), found: found.length, showSearch };
}

/** Choose the chats that stay the same on this PC and on paired phones. Off until the owner turns it on. */
export function PhoneChats({ on, busy, change }: { on: boolean; busy: boolean; change: (on: boolean) => void }) {
  const [chats, setChats] = useState<PhoneChat[]>();
  const [find, setFind] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const request = useRef(0);
  async function load(work: () => Promise<Reply<PhoneChat[]>>) {
    const order = ++request.current;
    const result = await work().catch(() => ({ ok: false as const, error: uiText(en.phone_change_failed) }));
    if (request.current !== order) return;
    if (result.ok) setChats(result.value);
    setError(result.ok ? '' : problem(result.error));
  }
  useEffect(() => {
    if (!on) return;
    const refresh = () => void load(() => window.orbit.phoneChats());
    refresh();
    // A phone can add a chat or change its title while this page is open.
    const stop = window.orbit.onThread(refresh);
    return () => { request.current++; stop(); };
  }, [on]);
  const list = listedChats(chats ?? [], find);
  return <section className="setting-card" aria-labelledby="phone-chats">
    <div className="section-label"><div><h2 id="phone-chats">{uiText(en.phone_chats)}</h2><p>{uiText(en.phone_chats_intro)}</p></div></div>
    <div className="settings-toggle"><label className="checkbox"><input type="checkbox" role="switch" checked={on} disabled={busy} aria-describedby="phone-chats-help"
      onChange={event => change(event.target.checked)}/>{uiText(en.phone_chats_switch)}</label>
    <Note id="phone-chats-help" className="muted font-note">{uiText(en.phone_chats_help)}</Note></div>
    {on && error && <ErrorNote error={error}/>}
    {on && chats && (!chats.length ? <p className="muted">{uiText(en.phone_chats_none)}</p> : <>
      {list.showSearch && <label className="phone-chat-find">{uiText(en.phone_chats_find)}<input type="search" value={find} onChange={event => setFind(event.target.value)}/></label>}
      <ul className="phone-list" aria-labelledby="phone-chats">{list.chats.map(chat => <li key={chat.id}><span>
        <label className="checkbox"><input type="checkbox" checked={chat.synced} disabled={saving} onChange={event => {
          const { checked } = event.target;
          setSaving(true);
          void load(() => window.orbit.phoneSyncChat(chat.id, checked)).finally(() => setSaving(false));
        }}/>{chatTitle(chat.title)}</label>
        {chat.tooLong && <span className="muted">{uiText(en.phone_chats_problem_long)}</span>}</span>
        <span className="muted">{new Date(chat.updated).toLocaleDateString(interfaceLanguage() === 'zh-CN' ? 'zh-CN' : undefined)}</span></li>)}</ul>
      <p className="muted" role="status">{!list.found ? uiText(en.phone_chats_no_match) : list.found > list.chats.length ? uiText(en.phone_chats_more, list.chats.length, list.found) : ''}</p>
    </>)}
  </section>;
}
