import { useEffect, useState } from 'react';
import type { Persona } from '../shared';
import { greeting } from './horizon';
import { Icon, iconName } from './visuals';

export type RecentChat = { id: string; title: string; updated: number };

/** "Just now", "12 min ago", "3 h ago", "Yesterday", then the date. */
export function when(updated: number, now: number): string {
  const minutes = Math.max(0, Math.round((now - updated) / 60_000));
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return minutes + ' min ago';
  if (minutes < 24 * 60) return Math.round(minutes / 60) + ' h ago';
  if (minutes < 48 * 60) return 'Yesterday';
  return new Date(updated).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function EmptyTask({ hasWorkspace, openFolder }: { hasWorkspace: boolean; openFolder: () => void }) {
  return <div className="welcome task-welcome">
    {hasWorkspace ? <>
      <h1>What should Orbit do in this folder?</h1>
      <p>Describe the task below. Type @ to include a file or folder.</p>
    </> : <>
      <h1>Open a folder to start a task</h1>
      <p>Give Orbit a project folder so it can help you plan the work.</p>
      <button className="primary" onClick={openFolder}><Icon name="folder" size={16}/> Open folder</button>
    </>}
  </div>;
}

export function EmptyChat({ persona, name, projectName, setPrompt, attach, recent = [], openChat, phonePaired, openPhone }: {
  persona?: Persona; name?: string; projectName?: string; setPrompt: (text: string) => void; attach?: () => void;
  recent?: RecentChat[]; openChat?: (id: string) => void; phonePaired?: boolean; openPhone?: () => void;
}) {
  const [date, setDate] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setTimeout(() => setDate(new Date()), 60_000 - Date.now() % 60_000);
    return () => window.clearTimeout(timer);
  }, [date]);
  const starters = persona?.starters ?? [];
  return <div className="welcome empty-chat">
    <h1>{greeting(date, name)}</h1>
    {projectName && <p><strong>{projectName}</strong><br/>Chats here use this project's instructions and files.</p>}
    {!projectName && <>
      {attach && <button type="button" className="drop-zone" onClick={attach}>
        <Icon name="image" size={18}/>
        <span><strong>Drop screenshots or files anywhere</strong>
          <span>Send two hundred at once. Orbit reads them in batches and says which photo each answer came from.</span></span>
      </button>}
      {starters.length > 0 && <section className="empty-list" aria-label={persona?.name + ' prompts'}>
        <h2>{persona?.name}</h2>
        {starters.map(card => <button type="button" className="empty-row" key={card.title} onClick={() => setPrompt(card.prompt)}>
          <Icon name={iconName(card.icon)} size={16}/><span>{card.title}</span><small>{card.hint}</small>
        </button>)}
      </section>}
      {recent.length > 0 && openChat && <section className="empty-list" aria-label="Recent chats">
        <h2>Pick up where you left off</h2>
        {recent.slice(0, 3).map(chat => <button type="button" className="empty-row" key={chat.id} onClick={() => openChat(chat.id)}>
          <Icon name="chat" size={16}/><span>{chat.title || 'Untitled chat'}</span><small>{when(chat.updated, date.getTime())}</small>
        </button>)}
      </section>}
      {openPhone && <button type="button" className="empty-row phone-link" onClick={openPhone}>
        <Icon name="phone" size={16}/>
        <span>{phonePaired ? 'Your phone is paired' : 'Pair your phone'}</span>
        <small>{phonePaired ? 'Chats you start here continue there' : 'Scan a code with Orbit for Android'}</small>
      </button>}
    </>}
  </div>;
}
