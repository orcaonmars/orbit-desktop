import * as en from './locales/en';
import { message as uiText } from './locale';
import { keepDialogFocus } from './keyboard';
import { useEffect, useRef } from 'react';
import { rememberOpener } from './focus-return';
import { keyHint, shortcuts } from './shortcuts';
import { Icon } from './visuals';

export default function ShortcutsSheet({ close }: { close: () => void }) {
  const exit = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const restore = rememberOpener();
    exit.current?.focus();
    return restore;
  }, []);
  return <div className="overlay" onKeyDown={keepDialogFocus}><section className="modal shortcuts-sheet" role="dialog" aria-modal="true" aria-label={uiText(en.keyboard_shortcuts)}>
    <header><h2>{uiText(en.keyboard_shortcuts)}</h2><button className="icon-plain" type="button" ref={exit}
      aria-label={uiText(en.close_keyboard_shortcuts)} title={uiText(en.close_keyboard_shortcuts)} onClick={close}><Icon name="close" size={18}/></button></header>
    <div className="scroll" tabIndex={0} role="region" aria-label={uiText(en.keyboard_shortcuts)}><dl>{Object.entries(shortcuts).map(([action, { keys, label }]) => <div key={action}><dt>{uiText(label)}</dt><dd>{keys.map(name => <kbd key={name}>{keyHint(name)}</kbd>)}</dd></div>)}</dl></div>
  </section></div>;
}
