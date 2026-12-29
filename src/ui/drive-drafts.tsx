import * as en from './locales/en';
import { message as uiText } from './locale';
import { AdvancedGroup } from './advanced';
import { useState } from 'react';
import type { DriveDraft } from '../drive-types';

export function DriveDraftsPanel({ values = [], enabled, draft, busy, onLoad, onSaved }: {
  values?: DriveDraft[]; enabled: boolean; draft: string; busy: boolean; onLoad: (goal: string) => void; onSaved?: (values: DriveDraft[]) => void;
}) {
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');

  async function save(next: DriveDraft[], message: string) {
    setSaving(true);
    try {
      const result = await window.orbit.driveDrafts(next);
      if (result.ok) { setName(''); onSaved?.(result.value); }
      setNotice(result.ok ? message : result.error);
    } catch { setNotice(uiText(en.drive_drafts_save_failed)); }
    finally { setSaving(false); }
  }

  const hint = values.length ? en.save_a_request_you_wrote_not_a_recording_of
    : !enabled ? en.drive_draft_enable
    : !draft.trim() ? en.drive_draft_enter
    : !name.trim() ? en.drive_draft_name : en.drive_draft_ready;

  return <AdvancedGroup title={uiText(en.saved_dry_runs)}>
    <p className="muted">{uiText(hint)}</p>
    {values.length > 0 && <ul aria-label={uiText(en.saved_drive_drafts)}>
      {values.map(item => <li key={item.name}><strong>{item.name}</strong>{' '}
        <button type="button" className="secondary" disabled={busy || saving} aria-label={uiText(en.drive_load_draft, item.name)}
          onClick={() => onLoad(item.goal)}>{uiText(en.load)}</button>{' '}
        <button type="button" className="secondary" disabled={busy || saving} aria-label={uiText(en.drive_remove_draft, item.name)}
          onClick={() => void save(values.filter(v => v.name !== item.name), uiText(en.drive_dry_removed))}>{uiText(en.remove)}</button>
      </li>)}
    </ul>}
    <label>{uiText(en.draft_name)}<input maxLength={32} value={name} disabled={busy || saving} placeholder={uiText(en.check_a_menu)}
      onChange={e => setName(e.target.value)}/></label>
    <div className="form-actions"><button type="button" className="secondary" disabled={busy || saving || !name.trim() || !draft.trim()}
      onClick={() => {
        const label = name.trim();
        void save([...values.filter(v => v.name.toLowerCase() !== label.toLowerCase()), { name: label, goal: draft.trim() }],
          uiText(en.drive_dry_saved));
      }}>{uiText(en.save_current_request)}</button></div>
    {notice && <p className="muted" role="status">{notice}</p>}
  </AdvancedGroup>;
}
