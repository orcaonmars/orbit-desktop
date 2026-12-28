import { useEffect, useRef, useState } from 'react';
import { goalLength, goalState, type TaskGoal } from '../goal';
import type { Thread } from '../shared';
import * as en from './locales/en';
import { message as uiText } from './locale';
import { Icon } from './visuals';
import { elapsedText } from './working-line';

const states = { working: en.fleet_lead_task_running, waiting: en.goal_waiting, paused: en.paused } as const;

/** What a longer piece of work is for, above the message box: how far along it is in time, and how to hold, reword or drop it. */
export default function GoalRow({ thread, goal, run, stop, resume, change }: {
  thread: Thread; goal: TaskGoal;
  /** The reply on its way, or nothing while the task rests. */
  run?: object;
  stop: () => void; resume: () => void;
  /** Saves new words, or drops the goal. Resolves to false when that failed. */
  change: (text: string | null) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState<string>();
  const [, tick] = useState(0);
  const began = useRef<{ run: object; at: number }>(), edit = useRef<HTMLButtonElement>(null);
  if (!run) began.current = undefined; else if (began.current?.run !== run) began.current = { run, at: Date.now() };
  useEffect(() => {
    if (!run) return;
    const timer = setInterval(() => tick(count => count + 1), 1000);
    return () => clearInterval(timer);
  }, [run]);
  const state = goalState(thread, Boolean(run));
  const close = () => { setEditing(undefined); requestAnimationFrame(() => edit.current?.focus()); };
  const save = async (text: string) => { if (text.trim() === goal.text || text.trim() && await change(text.trim())) close(); };
  if (editing !== undefined) return <form className="goal-row" onSubmit={event => { event.preventDefault(); void save(editing); }}
    onKeyDown={event => { if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); close(); } }}>
    <input autoFocus aria-label={uiText(en.goal)} maxLength={goalLength} value={editing} onChange={event => setEditing(event.target.value)}/>
    <button className="secondary" disabled={!editing.trim()}>{uiText(en.save)}</button>
    <button type="button" className="secondary" onClick={close}>{uiText(en.cancel)}</button>
  </form>;
  return <section className="goal-row" aria-label={uiText(en.goal)}>
    <span className="goal-text" title={goal.text}>{goal.text}</span>
    <span className="goal-state"><span role="status">{uiText(states[state])}</span>
      <span className="goal-time"> · {elapsedText(goal.ms + (began.current ? Date.now() - began.current.at : 0))}</span></span>
    {state === 'working' ? <button type="button" className="secondary" onClick={stop}>{uiText(en.pause)}</button>
      : !thread.steps?.some(step => step.status === 'pending') && <button type="button" className="secondary" onClick={resume}>{uiText(en.fleet_lead_continue)}</button>}
    <button type="button" className="icon-plain" ref={edit} aria-label={uiText(en.goal_edit)} title={uiText(en.goal_edit)} onClick={() => setEditing(goal.text)}><Icon name="edit" size={16}/></button>
    <button type="button" className="icon-plain" aria-label={uiText(en.goal_clear)} title={uiText(en.goal_clear)} onClick={() => void change(null)}><Icon name="close" size={16}/></button>
  </section>;
}
