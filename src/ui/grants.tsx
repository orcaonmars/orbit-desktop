import { useEffect, useState } from 'react';
import type { Allowed } from '../shared';
import { ErrorNote } from './error-note';
import { message as uiText } from './locale';
import * as en from './locales/en';
import { rich } from './text';
import { Icon } from './visuals';

const none: Allowed = { grants: [], offers: [] };
/** What the main process allows right now. It says so again whenever a grant is given, removed or runs out. */
export function useAllowed(): Allowed {
  const [allowed, setAllowed] = useState(none);
  useEffect(() => {
    let live = true, told = false;
    const stop = window.orbit.onAllowed(next => { told = true; setAllowed(next); });
    void window.orbit.allowed().then(result => { if (live && !told && result.ok) setAllowed(result.value); }).catch(() => undefined);
    return () => { live = false; stop(); };
  }, []);
  return allowed;
}

/** Says that a folder is open read-only, and asks about it again. The question itself is a system dialog. */
export function ReadOnlyChip({ allowed, thread, folder, failed }: { allowed: Allowed; thread: string; folder?: string; failed: (error: string) => void }) {
  if (!folder || !allowed.trusted || allowed.trusted.includes(folder)) return null;
  return <button type="button" className="grant-chip" title={uiText(en.folder_read_only_help)}
    onClick={() => void window.orbit.trustFolder(thread).then(result => { if (!result.ok) failed(result.error); }).catch(() => failed(uiText(en.folder_trust_failed)))}>
    <span>{uiText(en.folder_read_only)}</span></button>;
}

/** The commands this project may run without asking, in the bar over the chat. */
export function GrantChips({ allowed, folder, failed }: { allowed: Allowed; folder?: string; failed: (error: string) => void }) {
  const mine = allowed.grants.filter(grant => grant.folderId === folder);
  if (!mine.length) return null;
  return <div className="grant-chips" role="group" aria-label={uiText(en.grants_title)}>{mine.map(grant =>
    <button type="button" key={grant.id} className="grant-chip" title={uiText(en.grant_remove, grant.command)} aria-label={uiText(en.grant_remove, grant.command)}
      onClick={() => void window.orbit.removeGrant(grant.id).then(result => { if (!result.ok) failed(result.error); }).catch(() => failed(uiText(en.grant_failed)))}>
      <span>{rich(en.grant_allowed, <code>{grant.command}</code>)}</span><Icon name="close" size={16}/></button>)}</div>;
}

/** The same commands in Settings, for every project. */
export function GrantList() {
  const { grants } = useAllowed();
  const [problem, setProblem] = useState('');
  return <>
    <h3 id="settings-grants">{uiText(en.grants_title)}</h3>
    <p className="muted">{uiText(en.grants_help)}</p>
    {grants.length ? <ul className="never-run-list" aria-labelledby="settings-grants">{grants.map(grant => <li key={grant.id}>
      <span><code>{grant.command}</code><small className="muted grant-folder">{grant.folder}</small></span>
      <button type="button" className="secondary" aria-label={uiText(en.never_run_remove_name, grant.command)}
        onClick={() => void window.orbit.removeGrant(grant.id).then(result => setProblem(result.ok ? '' : result.error)).catch(() => setProblem(uiText(en.grant_failed)))}>{uiText(en.remove)}</button>
    </li>)}</ul> : <p className="muted">{uiText(en.grants_none)}</p>}
    {problem && <ErrorNote error={problem}/>}
  </>;
}

/** Asked once in a project, after ten edits were allowed by hand. */
export function EditOffer({ accept, dismiss }: { accept: () => void; dismiss: () => void }) {
  return <section className="edit-offer" aria-labelledby="edit-offer-title">
    <p id="edit-offer-title" role="status">{uiText(en.edit_offer)}</p>
    <div><button type="button" className="secondary" onClick={dismiss}>{uiText(en.edit_offer_no)}</button>
      <button type="button" className="secondary" onClick={accept}>{uiText(en.edit_offer_yes)}</button></div>
  </section>;
}
