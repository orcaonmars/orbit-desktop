import * as en from './locales/en';
import { message as uiText } from './locale';
import { rich } from './text';
import { AdvancedGroup } from './advanced';
import { useEffect, useRef, useState } from 'react';
import type { DriveSetup } from '../drive-types';

const modelText = {
  ready: en.drive_setup_model_ready,
  'missing-model': en.drive_setup_model_missing,
  'missing-key': en.drive_setup_key_missing,
  'invalid-destination': en.drive_setup_address_invalid,
} as const;
const desktopText = {
  unchecked: en.drive_setup_desktop_unchecked,
  ready: en.drive_setup_desktop_ready,
  unavailable: en.drive_setup_desktop_unavailable,
  unsupported: en.drive_setup_desktop_unsupported,
} as const;

export function DriveSetupPanel({ revision, onChange }: { revision: string; onChange: (value: DriveSetup, revision: string) => void }) {
  const [snapshot, setSnapshot] = useState<{ report: DriveSetup; revision: string }>();
  const report = snapshot?.revision === revision ? snapshot.report : undefined;
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const token = useRef(0);
  const onResult = useRef(onChange);
  onResult.current = onChange;

  async function read(check: boolean) {
    const id = ++token.current;
    setBusy(check);
    if (check) setNotice(uiText(en.drive_checking_windows));
    try {
      const result = await window.orbit.driveSetup(check);
      if (token.current !== id) return;
      if (result.ok) {
        setSnapshot({ report: result.value, revision });
        onResult.current(result.value, revision);
        setNotice('');
      } else setNotice(result.error);
    } catch { if (token.current === id) setNotice(uiText(en.drive_check_failed)); }
    finally { if (token.current === id) setBusy(false); }
  }
  useEffect(() => { void read(false); return () => { token.current++; }; }, [revision]);

  return <AdvancedGroup title={uiText(en.check_drive_setup)}>
    <p className="muted">{report ? uiText(modelText[report.model]) : uiText(en.check_your_connection_and_desktop_without_sharing_your_screen)}</p>
    {report?.recipient && <p className="muted">{rich(en.request_destination, <strong>{report.recipient}</strong>)}</p>}
    {report && <p className="muted" role="status">{uiText(desktopText[report.desktop])}</p>}
    <div className="form-actions"><button className="secondary" type="button" disabled={busy} onClick={() => void read(true)}>{uiText(en.check_this_pc)}</button></div>
    {notice && <p className="muted" role="status">{notice}</p>}
  </AdvancedGroup>;
}
