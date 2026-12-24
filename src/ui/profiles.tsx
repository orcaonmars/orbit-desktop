import './profiles.css';
import * as en from './locales/en';
import { message as uiText } from './locale';
import { useEffect, useRef, useState } from 'react';
import { mainProfile, profileLimits, type Profile, type ProfileList, type Reply } from '../shared';
import { Icon } from './visuals';
import { ErrorNote } from './error-note';

/** What src/main/profiles.ts can refuse, so it reads in the chosen language. */
export const profileProblems: readonly string[] = [en.profile_problem_name, en.profile_problem_taken, en.profile_problem_gone, en.profile_problem_open, en.profile_problem_count];
const nameOf = (profile: Profile) => profile.id === mainProfile ? uiText(en.profile_main) : profile.name;

let wanted = false;
function focusSection() {
  const title = document.getElementById('settings-profiles');
  title?.scrollIntoView(); title?.focus({ preventScroll: true });
  return Boolean(title);
}
/** Settings loads on demand. When it isn't open yet, it moves focus here itself once it is. */
function showSection() { wanted = !focusSection(); }
/** For Settings as it opens: true when it was opened for this section, which then has focus. */
export function openedForProfiles() {
  const mine = wanted;
  wanted = false;
  return mine && focusSection();
}

function useProfiles() {
  const [list, setList] = useState<ProfileList>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  /** Runs one request at a time. Undefined means it failed, and the reason is shown. */
  async function run<T>(work: () => Promise<Reply<T>>): Promise<T | undefined> {
    setBusy(true); setError('');
    try {
      const result = await work();
      if (result.ok) return result.value;
      setError(profileProblems.includes(result.error) ? uiText(result.error as typeof en.profile_problem_name) : result.error);
    } catch { setError(uiText(en.flow_copy_1)); }
    finally { setBusy(false); }
  }
  const load = async () => { const next = await run(() => window.orbit.profiles()); if (next) setList(next); };
  useEffect(() => { void load(); }, []);
  return { list, setList, error, busy, run, load };
}

/** The name at the bottom of the sidebar. One tap opens the list, a second one switches. */
export function ProfileMenu({ name, manage }: { name: string; manage: () => void }) {
  const { list, error, busy, run, load } = useProfiles();
  const menu = useRef<HTMLDetailsElement>(null);
  const current = list?.profiles.find(profile => profile.id === list.current);
  const shown = current && current.id !== mainProfile ? name + ' · ' + current.name : name;
  const close = () => { if (menu.current) menu.current.open = false; };
  return <details className="profile-menu" ref={menu} onToggle={event => { if (event.currentTarget.open) void load(); }}
    onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) close(); }}
    onKeyDown={event => {
      if (event.key !== 'Escape' || !menu.current?.open) return;
      event.stopPropagation(); close(); menu.current.querySelector('summary')?.focus();
    }}>
    <summary title={uiText(en.profile_switch, [shown])}><span className="profile-letter" aria-hidden="true">{name[0].toUpperCase()}</span><span>{shown}</span></summary>
    <div className="flyout" role="group" aria-label={uiText(en.profiles)}>
      {list?.profiles.map(profile => <button key={profile.id} type="button" disabled={busy} aria-current={profile.id === list.current || undefined}
        onClick={() => { if (profile.id === list.current) close(); else void run(() => window.orbit.openProfile(profile.id)); }}>
        <span>{nameOf(profile)}</span>{profile.id === list.current && <Icon name="check" size={16}/>}</button>)}
      {error && <ErrorNote error={error}/>}
      <button type="button" className="manage-models" onClick={() => { close(); manage(); showSection(); }}><span>{uiText(en.profile_manage)}</span></button>
    </div>
  </details>;
}

export function ProfileSettings() {
  const { list, setList, error, busy, run, load } = useProfiles();
  const [name, setName] = useState('');
  const [edit, setEdit] = useState<Profile>();
  return <section className="setting-card" role="group" aria-labelledby="settings-profiles">
    <div className="section-label"><span className="section-icon"><Icon name="profile"/></span><div><h2 id="settings-profiles" tabIndex={-1}>{uiText(en.profiles)}</h2>
      <p>{uiText(en.profiles_note)}</p></div></div>
    <ul className="profile-list">{list?.profiles.map(profile => {
      const label = nameOf(profile), open = profile.id === list.current;
      return <li key={profile.id}>{edit?.id === profile.id
        ? <form className="profile-new" onSubmit={event => { event.preventDefault(); void run(() => window.orbit.renameProfile(profile.id, edit.name)).then(next => { if (next) { setList(next); setEdit(undefined); } }); }}>
          <label>{uiText(en.profile_name)}<input autoFocus value={edit.name} maxLength={profileLimits.name} onChange={event => setEdit({ ...profile, name: event.target.value })}/></label>
          <button className="secondary" disabled={busy || !edit.name.trim()}>{uiText(en.save)}</button>
          <button type="button" className="secondary" onClick={() => setEdit(undefined)}>{uiText(en.cancel)}</button></form>
        : <><span>{label}{open && <small className="muted"> {uiText(en.profile_open_now)}</small>}</span>
          {!open && <button type="button" className="secondary" disabled={busy} aria-label={uiText(en.profile_open_named, [label])} onClick={() => void run(() => window.orbit.openProfile(profile.id))}>{uiText(en.profile_open)}</button>}
          {profile.id !== mainProfile && <button type="button" className="secondary" disabled={busy} aria-label={uiText(en.profile_rename_named, [label])} onClick={() => setEdit(profile)}>{uiText(en.profile_rename)}</button>}
          {profile.id !== mainProfile && !open && <button type="button" className="secondary" disabled={busy} aria-label={uiText(en.profile_delete_named, [label])}
            onClick={() => void run(() => window.orbit.deleteProfile(profile.id)).then(next => next && setList(next))}>{uiText(en.profile_delete)}</button>}</>}</li>;
    })}</ul>
    {list && list.profiles.length < profileLimits.count && <form className="profile-new" onSubmit={event => {
      event.preventDefault(); void run(() => window.orbit.createProfile(name)).then(made => { if (made) { setName(''); void load(); } });
    }}><label>{uiText(en.profile_new)}<input value={name} maxLength={profileLimits.name} placeholder={uiText(en.profile_example)} onChange={event => setName(event.target.value)}/></label>
      <button className="secondary" disabled={busy || !name.trim()}>{uiText(en.profile_add)}</button></form>}
    {error && <ErrorNote error={error}/>}
  </section>;
}
