import * as en from './locales/en';
import { message as uiText, subscribeLocale, localeVersion, translatedIssue } from './locale';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { estimatePicture, maxPicturePrompt, offeredPictures, pictureDollars, pictureShapes, type PictureJob, type PictureRequest, type PictureShape } from '../pictures';
import { friendlyError } from '../friendly-error';
import { siblingsOf } from '../tree';
import type { Attachment, ChatTree, Connection, Message } from '../shared';
import { ReplyCost } from './chat-usage';
import { BranchArrows } from './message-actions';
import { imageUrl } from './uploads';
import { Icon, Mark } from './visuals';
import './pictures.css';

/** `again` is the picture that Try again was chosen on. */
export interface PictureDraft { prompt?: string; again?: Message }

const detailNames = { low: en.picture_low, medium: en.picture_medium, high: en.picture_high } as const;
const shapeNames = { square: en.picture_square, wide: en.picture_wide, tall: en.picture_tall } as const;

/** Shows the price of one picture before anything is sent. */
interface DialogProps {
  draft: PictureDraft; connections: readonly Connection[]; active?: string; make: (request: PictureRequest) => void; close: () => void;
}
export function PictureDialog({ draft, connections, active, make, close }: DialogProps) {
  useSyncExternalStore(subscribeLocale, localeVersion, localeVersion);
  const dialog = useRef<HTMLDialogElement>(null);
  const sent = useRef(false);
  const services = connections.filter(item => offeredPictures(item).length);
  const [connectionId, setConnectionId] = useState(() => (services.find(item => offeredPictures(item).some(model => model.id === draft.again?.model))
    ?? services.find(item => item.id === active) ?? services[0])?.id);
  const [prompt, setPrompt] = useState((draft.prompt ?? '').slice(0, maxPicturePrompt));
  const [choice, setChoice] = useState<Partial<PictureJob>>(draft.again?.picture ?? {});
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    node.querySelector<HTMLElement>('textarea,button')?.focus();
    return () => node.close();
  }, []);
  const connection = services.find(item => item.id === connectionId);
  const models = connection ? offeredPictures(connection) : [];
  const model = models.find(item => item.id === choice.model) ?? models[0];
  const details = model ? Object.keys(model.details) : [];
  const job: PictureJob | undefined = model && { model: model.id, shape: choice.shape ?? 'square',
    detail: details.find(item => item === choice.detail) ?? details[0] };
  const nanoUsd = job && prompt.trim() ? estimatePicture(prompt.trim(), job) : undefined;
  return <dialog ref={dialog} className="modal picture-dialog" aria-modal="true" aria-labelledby="picture-title"
    onCancel={event => { event.preventDefault(); close(); }} onKeyDown={event => event.stopPropagation()}>
    <form onSubmit={event => {
      event.preventDefault();
      if (sent.current || !job || !connection || nanoUsd === undefined) return;
      sent.current = true;
      make({ ...job, prompt: prompt.trim(), connectionId: connection.id, nanoUsd, replaces: draft.again?.id });
    }}>
      <h2 id="picture-title">{uiText(en.picture_title)}</h2>
      {connection && job ? <>
        <label>{uiText(en.picture_prompt)}<textarea rows={4} maxLength={maxPicturePrompt} value={prompt}
          onChange={event => setPrompt(event.target.value)}/></label>
        <div className="picture-choices">
          {services.length > 1 && <label>{uiText(en.provider)}<select value={connection.id} onChange={event => setConnectionId(event.target.value)}>
            {services.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
          <label>{uiText(en.picture_model)}<select value={job.model} onChange={event => setChoice({ ...choice, model: event.target.value })}>
            {models.map(item => <option key={item.id}>{item.id}</option>)}</select></label>
          <label>{uiText(en.picture_shape)}<select value={job.shape} onChange={event => setChoice({ ...choice, shape: event.target.value as PictureShape })}>
            {pictureShapes.map(item => <option key={item} value={item}>{uiText(shapeNames[item])}</option>)}</select></label>
          {details.length > 1 && <label>{uiText(en.picture_detail)}<select value={job.detail} onChange={event => setChoice({ ...choice, detail: event.target.value })}>
            {details.map(item => <option key={item} value={item}>{item in detailNames ? uiText(detailNames[item as keyof typeof detailNames]) : item}</option>)}</select></label>}
        </div>
        <p role="status">{nanoUsd === undefined ? uiText(en.picture_describe) : uiText(en.picture_cost, pictureDollars(nanoUsd), connection.name)}</p>
      </> : <p>{uiText(en.picture_no_service)}</p>}
      <div className="form-actions">
        <button type="button" className="secondary" onClick={close}>{uiText(en.cancel)}</button>
        {connection && <button className="primary" disabled={nanoUsd === undefined}>{uiText(en.picture_make)}</button>}
      </div>
    </form>
  </dialog>;
}

/** A picture in the chat, or why there is none. */
interface ReplyProps {
  message: Message; tree?: ChatTree; busy: boolean; open: (file: Attachment) => void; again: (message: Message) => void;
  move: (message: Message, offset: -1 | 1) => void;
  fork?: ReactNode;
}
export function PictureReply({ message, tree, busy, open, again, move, fork }: ReplyProps) {
  useSyncExternalStore(subscribeLocale, localeVersion, localeVersion);
  const [missing, setMissing] = useState(false);
  const file = message.attachments?.[0];
  const issue = message.status === 'cancelled' ? uiText(en.picture_stopped)
    : message.error ? translatedIssue(friendlyError(message.error, message.provider).message, message.provider) : undefined;
  return <div className="assistant-row" role="article" aria-label={[message.model, message.provider].filter(Boolean).join(', ')} data-message-id={message.id} tabIndex={-1}>
    <span className="assistant-marker"><Mark/><small className="model-name">{message.model}</small></span>
    <div className="answer">
    {file && !missing && <button type="button" className="made-picture" onClick={() => open(file)}>
      <img src={imageUrl(file)} alt={uiText(en.picture_made)} width={file.width} height={file.height} onError={() => setMissing(true)}/></button>}
    {file && !missing && <p className="muted">{uiText(en.picture_illustration)}</p>}
    {missing && <p className="muted">{uiText(en.this_photo_is_no_longer_available_on_this_pc)}</p>}
    {message.status === 'streaming' && <p role="status">{uiText(en.picture_making)}</p>}
    {issue && <p className={message.status === 'error' ? 'error' : 'muted'}>{issue}</p>}
    <ReplyCost message={message}/>
    <div className="message-actions">
      {tree && <BranchArrows siblings={siblingsOf(tree, message.id)} id={message.id} onMove={offset => move(message, offset)} disabled={busy}/>}
      {fork}
      <button type="button" className="icon-plain" aria-label={uiText(en.try_again)} title={uiText(en.try_again)} disabled={busy} onClick={() => again(message)}><Icon name="retry" size={17}/></button>
    </div>
    </div>
  </div>;
}

/** One entry, so the first window loads neither part. */
export default function Pictures(props: DialogProps | ReplyProps) {
  return 'draft' in props ? <PictureDialog {...props}/> : <PictureReply {...props}/>;
}
