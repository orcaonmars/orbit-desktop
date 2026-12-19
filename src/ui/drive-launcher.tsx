import * as en from './locales/en';
import { message as uiText } from './locale';
import { useState } from 'react';
import type { DriveLauncherOptions } from '../drive-types';

export function DriveLauncherPanel({ value = { tray: false, shortcut: false }, onSaved }: {
  value?: DriveLauncherOptions; onSaved?: (options: DriveLauncherOptions) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  async function save(options: DriveLauncherOptions) {
    setBusy(true);
    try {
      const result = await window.orbit.driveLauncher(options);
      if (result.ok) onSaved?.(result.value.options);
      setNotice(result.ok ? result.value.notice : result.error);
    } catch { setNotice('Couldn’t change Drive’s Windows shortcuts. Try again.'); }
    finally { setBusy(false); }
  }
  return <details className="quick-settings">
    <summary>{uiText(en.windows_tray_and_shortcut)}</summary>
    <p className="muted">{uiText(en.these_open_drive_settings_or_stop_a_session_they)}</p>
    <label className="checkbox"><input type="checkbox" checked={value.tray} disabled={busy}
      onChange={event => void save({ ...value, tray: event.target.checked })}/>{uiText(en.show_drive_in_the_windows_tray)}</label>
    <label className="checkbox"><input type="checkbox" checked={value.shortcut} disabled={busy}
      onChange={event => void save({ ...value, shortcut: event.target.checked })}/>{uiText(en.open_drive_settings_with_ctrl_alt_shift_d)}</label>
    {notice && <p className="muted" role="status">{notice}</p>}
  </details>;
}
