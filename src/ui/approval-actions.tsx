import * as en from './locales/en';
import { message as uiText, type English } from './locale';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import './review-compact.css';

const dangers: readonly string[] = [en.danger_shutdown, en.danger_disk, en.danger_outside, en.danger_gitfolder, en.danger_force, en.danger_wipe, en.danger_registry,
  en.danger_firewall, en.danger_service, en.danger_download, en.danger_encoded, en.danger_credentials, en.danger_container, en.danger_cluster,
  en.danger_reset, en.danger_database, en.danger_gitmove, en.danger_unclear, en.danger_hidden];

/** A key meant for something else, such as a second Enter, can't answer a card that has only just appeared. */
export const settleMs = 500;

type Press = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey' | 'repeat' | 'isComposing' | 'defaultPrevented'>;
/** What a key answers. The no is always 3, so it never moves to where a yes was. */
export function approvalKey(event: Press, where: { typing: boolean; draft: boolean; confirming: boolean; escape: boolean; age: number; standing?: boolean }): 'yes' | 'project' | 'no' | undefined {
  if (event.defaultPrevented || event.isComposing || event.repeat || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return undefined;
  if (where.confirming || where.draft || where.typing || where.age < settleMs) return undefined;
  if (event.key === '1') return 'yes';
  if (event.key === '2' && where.standing) return 'project';
  if (event.key === '3' || event.key === 'Escape' && where.escape) return 'no';
  return undefined;
}

/** The numbered answers to a request. A risky one takes a second yes. */
export function ApprovalActions({ feedback, setFeedback, confirming, setConfirming, requiresConfirmation, decide, approvalLabel, rejectLabel, noSelection, risks, command, standing, draft = false, escape = false, scoped = false, busy = false, yesKeys = '1', noteLabel = uiText(en.approval_note) }: {
  feedback?: string; setFeedback: (value?: string) => void; confirming: boolean;
  setConfirming: (value: boolean) => void; requiresConfirmation: boolean;
  decide: (approved: boolean, confirmRisk?: boolean) => void;
  approvalLabel?: string; rejectLabel?: string; noSelection?: boolean;
  /** Why the command needs a second yes, and its exact text. */
  risks?: readonly string[]; command?: string | number;
  /** The answer that also covers the next time, only when its whole scope fits in its label. */
  standing?: { label: ReactNode; allow: () => void };
  /** The message box holds text, so keys belong to it. */
  draft?: boolean;
  /** Nothing else is open that Escape would close first. */
  escape?: boolean;
  /** One of several cards: it takes no focus by itself, and keys count only inside it. */
  scoped?: boolean; busy?: boolean;
  /** Every key that says yes here. The last one is shown when it isn't the number. */
  yesKeys?: string;
  /** What the note asks for. Without one there is no note. */
  noteLabel?: string | null;
}) {
  const id = useId();
  const group = useRef<HTMLDivElement>(null);
  const approve = useRef<HTMLButtonElement>(null);
  const since = useRef(0);
  const returnFocus = useRef(false);
  const danger = risks?.find(risk => dangers.includes(risk));
  const checkingRisk = confirming && requiresConfirmation;
  const yes = () => { if (!noSelection) { if (requiresConfirmation) setConfirming(true); else decide(true); } };
  useEffect(() => {
    since.current = performance.now();
    const active = document.activeElement;
    // Take the focus only from an empty message box, the chat just opened or nothing, never from something in use.
    if (!scoped && !draft && (!active || active === document.body || active.id === 'message-box' || active.matches('.chat-history-title'))) approve.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (!returnFocus.current || checkingRisk) return;
    returnFocus.current = false;
    approve.current?.focus();
  }, [checkingRisk]);
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (document.querySelector('[aria-modal="true"], details[open] > .flyout')) return;
      const target = event.target as HTMLElement | null;
      if (busy || scoped && !group.current?.closest('.approval')?.contains(target)) return;
      // Escape is a no also from the empty message box. A number typed there is a message.
      const typing = Boolean(target?.closest?.('input, textarea, select, [contenteditable]')) && !(event.key === 'Escape' && target?.id === 'message-box');
      const answer = approvalKey(event, { typing, draft, confirming: checkingRisk, escape, age: performance.now() - since.current, standing: Boolean(standing) });
      if (!answer) return;
      event.preventDefault();
      if (answer === 'yes') yes(); else if (answer === 'project') standing!.allow(); else decide(false);
    };
    // First in line, so Escape doesn't also reach what the app does with it.
    window.addEventListener('keydown', press, true);
    return () => window.removeEventListener('keydown', press, true);
  });

  function closeRisk() { returnFocus.current = true; setConfirming(false); }
  /** A click made by a key arrives without a pointer. */
  const settled = (event: { detail: number }) => event.detail > 0 || performance.now() - since.current >= settleMs;
  return <>
    <div className="approval-actions" data-review-decision="" ref={group} role="group" aria-label={uiText(en.review_decision)} onKeyDown={event => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' || (event.target as HTMLElement).tagName !== 'BUTTON') return;
      event.preventDefault();
      const rows = [...group.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
      // The ends hold, so holding a key can't come round to the other answer.
      rows[rows.indexOf(event.target as HTMLButtonElement) + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
    }}>
      <button type="button" className="primary" ref={approve} disabled={checkingRisk || noSelection || busy} aria-keyshortcuts={yesKeys}
        onClick={event => { if (settled(event)) yes(); }}><span>{approvalLabel ?? uiText(en.approval_allow_once)}</span><kbd aria-hidden="true">{yesKeys}</kbd></button>
      {standing && !requiresConfirmation && <button type="button" className="secondary" aria-keyshortcuts="2"
        onClick={event => { if (settled(event)) standing.allow(); }}><span>{standing.label}</span><kbd aria-hidden="true">2</kbd></button>}
      <button type="button" className="secondary" disabled={checkingRisk || busy} aria-keyshortcuts={escape ? '3 Escape' : '3'}
        onClick={event => { if (settled(event)) decide(false); }}><span>{rejectLabel ?? uiText(en.approval_dont_allow)}</span><kbd aria-hidden="true">3</kbd></button>
      {noteLabel !== null && <textarea id={id + '-note'} className="approval-note" aria-label={noteLabel} placeholder={noteLabel}
        rows={1} maxLength={2000} value={feedback ?? ''} disabled={checkingRisk} onChange={event => setFeedback(event.target.value || undefined)}
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || busy || !feedback?.trim()) return;
          event.preventDefault();
          decide(false);
        }}/>}
    </div>
    {draft && <p className="approval-hint" role="status">{uiText(en.approval_clear_message)}</p>}
    {checkingRisk && <div className="risk-confirm" role="alertdialog" aria-label={uiText(en.confirm_risky_command)}
      aria-describedby={id + '-risk'} onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeRisk(); }
      }}>
      <p id={id + '-risk'}>{danger ? uiText(en.danger_question, uiText(danger as English)) : uiText(en.this_command_is_risky_run_it_anyway)}</p>
      {danger && command !== undefined && <pre className="command-console">{command}</pre>}
      <div className="risk-answers">
        <button type="button" className="secondary" autoFocus onClick={closeRisk}>{uiText(en.cancel)}</button>
        <button type="button" className="danger" onClick={() => decide(true, true)}>{uiText(en.run_risky_command)}</button>
      </div>
    </div>}
  </>;
}
