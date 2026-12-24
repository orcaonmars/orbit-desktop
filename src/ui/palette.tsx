import * as en from './locales/en';
import { message as uiText } from './locale';
import { useEffect, useRef, useState } from 'react';
import { chatSearch, resumeMatches, type ChatMatch } from './chat-search';
import type { Thread } from '../shared';
import { rememberOpener, takeRestoredFocus } from './focus-return';
import { keepDialogFocus, nextIndex } from './keyboard';
import { Icon, type IconName } from './visuals';

export const paletteOptionId = (index: number) => 'palette-option-' + index;

export interface PaletteAction { label: string; icon: IconName; keys?: string; run: () => void }
export function Palette({ actions, instant, chats, openChat, close, resume }: {
  instant?: boolean; resume?: string;
  actions: PaletteAction[]; chats: Thread[]; openChat: (chat: ChatMatch) => void; close: () => void;
}) {
  const onlySessions = resume !== undefined;
  const label = uiText(onlySessions ? en.palette_resume_saved : en.palette_find_action);
  const [query, setQuery] = useState(resume ?? '');
  const [selected, select] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const navigatingToChat = useRef(false);
  const ran = useRef(false);
  const matches = onlySessions ? resumeMatches(chats, query) : chatSearch(chats, query);
  const commands = onlySessions ? [] : actions.filter(item => item.label.toLowerCase().includes(query.trim().toLowerCase()));
  const list: (PaletteAction & { id?: string; snippet?: ChatMatch['snippet'] })[] = [
    ...matches.map(match => ({ id: match.id, label: match.title, icon: 'chat' as const, snippet: match.snippet,
      run: () => openChat(match) })),
    ...commands,
  ];
  const current = Math.min(selected, Math.max(0, list.length - 1));
  useEffect(() => {
    const restore = rememberOpener();
    search.current?.focus();
    return () => {
      if (navigatingToChat.current) return;
      restore();
      // An action decides where focus goes next. Only closing the search leaves it on the opener.
      if (ran.current) takeRestoredFocus();
    };
  }, []);
  function run(action: PaletteAction & { id?: string }) {
    navigatingToChat.current = Boolean(action.id);
    ran.current = true;
    close(); action.run();
  }
  return <div className={'overlay palette-overlay' + (instant ? ' instant' : '')} onKeyDown={keepDialogFocus}><section className="modal palette" role="dialog" aria-modal="true" aria-label={onlySessions ? uiText(en.resume_session) : uiText(en.command_palette)}>
    <div className="palette-search"><Icon name="search"/><input ref={search} type="search" value={query} placeholder={label} aria-label={label}
      role="combobox" aria-expanded={list.length > 0} aria-controls="palette-list" aria-autocomplete="list"
      aria-activedescendant={list.length ? paletteOptionId(current) : undefined} onChange={event => { setQuery(event.target.value); select(0); }} onKeyDown={event => {
      if (!list.length) return;
      const next = event.key === 'ArrowDown' || event.key === 'ArrowUp' ? nextIndex(event.key, current, list.length) : undefined;
      if (next !== undefined) {
        event.preventDefault();
        select(next);
        document.getElementById(paletteOptionId(next))?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      } else if (event.key === 'Enter') { event.preventDefault(); run(list[current]); }
    }}/><button className="icon-plain" aria-label={uiText(en.close_command_palette)} title={uiText(en.close_command_palette)} onClick={close}><Icon name="close" size={16}/></button></div>
    <div className="palette-list scroll" id="palette-list" role="listbox" aria-label={uiText(en.results)}>{list.map((action, index) => <button key={action.id ?? action.label}
      id={paletteOptionId(index)} role="option" aria-selected={index === current} className={index === current ? 'current' : ''} onMouseEnter={() => select(index)} onClick={() => run(action)}>
      <Icon name={action.icon} size={17}/><span>{action.label}{action.snippet && <small>{action.snippet.before}
        <mark>{action.snippet.match}</mark>{action.snippet.after}</small>}</span>{action.keys && <kbd>{action.keys}</kbd>}</button>)}
    </div>
    {!list.length && <p className="palette-empty muted" role="status">{onlySessions
      ? query.trim() ? uiText(en.no_saved_sessions_match_try_fewer_words) : uiText(en.your_saved_chats_and_tasks_will_appear_here)
      : query.trim()
      ? uiText(en.palette_no_matches, query)
      : uiText(en.no_chats_or_actions_to_show_yet)}</p>}
  </section></div>;
}
