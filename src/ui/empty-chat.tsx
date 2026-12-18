import { useEffect, useState } from 'react';
import type { Persona } from '../shared';
import { greeting, moonPosition } from './horizon';
import { Icon, iconName, type IconName } from './visuals';

const defaults: { icon: IconName; title: string; hint: string; prompt: string; attachment?: boolean }[] = [
  { icon: 'bulb', title: 'Explain it simply', hint: 'A term, an error or a paragraph', prompt: 'Explain this simply: ' },
  { icon: 'edit', title: 'Draft a reply', hint: 'Paste the message and say the tone', prompt: 'Draft a reply to this message: ' },
  { icon: 'file', title: 'Read a file', hint: 'A PDF, a screenshot or your notes', prompt: '', attachment: true },
  { icon: 'task', title: 'Plan the week', hint: 'A trip, an exam or a project', prompt: 'Plan my week around ' },
];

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

export function EmptyChat({ persona, name, projectName, setPrompt, attach }: {
  persona?: Persona; name?: string; projectName?: string; setPrompt: (text: string) => void; attach?: () => void;
}) {
  const [date, setDate] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setTimeout(() => setDate(new Date()), 60_000 - Date.now() % 60_000);
    return () => window.clearTimeout(timer);
  }, [date]);
  const dot = moonPosition(date);
  const starters = persona?.starters.length ? persona.starters.map(starter => ({
    ...starter, icon: iconName(starter.icon), attachment: false,
  })) : defaults;
  return <div className="welcome empty-chat">
    <svg className="horizon" viewBox="0 0 200 132" aria-hidden="true">
      <defs>
        <radialGradient id="moon" cx="30%" cy="25%" r="78%">
          <stop stopColor="#fff3cf"/><stop offset=".4" stopColor="#ffc05a"/><stop offset="1" stopColor="#c07722"/>
        </radialGradient>
      </defs>
      <circle className="horizon-dot" transform="rotate(-13 100 66)" cx={dot.x} cy={dot.y} r="7" fill="url(#moon)"/>
    </svg>
    <h1>{greeting(date, name)}</h1>
    <p>{projectName ? <><strong>{projectName}</strong><br/>Chats here use this project's instructions and files.</>
      : 'What are we working on?'}</p>
    {!projectName && <div className="starters">
      {starters.map(card => <button className="starter" key={card.title}
        onClick={() => card.attachment && attach ? attach() : setPrompt(card.prompt)}>
        <Icon name={card.icon} size={16}/><strong>{card.title}</strong><span>{card.hint}</span>
      </button>)}
    </div>}
  </div>;
}
