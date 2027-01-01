import { useEffect, useMemo, useRef, type CSSProperties } from 'react';
import type { Thread } from '../shared';
import { forkFamily } from '../chat-fork';
import type { ChatMatch } from './chat-search';
import { Icon } from './visuals';
import * as en from './locales/en';
import { message as uiText } from './locale';
import './chat-branches.css';

function BranchIcon({ size = 16 }: { size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M6 8v8M6 12h6a6 6 0 0 0 6-6M8 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0M8 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0M20 4a2 2 0 1 1-4 0 2 2 0 1 1 4 0"/></svg>;
}

function ForkMessageButton({ disabled, fork }: { disabled: boolean; fork(): void }) {
  return <button type="button" className="icon-plain" disabled={disabled} aria-label={uiText(en.fork_from_message)}
    title={uiText(en.fork_from_message)} onClick={fork}><BranchIcon/></button>;
}

/** A local navigation list; opening a related chat sends no request to its model. */
function BranchTree({ threads, active, open }: { threads: readonly Thread[]; active: string; open: (match: ChatMatch) => void }) {
  const menu = useRef<HTMLDetailsElement>(null);
  const rows = useMemo(() => forkFamily(threads, active), [threads, active]);
  useEffect(() => { if (menu.current) menu.current.open = false; }, [active]);
  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      if (menu.current?.open && event.target instanceof Node && !menu.current.contains(event.target)) menu.current.open = false;
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, []);
  if (!rows.length) return null;
  function choose(match: ChatMatch) {
    if (menu.current) menu.current.open = false;
    if (match.id !== active || match.messageId) open(match);
    else menu.current?.querySelector('summary')?.focus();
  }
  const current = rows.find(row => row.id === active);
  const source = current?.source;
  return <details ref={menu} className="share-menu chat-branches" onKeyDown={event => {
    if (event.key !== 'Escape' || !menu.current?.open) return;
    event.preventDefault(); event.stopPropagation(); menu.current.open = false; menu.current.querySelector('summary')?.focus();
  }}>
    <summary className="icon-plain" aria-label={uiText(en.chat_branches)} title={uiText(en.chat_branches)}><BranchIcon size={18}/></summary>
    <div className="flyout chat-branch-panel">
      <p className="chat-branch-heading">{uiText(en.chat_branches)}</p>
      <ul className="chat-branch-list" aria-label={uiText(en.chat_branches)}>
        {rows.map(row => <li key={row.id} style={{ '--branch-depth': Math.min(row.depth, 5) } as CSSProperties}>
          <button type="button" aria-current={row.id === active ? 'page' : undefined} onClick={() => choose({ id: row.id, title: row.title })}>
            {row.id === active && <Icon name="check" size={16}/>}
            <span className="chat-branch-text">
              <span className="chat-branch-name" title={row.title}>{row.title}</span>
              <span className="visually-hidden">{uiText(en.branch_level, row.depth + 1)}</span>
              <small>{row.orphaned ? uiText(en.branch_source_unavailable) : row.source?.messageNumber
                ? uiText(en.branch_source_message, row.source.messageNumber) : row.source ? uiText(en.branch_source_chat, row.source.title) : uiText(en.branch_original)}</small>
              {row.id === active && <small>{uiText(en.branch_current)}</small>}
            </span>
          </button>
        </li>)}
      </ul>
      {source && <button type="button" className="chat-branch-source" onClick={() => choose({ id: source.chatId, title: source.title,
        ...(source.messageNumber ? { messageId: source.messageId } : {}) })}>{uiText(source.messageNumber ? en.branch_open_source_message : en.branch_open_source_chat)}
        <Icon name="right" size={16}/></button>}
    </div>
  </details>;
}

export default function ChatBranches(props: { disabled: boolean; fork(): void } | { threads: readonly Thread[]; active: string; open: (match: ChatMatch) => void }) {
  return 'fork' in props ? <ForkMessageButton {...props}/> : <BranchTree {...props}/>;
}
