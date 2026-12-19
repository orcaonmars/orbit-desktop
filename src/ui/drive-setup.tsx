import * as en from './locales/en';
import { message as uiText } from './locale';
import { useEffect, useRef, useState } from 'react';
import type { DriveSetup } from '../drive-types';

const modelText: Record<DriveSetup['model'], string> = {
  ready: 'A model is selected. Use Test connection above to check it online.',
  'missing-model': 'Choose a model connection in Settings. The offline demo does not need one.',
  'missing-key': 'This connection needs a key. Check its settings above.',
  'invalid-destination': 'Check the connection address in Settings.',
};
const desktopText: Record<DriveSetup['desktop'], string> = {
  unchecked: 'Check the Windows desktop without capturing it.',
  ready: 'The helper can reach the signed-in desktop. Nothing on the screen was read.',
  unavailable: 'Open Orbit normally, not as administrator, on the unlocked Windows desktop. Reinstall if the helper is missing.',
  unsupported: 'Live Drive needs a Windows desktop.',
};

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

  return <details className="quick-settings">
    <summary>{uiText(en.check_drive_setup)}</summary>
    <p className="muted">{report ? modelText[report.model] : uiText(en.check_your_connection_and_desktop_without_sharing_your_screen)}</p>
    {report?.recipient && <p className="muted">{uiText(en.request_destination)}<strong>{report.recipient}</strong></p>}
    {report && <p className="muted" role="status">{desktopText[report.desktop]}</p>}
    <div className="form-actions"><button className="secondary" type="button" disabled={busy} onClick={() => void read(true)}>{uiText(en.check_this_pc)}</button></div>
    {notice && <p className="muted" role="status">{notice}</p>}
  </details>;
}
