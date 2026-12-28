import * as en from './locales/en';
import { message as uiText } from './locale';
import { keepDialogFocus } from './keyboard';
import { useEffect, useRef } from 'react';
import { rememberOpener } from './focus-return';
import { fleetKeys } from './fleet-shortcuts';
import { keyHint, shortcuts } from './shortcuts';
import { Icon } from './visuals';

const list = (keys: Record<string, { keys: readonly string[]; label: string }>) => <dl>{Object.entries(keys).map(([action, { keys, label }]) =>
  <div key={action}><dt>{uiText(label as typeof en.keyboard_shortcuts)}</dt><dd>{keys.map(name => <kbd key={name}>{keyHint(name)}</kbd>)}</dd></div>)}</dl>;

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
    <div className="scroll" tabIndex={0} role="region" aria-label={uiText(en.keyboard_shortcuts)}>{list(shortcuts)}<h3>{uiText(en.board_keys)}</h3>{list(fleetKeys)}</div>
  </section></div>;
}
