import { useEffect, useRef, useState } from 'react';
import { chatSearch, type ChatMatch } from './chat-search';
import type { Thread } from '../shared';
import { Icon, type IconName } from './visuals';

export interface PaletteAction { label: string; icon: IconName; keys?: string; run: () => void }
export function Palette({ actions, chats, openChat, close }: {
  actions: PaletteAction[]; chats: Thread[]; openChat: (chat: ChatMatch) => void; close: () => void;
}) {
  const [query, setQuery] = useState('');
  const [selected, select] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const navigatingToChat = useRef(false);
  const matches = chatSearch(chats, query);
  const commands = actions.filter(item => item.label.toLowerCase().includes(query.trim().toLowerCase()));
  const list: (PaletteAction & { id?: string; snippet?: ChatMatch['snippet'] })[] = [
    ...matches.map(match => ({ id: match.id, label: match.title, icon: 'chat' as const, snippet: match.snippet,
      run: () => openChat(match) })),
    ...commands,
  ];
  const current = Math.min(selected, Math.max(0, list.length - 1));
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    search.current?.focus();
    return () => { if (!navigatingToChat.current) previous?.focus(); };
  }, []);
  function run(action: PaletteAction & { id?: string }) {
    navigatingToChat.current = Boolean(action.id);
    close(); action.run();
  }
  return <div className="overlay palette-overlay"><section className="modal palette" role="dialog" aria-modal="true" aria-label="Command palette">
    <div className="palette-search"><Icon name="search"/><input ref={search} type="search" value={query} placeholder="Find an action" aria-label="Find an action" onChange={event => { setQuery(event.target.value); select(0); }} onKeyDown={event => {
      if (!list.length) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        select((current + (event.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length);
      } else if (event.key === 'Enter') { event.preventDefault(); run(list[current]); }
    }}/><button className="icon-plain" aria-label="Close command palette" title="Close command palette" onClick={close}><Icon name="close" size={16}/></button></div>
    <div className="palette-list scroll">{list.map((action, index) => <button key={action.id ?? action.label} className={index === current ? 'current' : ''} onMouseEnter={() => select(index)} onClick={() => run(action)}>
      <Icon name={action.icon} size={17}/><span>{action.label}{action.snippet && <small>{action.snippet.before}
        <mark>{action.snippet.match}</mark>{action.snippet.after}</small>}</span>{action.keys && <kbd>{action.keys}</kbd>}</button>)}
      {!list.length && <p className="muted">No chats match "{query}".</p>}</div>
  </section></div>;
}
