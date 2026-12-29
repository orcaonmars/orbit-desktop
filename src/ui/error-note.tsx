import * as en from './locales/en';
import { message as uiText, translatedIssue } from './locale';
import { settingFor, showSection } from './settings-focus';
import { friendlyError } from '../friendly-error';
import { Details, shortened } from './text';

/** Shows an error as a short, calm sentence. The rest of it, and the original text, wait behind Details. */
export function ErrorNote({ error, name, className = 'error', id }: { error: string; name?: string; className?: string; id?: string }) {
  const { message, detail } = friendlyError(error, name);
  const [short, rest] = shortened(translatedIssue(message, name));
  // Keep the diagnostic, without stack frames or their local paths.
  const raw = detail && detail !== message ? detail.split(/\r?\n\s*at\s/, 1)[0] : '';
  return <><p id={id} className={className} role="alert">{short}</p>
    {(rest || raw) && <Details>{rest && <p>{rest}</p>}{raw && <code>{raw}</code>}</Details>}</>;
}

/** For an error that is fixed in Settings: opens them at the field or section it names. */
export function SettingLink({ error, open }: { error: string; open: () => void }) {
  const place = settingFor(friendlyError(error).message);
  return place ? <button type="button" className="secondary" onClick={() => { open(); showSection(...place); }}>{uiText(en.open_settings)}</button> : null;
}
