import notices from '../../THIRD_PARTY_NOTICES.md?raw';
import * as en from './locales/en';
import { message as uiText } from './locale';
import { Note } from './text';
import { keepDialogFocus } from './keyboard';
import { rememberOpener } from './focus-return';
import { useEffect, useState } from 'react';

export interface LicenseRow { name: string; version: string; license: string }

/** The packages that ship with Pagoda, read from the table rows of the notices file. Test data at its end is not part of the app. */
export function licenseRows(text: string): LicenseRow[] {
  const shipped = text.split(/^Test data\b/m)[0];
  const rows = new Map<string, LicenseRow>();
  for (const [, name, version, license] of shipped.matchAll(/^\| `((?:@[\w.-]+\/)?[\w.-]+)@([^`]+)` \| ([^|]+?) \|$/gm)) {
    rows.set(name + '@' + version, { name, version, license });
  }
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

const shipped = licenseRows(notices);

/** A button under About Pagoda. The list opens as a dialog, so Settings keeps a single Advanced disclosure per section. */
export function OpenSourceLicenses({ rows = shipped, initiallyOpen = false }: { rows?: LicenseRow[]; initiallyOpen?: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  return <>
    <button type="button" className="secondary" onClick={() => setOpen(true)}>{uiText(en.open_source_licenses)}</button>
    {open && <LicensesDialog rows={rows} close={() => setOpen(false)}/>}
  </>;
}

function LicensesDialog({ rows, close }: { rows: LicenseRow[]; close: () => void }) {
  // Focus moves in through autoFocus; on close it goes back to the button.
  useEffect(() => rememberOpener(), []);
  return <div className="overlay" onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    keepDialogFocus(event);
  }}>
    <section className="modal licenses" role="dialog" aria-modal="true" aria-labelledby="licenses-title">
      <h2 id="licenses-title">{uiText(en.open_source_licenses)}</h2>
      <Note className="muted">{uiText(en.open_source_licenses_note)}</Note>
      <ul className="license-list scroll" tabIndex={0} aria-label={uiText(en.open_source_licenses)}>
        {rows.map(row => <li key={row.name + '@' + row.version}><span>{row.name} {row.version}</span> <span className="muted">{row.license}</span></li>)}
      </ul>
      <button autoFocus type="button" className="primary" onClick={close}>{uiText(en.flow_copy_19)}</button>
    </section>
  </div>;
}
