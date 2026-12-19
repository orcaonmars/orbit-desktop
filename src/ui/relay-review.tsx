import * as en from './locales/en';
import { message as uiText } from './locale';
import { useEffect, useRef, useState } from 'react';
import type { RelayReview } from '../relay';
import './relay-review.css';

export default function RelayDialog({ review, answer }: {
  review: RelayReview; answer: (token: string, approve: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [sent, setSent] = useState(false);
  const { token, share } = review;
  const { from, to, reason, carry, continuing, carried, full, summarized } = share;
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    node.querySelector('button')?.focus();
    return () => node.close();
  }, []);
  function decide(approve: boolean) {
    if (sent) return;
    setSent(true);
    answer(token, approve);
  }
  return <dialog ref={dialog} className="modal relay-dialog" aria-modal="true" aria-labelledby="relay-title" aria-describedby="relay-destination relay-cost relay-model"
    onCancel={() => decide(false)} onKeyDown={event => event.stopPropagation()}>
    <div className="relay-details" tabIndex={0} role="region" aria-label={uiText(en.transfer_details)}>
      <p className="muted">{reason}</p>
      <h2 id="relay-title">{share.photoCount ? uiText(en.share_numbered_notes) : continuing ? uiText(en.continue_this_reply) : uiText(en.share_this_text)}?</h2>
      <p id="relay-destination"><bdi>{to.url}</bdi></p>
      <p id="relay-cost">{uiText(en.one_text_request_it_may_cost_money_no_files)}{share.cache && ' Ask this service to cache the shared text for five minutes. Writes can cost extra. Reuse refreshes the timer.'}
        {share.photoCount && <>{uiText(en.only_your_question_and_notes_from)}{share.photoCount}{uiText(en.photos_no_images_file_metadata_or_earlier_chat_check)}</>}
        {continuing && ' The interrupted service may also charge you. Token totals cover only the finished request.'}</p>
      <p id="relay-model">{uiText(en.msg_from)}<bdi>{from.name}</bdi>{uiText(en.to)}<bdi>{to.name}</bdi><br/><strong><bdi>{to.model}</bdi></strong></p>
      <p className="muted">{share.photoCount ? uiText(en.photo_notes) : carry === 'light' ? uiText(en.light) : carry === 'balanced' ? uiText(en.balanced) : uiText(en.full)}{uiText(en.about)}{carried.toLocaleString()}{uiText(en.of)}{full.toLocaleString()}{uiText(en.tokens_9f2720)}{summarized > 0 && ' Includes local excerpts from ' + summarized + ' earlier ' + (summarized === 1 ? 'turn.' : 'turns.')}</p>
      <div className="relay-exact" role="region" aria-label={uiText(en.exact_text_to_share)}>
        <strong>{uiText(en.instructions)}</strong><p dir="auto">{share.system}</p>
        {share.messages.map((entry, index) => <div key={index}>
          <strong>{index === 0 && summarized ? uiText(en.local_summary) : entry.role === 'assistant' ? uiText(en.reply) : uiText(en.message)}</strong>
          <p dir="auto">{entry.text}</p>
        </div>)}
      </div>
    </div>
    <div className="form-actions">
      <button type="button" className="secondary" disabled={sent} onClick={() => decide(false)}>{uiText(en.cancel)}</button>
      <button type="button" className="primary" disabled={sent} onClick={() => decide(true)}>{uiText(en.share_once)}</button>
    </div>
  </dialog>;
}
