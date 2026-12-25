import { useLayoutEffect, useRef, useState } from 'react';
import { planLength, readPlan, type PlanStep } from '../plan';
import { numberedPlan } from '../shared';
import { ApprovalActions } from './approval-actions';
import { message as uiText } from './locale';
import * as en from './locales/en';
import { Icon, RenderMessage } from './visuals';

/** Changes to a plan and the note under it last while the window is open, so a look at another chat loses nothing. */
const kept = new Map<string, { text?: string; note?: string }>();

function Step({ step, number, comment }: { step: PlanStep; number: number; comment: () => void }) {
  return <li value={number}>
    <div className="markdown"><RenderMessage text={step.text + (step.detail ? '\n\n' + step.detail : '')}/></div>
    {step.after.length > 0 && <p className="plan-step-after">{uiText(en.fleet_lead_after, step.after.join(', '))}</p>}
    <button type="button" className="icon-plain" aria-label={uiText(en.plan_comment, number)} title={uiText(en.plan_comment, number)} onClick={comment}><Icon name="chat" size={16}/></button>
  </li>;
}

/** A finished plan: its steps, and what to do with it. Nothing starts without an answer here. */
export default function PlanCard({ id, goal, plan, apart, escape, busy, shown, run, talk }: {
  /** The reply that ends the plan. */
  id: string; goal: string; plan: string;
  /** The reply above leaves its steps to this card. */
  apart: boolean;
  escape: boolean; busy: boolean; shown?: (id: string) => void;
  run: (access: 'ask' | 'edit', text?: string) => void;
  /** Keep planning, with a message when there is one. */
  talk: (message?: string) => void;
}) {
  const [text, setText] = useState(kept.get(id)?.text);
  const [note, setNote] = useState(kept.get(id)?.note);
  const [editing, setEditing] = useState<string>();
  const card = useRef<HTMLElement>(null), edit = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => shown?.(id), []);
  const keep = (next: { text?: string; note?: string }) => {
    kept.set(id, next);
    setText(next.text); setNote(next.note);
  };
  const current = text ?? plan, view = readPlan(current);
  const close = (next: string | undefined) => {
    setEditing(undefined);
    keep({ note, text: next === undefined || next.trim() === plan.trim() ? undefined : next.trim() });
    requestAnimationFrame(() => edit.current?.focus());
  };
  const comment = (number: number) => {
    const start = uiText(en.plan_comment_start, number) + ' ';
    keep({ text, note: note?.trim() ? note.trimEnd() + '\n' + start : start });
    requestAnimationFrame(() => {
      const box = card.current?.querySelector<HTMLTextAreaElement>('.approval-note');
      box?.focus();
      box?.setSelectionRange(box.value.length, box.value.length);
    });
  };
  const start = (access: 'ask' | 'edit') => { if (editing === undefined) run(access, text); };
  return <section className="approval review-card plan-card" ref={card} tabIndex={-1} aria-labelledby="review-plan-title">
    <p className="approval-asker" role="status">{uiText(text === undefined ? en.plan_ready : en.plan_edited)}</p>
    <h2 id="review-plan-title" title={goal}>{goal}</h2>
    {editing !== undefined ? <form onSubmit={event => { event.preventDefault(); if (numberedPlan(editing)) close(editing); }} onKeyDown={event => {
      if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
      // Closing keeps what was typed when it still is a plan.
      event.preventDefault(); event.stopPropagation();
      if (numberedPlan(editing)) close(editing);
    }}>
      <textarea autoFocus className="plan-editor" aria-label={uiText(en.edit_plan)} aria-describedby={numberedPlan(editing) ? undefined : 'plan-needs-step'} maxLength={planLength} value={editing} onChange={event => setEditing(event.target.value)}/>
      {!numberedPlan(editing) && <p className="approval-hint" id="plan-needs-step" role="alert">{uiText(en.plan_needs_step)}</p>}
      <div className="form-actions"><button type="button" className="secondary" onClick={() => close(undefined)}>{uiText(en.plan_use_original)}</button>
        <button className="primary" disabled={!numberedPlan(editing)}>{uiText(en.flow_copy_19)}</button></div>
    </form> : <>
      {view && (apart || text !== undefined) ? <>
        {text !== undefined && view.intro && <div className="markdown"><RenderMessage text={view.intro}/></div>}
        <ol className="plan-steps">{view.steps.map((step, index) => <Step key={index} step={step} number={index + 1} comment={() => comment(index + 1)}/>)}</ol>
        {text !== undefined && view.outro && <div className="markdown"><RenderMessage text={view.outro}/></div>}
      </> : text !== undefined && <div className="markdown"><RenderMessage text={text}/></div>}
      <button type="button" className="text-link plan-edit" ref={edit} onClick={() => setEditing(current)}><Icon name="edit" size={16}/>{uiText(en.edit_plan)}</button>
      <ApprovalActions feedback={note} setFeedback={next => keep({ text, note: next })} confirming={false} setConfirming={() => {}} requiresConfirmation={false}
        scoped escape={escape} busy={busy} approvalLabel={uiText(en.plan_run)} rejectLabel={uiText(en.plan_keep_planning)} noteLabel={uiText(en.plan_note)}
        standing={{ label: uiText(en.plan_run_asking), allow: () => start('ask') }}
        decide={yes => {
          if (yes) { start('edit'); return; }
          const message = note?.trim();
          talk(message ? (text === undefined ? message : message + '\n\n' + uiText(en.plan_my_version) + '\n\n' + text) : undefined);
        }}/>
      <p className="plan-foot">{uiText(en.plan_foot)}</p>
    </>}
  </section>;
}
