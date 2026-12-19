import * as en from './locales/en';
import { message as uiText } from './locale';
import { keepDialogFocus } from './keyboard';
import { useEffect } from 'react';
import { whatsNewItems, whatsNewTitle } from '../whats-new';
import { rememberOpener } from './focus-return';

export function WhatsNew({ carriedSettings, close }: { carriedSettings: boolean; close: () => void }) {
  // Focus moves in through autoFocus; on close it goes back to whatever opened this.
  useEffect(() => rememberOpener(), []);
  return <div className="overlay whats-new-overlay" onKeyDown={keepDialogFocus}>
    <section className="modal whats-new" role="dialog" aria-modal="true" aria-labelledby="whats-new-title">
      <h2 id="whats-new-title">{uiText(whatsNewTitle)}</h2>
      {carriedSettings && <p className="whats-new-intro muted">{uiText(en.your_chats_and_settings_came_with_you)}</p>}
      <ul className="scroll" tabIndex={0} aria-label={uiText(en.changes_in_this_version)}>
        {whatsNewItems.map(([title, body]) => <li key={title}><strong>{uiText(title)}</strong><p>{uiText(body)}</p></li>)}
      </ul>
      <button autoFocus type="button" className="primary" onClick={close}>{uiText(en.start_chatting)}</button>
    </section>
  </div>;
}
