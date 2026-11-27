import { useEffect, useRef } from 'react';
import { shortcutRows } from './shortcuts';
import { Icon } from './visuals';

export default function ShortcutsSheet({ close }: { close: () => void }) {
  const exit = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    exit.current?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, []);
  return <div className="overlay"><section className="modal shortcuts-sheet" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts">
    <header><h2>Keyboard shortcuts</h2><button className="icon-plain" type="button" ref={exit}
      aria-label="Close keyboard shortcuts" title="Close keyboard shortcuts" onClick={close}><Icon name="close" size={18}/></button></header>
    <dl className="scroll">{shortcutRows.map(([keys, label]) => <div key={keys}><dt>{label}</dt><dd><kbd>{keys}</kbd></dd></div>)}</dl>
  </section></div>;
}

