import * as en from './locales/en';
import { message as uiText } from './locale';
import { useLayoutEffect, useRef, useState } from 'react';
import { photoModel } from '../photo-models';
import type { Attachment, Connection, PhotoBatchProgress, PhotoBatchReview, SendOptions } from '../shared';
import { ScreenshotPresets } from './screenshot-review';
import './photo-batch-review.css';

type Composer = { chat?: string; question: string; connection: Connection; files: Attachment[]; note: string;
  setQuestion: (text: string) => void;
  send: (review: NonNullable<SendOptions['photoReview']>) => void };

function Approval({ review, question, cancel, send }: {
  review: PhotoBatchReview; question: string; cancel: () => void; send: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  const count = review.ranges.at(-1)!.last;
  return <dialog ref={dialog} className="modal photo-review-dialog" aria-modal="true" aria-labelledby="photo-review-title"
    onCancel={cancel} onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}>
    <h2 id="photo-review-title">{uiText(en.share_photos, count)}</h2>
    <p><bdi>{review.connection}</bdi> · {review.model}<br/><span className="muted">{review.provider} · {review.host}</span></p>
    <p className="photo-question" tabIndex={0}>{question}</p>
    <p><strong>{uiText(en.photo_requests, review.ranges.length)}</strong> {uiText(en.each_gets_your_question_and_one_group_in_order)}</p>
    <details>
      <summary>{uiText(en.check_the_groups)}</summary>
      <ol>{review.ranges.map(({ first, last }) => <li key={first}>
        {first === last ? uiText(en.photo_range_one, first) : uiText(en.photo_range_many, first, last)}
      </li>)}</ol>
    </details>
    <p><strong>{uiText(en.n_1_text_request)}</strong> {uiText(en.the_same_model_gets_your_question_and_its_numbered)}</p>
    <p className="muted">{uiText(en.no_chat_history_tools_or_web_search_this_exchange)}</p>
    <p>{uiText(en.each_request_may_be_billed_stop_cancels_the_remaining)}</p>
    <div className="form-actions">
      <button type="button" className="secondary" onClick={cancel}>{uiText(en.cancel)}</button>
      <button type="button" className="primary" onClick={send}>{uiText(en.send_all_requests, review.ranges.length + 1)}</button>
    </div>
  </dialog>;
}

function Review({ chat, question, setQuestion, connection, files, send }: Composer) {
  const [preview, setPreview] = useState<PhotoBatchReview>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const token = useRef<string>();
  function forget() {
    if (token.current) void window.orbit.cancelPhotoReview(token.current);
    token.current = undefined;
  }
  const trigger = useRef<HTMLButtonElement>(null);
  const ids = files.map(file => file.id);
  const snapshot = JSON.stringify([chat, question, connection.id, connection.name, connection.kind, connection.model, connection.url, connection.effort,
    connection.contextTokens, files.map(file => [file.id, file.checksum, file.size])]);
  useLayoutEffect(() => {
    request.current++;
    setBusy(false);
    setPreview(undefined);
    setError('');
    return () => { request.current++; forget(); };
  }, [snapshot]);
  async function prepare() {
    const version = ++request.current;
    setBusy(true);
    setError('');
    const result = await window.orbit.reviewPhotos(chat, question.trim(), ids, connection.id);
    if (version !== request.current) {
      if (result.ok) void window.orbit.cancelPhotoReview(result.value.token);
      return;
    }
    setBusy(false);
    if (!result.ok) setError(result.error);
    else if (result.value.model !== connection.model || result.value.connection !== connection.name) {
      void window.orbit.cancelPhotoReview(result.value.token);
      setError(uiText(en.photo_review_changed));
    } else {
      token.current = result.value.token;
      setPreview(result.value);
    }
  }
  return <>
    <ScreenshotPresets draft={question} setDraft={setQuestion}/>
    <div className="upload-review photo-batch-control">
      <span role="status">{error || (question.trim() ? uiText(en.photo_review_nothing_sent, files.length)
        : uiText(en.photo_review_add_question, files.length))}</span>
      <button type="button" className="secondary" aria-haspopup="dialog" ref={trigger}
        disabled={busy || !question.trim()} onClick={() => void prepare()}>{uiText(en.review_batches)}</button>
    </div>
    {preview && <Approval review={preview} question={question.trim()} cancel={() => {
      forget();
      setPreview(undefined);
      requestAnimationFrame(() => trigger.current?.focus());
    }} send={() => {
      if (token.current !== preview.token) return;
      token.current = undefined;
      setPreview(undefined);
      send({ token: preview.token, chat });
    }}/>}
  </>;
}

export default function PhotoBatches(props: Composer | { progress: PhotoBatchProgress }) {
  if (!('progress' in props)) {
    if (!photoModel(props.connection)) return <p className="upload-review" role="status">{props.note}</p>;
    return <Review {...props}/>;
  }
  const { completed, total, last } = props.progress;
  return <div className="photo-read">
    <svg className="photo-progress" width="32" height="32" viewBox="0 0 32 32" role="progressbar"
      aria-label={uiText(en.photos_with_confirmed_notes)} aria-valuemin={0} aria-valuemax={total} aria-valuenow={completed}>
      <circle cx="16" cy="16" r="12"/>
      <circle cx="16" cy="16" r="12" pathLength="100" strokeDasharray={(100 * completed / total) + ' 100'}/>
    </svg>
    <span role="status">{last ? uiText(en.photo_read_range, completed + 1, last, total)
      : uiText(en.photo_combining_notes, total)}</span>
  </div>;
}
