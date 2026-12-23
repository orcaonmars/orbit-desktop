import * as en from './locales/en';
import { message as uiText } from './locale';
import { AdvancedGroup } from './advanced';
import { useState } from 'react';
import type { DriveAppNote } from '../drive-types';

export function DriveNotesEditor({ notes = [], onSaved }: {
  notes?: DriveAppNote[]; onSaved?: (notes: DriveAppNote[]) => void;
}) {
  const [program, setProgram] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  async function save(values: DriveAppNote[], summary: string) {
    setBusy(true);
    try {
      const result = await window.orbit.driveAppNotes(values);
      if (result.ok) { onSaved?.(result.value); setProgram(''); setNote(''); }
      setStatus(result.ok ? summary : result.error);
    } catch { setStatus(uiText(en.drive_notes_save_failed)); }
    finally { setBusy(false); }
  }

  return <AdvancedGroup title={uiText(en.notes_for_one_app)}>
    <p className="muted">{uiText(en.save_a_short_preference_like_prefer_the_home_tab)}</p>
    {notes.length > 0 && <ul aria-label={uiText(en.saved_app_notes)}>
      {notes.map(item => <li key={item.program}>
        <strong>{item.program}</strong>{' · '}{item.note}{' '}
        <button className="secondary" type="button" disabled={busy} aria-label={uiText(en.drive_edit_note, item.program)}
          onClick={() => { setProgram(item.program); setNote(item.note); }}>{uiText(en.edit)}</button>{' '}
        <button className="secondary" type="button" disabled={busy} aria-label={uiText(en.drive_remove_note, item.program)}
          onClick={() => void save(notes.filter(n => n.program !== item.program), uiText(en.drive_note_removed))}>{uiText(en.remove)}</button>
      </li>)}
    </ul>}
    <div className="form-grid">
      <label>{uiText(en.program_filename)}<input value={program} maxLength={53} placeholder={uiText(en.notepad_exe)}
        disabled={busy} spellCheck={false} autoComplete="off" onChange={e => setProgram(e.target.value)}/></label>
      <label>{uiText(en.preference)}<input value={note} maxLength={120} placeholder={uiText(en.prefer_the_home_tab)}
        disabled={busy} onChange={e => setNote(e.target.value)}/></label>
    </div>
    <div className="form-actions"><button type="button" className="secondary" disabled={busy || !program.trim() || !note.trim()}
      onClick={() => {
        const name = program.trim().toLowerCase();
        void save([...notes.filter(n => n.program !== name), { program: name, note: note.trim() }], uiText(en.drive_note_saved));
      }}>{uiText(en.save_app_note)}</button></div>
    {status && <p role="status" className="muted">{status}</p>}
  </AdvancedGroup>;
}
