import { useState } from 'react';
import type { Persona } from '../shared';
import { greeting, horizonPosition } from './horizon';
import { Icon, iconName, type IconName } from './visuals';

const sublines = [
  "What are we working on?", "Where should we start?",
  "What's on your mind?", "Ask me anything, or drop in a file.",
];

const defaults: { icon: IconName; title: string; hint: string; prompt: string; attachment?: boolean }[] = [
  { icon: 'bulb', title: 'Explain something', hint: 'A concept, a word, or how something works', prompt: 'Explain ' },
  { icon: 'edit', title: 'Help me write', hint: 'An email, a message, or a cover letter', prompt: 'Help me write ' },
  { icon: 'file', title: 'Look at a file', hint: 'Summarize, check or pull out the key points', prompt: '', attachment: true },
  { icon: 'task', title: 'Make a plan', hint: 'A trip, a study week, or a project', prompt: 'Make a plan for ' },
];

export function EmptyChat({ persona, name, projectName, setPrompt, attach }: {
  persona?: Persona; name?: string; projectName?: string; setPrompt: (text: string) => void; attach?: () => void;
}) {
  const [date] = useState(() => new Date());
  const [subline] = useState(() => sublines[Math.floor(Math.random() * sublines.length)]);
  const dot = horizonPosition(date);
  const starters = persona?.starters.length ? persona.starters.map(starter => ({
    ...starter, icon: iconName(starter.icon), attachment: false,
  })) : defaults;
  return <div className="welcome empty-chat">
    <svg className="horizon" viewBox="0 0 320 70" aria-hidden="true">
      <path d="M4 65 A156 61 0 0 1 316 65" fill="none" stroke="var(--line)" strokeWidth="1.5"/>
      <circle className="horizon-dot" cx={dot.x} cy={dot.y} r="4"
        fill={dot.moon ? 'var(--bg)' : 'var(--accent)'} stroke={dot.moon ? 'var(--muted)' : 'none'} strokeWidth="1.5"/>
    </svg>
    <h1>{projectName ?? greeting(date, name)}</h1>
    <p>{projectName ? "Chats here use this project's instructions and files." : subline}</p>
    {!projectName && <div className="starters">
      {starters.map(card => <button className="starter" key={card.title}
        onClick={() => card.attachment && attach ? attach() : setPrompt(card.prompt)}>
        <Icon name={card.icon} size={16}/><strong>{card.title}</strong><span>{card.hint}</span>
      </button>)}
    </div>}
  </div>;
}
