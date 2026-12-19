import * as en from './locales/en';
import { message as uiText } from './locale';
import { useEffect, useId, useRef } from 'react';
import './review-compact.css';

/** A pending decision stays separate from the transcript and preserves both stages of a risky approval. */
export function ApprovalActions({ feedback, setFeedback, confirming, setConfirming, requiresConfirmation, decide, approvalLabel, noSelection }: {
  feedback?: string; setFeedback: (value?: string) => void; confirming: boolean;
  setConfirming: (value: boolean) => void; requiresConfirmation: boolean;
  decide: (approved: boolean, confirmRisk?: boolean) => void;
  approvalLabel?: string; noSelection?: boolean;
}) {
  const id = useId();
  const approve = useRef<HTMLButtonElement>(null);
  const feedbackButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<'approve' | 'feedback'>();
  const checkingRisk = confirming && requiresConfirmation;
  useEffect(() => {
    if (returnFocus.current === 'approve' && !checkingRisk) {
      returnFocus.current = undefined;
      approve.current?.focus();
    } else if (returnFocus.current === 'feedback' && feedback === undefined) {
      returnFocus.current = undefined;
      feedbackButton.current?.focus();
    }
  }, [checkingRisk, feedback]);

  function closeRisk() { returnFocus.current = 'approve'; setConfirming(false); }
  function closeFeedback() { returnFocus.current = 'feedback'; setFeedback(); }
  return <>
    {feedback !== undefined && <label className="feedback" id={id + '-feedback'}>{uiText(en.feedback)}
      <textarea autoFocus={!checkingRisk} rows={2} maxLength={2000} value={feedback} disabled={checkingRisk}
        placeholder={uiText(en.what_should_change_before_orbit_tries_again)} onChange={event => setFeedback(event.target.value)}/>
    </label>}
    <div className="approval-actions" role="group" aria-label={uiText(en.review_decision)}>
      <button type="button" className="secondary" disabled={checkingRisk} onClick={() => decide(false)}>
        {feedback?.trim() ? uiText(en.reject_with_feedback) : uiText(en.reject)}
      </button>
      <button type="button" className="review-link" ref={feedbackButton} aria-expanded={feedback !== undefined}
        aria-controls={feedback !== undefined ? id + '-feedback' : undefined} disabled={checkingRisk}
        onClick={() => feedback === undefined ? setFeedback('') : closeFeedback()}>{feedback === undefined ? uiText(en.add_feedback) : uiText(en.remove_feedback)}</button>
      <button type="button" className="primary" ref={approve} disabled={checkingRisk || noSelection}
        onClick={() => requiresConfirmation ? setConfirming(true) : decide(true)}>{approvalLabel ?? uiText(en.approve)}</button>
    </div>
    {checkingRisk && <div className="risk-confirm" role="alertdialog" aria-label={uiText(en.confirm_risky_command)}
      aria-describedby={id + '-risk'} onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeRisk(); }
      }}>
      <p id={id + '-risk'}>{uiText(en.this_command_is_risky_run_it_anyway)}</p>
      <div className="approval-actions">
        <button type="button" className="secondary" autoFocus onClick={closeRisk}>{uiText(en.cancel)}</button>
        <button type="button" className="danger" onClick={() => decide(true, true)}>{uiText(en.run_risky_command)}</button>
      </div>
    </div>}
  </>;
}
