import * as en from './locales/en';
import { chatTitle, message as uiText } from './locale';
import { useEffect, useRef, useState } from 'react';
import { chatSearch, resumeMatches, type ChatMatch } from './chat-search';
import type { Thread } from '../shared';
import { rememberOpener, takeRestoredFocus } from './focus-return';
import { keepDialogFocus, nextIndex } from './keyboard';
import { findActions } from './palette-search';
import { ariaKeys, keyHint, keysOf, type Shortcut } from './shortcuts';
import { Icon, type IconName } from './visuals';

export const paletteOptionId = (index: number) => 'palette-option-' + index;

export interface PaletteAction { label: string; icon: IconName; run: () => void;
  /** The shortcut that does the same. */
  shortcut?: Shortcut;
  /** Other words for it, with commas between them. */
  words?: string;
  /** What Ctrl+Enter does instead. */
  second?: { label: string; run: () => void } }
export function Palette({ actions, chats, openChat, renameChat, close, resume }: {
  resume?: string; renameChat?: (id: string) => void;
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
  const commands = onlySessions ? [] : findActions(actions, query).map(({ item, alias }) => ({ ...item, alias }));
  const list: (PaletteAction & { id?: string; alias?: string; snippet?: ChatMatch['snippet'] })[] = [
    ...matches.map(match => ({ id: match.id, label: chatTitle(match.title), icon: 'chat' as const, snippet: match.snippet,
      run: () => openChat(match), second: renameChat && { label: uiText(en.rename), run: () => renameChat(match.id) } })),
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
  function run(action: PaletteAction & { id?: string }, second = false) {
    if (second && !action.second) return;
    navigatingToChat.current = Boolean(action.id) && !second;
    ran.current = true;
    close(); (second ? action.second! : action).run();
  }
  return <div className="overlay palette-overlay instant" onKeyDown={keepDialogFocus}><section className="modal palette" role="dialog" aria-modal="true" aria-label={onlySessions ? uiText(en.resume_session) : uiText(en.command_palette)}>
    <div className="palette-search"><Icon name="search"/><input ref={search} type="search" value={query} placeholder={label} aria-label={label}
      role="combobox" aria-expanded={list.length > 0} aria-controls="palette-list" aria-autocomplete="list"
      aria-activedescendant={list.length ? paletteOptionId(current) : undefined} onChange={event => { setQuery(event.target.value); select(0); }} onKeyDown={event => {
      if (!list.length) return;
      const next = event.key === 'ArrowDown' || event.key === 'ArrowUp' ? nextIndex(event.key, current, list.length) : undefined;
      if (next !== undefined) {
        event.preventDefault();
        select(next);
        document.getElementById(paletteOptionId(next))?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      } else if (event.key === 'Enter') { event.preventDefault(); run(list[current], event.ctrlKey || event.metaKey); }
    }}/><button className="icon-plain" aria-label={uiText(en.close_command_palette)} title={uiText(en.close_command_palette)} onClick={close}><Icon name="close" size={16}/></button></div>
    <div className="palette-list scroll" id="palette-list" role="listbox" aria-label={uiText(en.results)}>{list.map((action, index) => <button key={action.id ?? action.label}
      id={paletteOptionId(index)} role="option" aria-selected={index === current} className={index === current ? 'current' : ''} aria-keyshortcuts={action.shortcut && ariaKeys(action.shortcut)} onMouseEnter={() => select(index)} onClick={() => run(action)}>
      <Icon name={action.icon} size={17}/><span>{action.label}{action.alias && <small>{action.alias}</small>}{action.snippet && <small>{action.snippet.before}
        <mark>{action.snippet.match}</mark>{action.snippet.after}</small>}</span>{action.shortcut && <kbd>{keysOf(action.shortcut)}</kbd>}</button>)}
    </div>
    {list[current]?.second && <p className="palette-second"><kbd>{keyHint('Ctrl+Enter')}</kbd> {list[current].second.label}</p>}
    {!list.length && <p className="palette-empty muted" role="status">{onlySessions
      ? query.trim() ? uiText(en.no_saved_sessions_match_try_fewer_words) : uiText(en.your_saved_chats_and_tasks_will_appear_here)
      : query.trim()
      ? uiText(en.palette_no_matches, query)
      : uiText(en.no_chats_or_actions_to_show_yet)}</p>}
  </section></div>;
}
