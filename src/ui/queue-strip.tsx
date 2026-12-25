import { useId, useRef, useState } from 'react';
import type { Queue } from '../shared';
import { message as uiText } from './locale';
import * as en from './locales/en';
import { Icon } from './visuals';

const shown = 3;

/** What waits to be sent, above the message box: the next one first. */
export default function QueueStrip({ queue, sendNow, edit, remove }: {
  queue: Queue;
  /** Left out while a step waits for approval, since nothing can go out before that is decided. */
  sendNow?: (text: string) => void;
  edit: (text: string) => void;
  remove: (text: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const id = useId(), list = useRef<HTMLUListElement>(null);
  const items = queue.queued ?? [];
  const rows = open ? items : items.slice(0, shown);
  const taken = (text: string, index: number) => {
    remove(text);
    // The next row takes the place of this one, and the message box when none is left.
    requestAnimationFrame(() => {
      const left = list.current?.querySelectorAll<HTMLElement>('.queue-remove');
      (left?.[Math.min(index, left.length - 1)] ?? document.getElementById('message-box'))?.focus();
    });
  };
  return <>
    <span className="visually-hidden" role="status">{items.length ? uiText(en.queue_waiting, items.length) : ''}</span>
    {items.length > 0 && <section className="queue-strip scroll" aria-label={uiText(en.queue_title)}>
      <ul ref={list}>{rows.map((text, index) => <li key={index + text}>
        <span className="queue-text" id={id + index} title={text}>{text}</span>
        {text === queue.queueHeld && <span className="queue-held">{uiText(en.queue_not_sent)}</span>}
        <button type="button" className="icon-plain" aria-label={uiText(en.edit)} title={uiText(en.edit)} aria-describedby={id + index} onClick={() => edit(text)}><Icon name="edit" size={14}/></button>
        <button type="button" className="icon-plain queue-remove" aria-label={uiText(en.remove)} title={uiText(en.remove)} aria-describedby={id + index} onClick={() => taken(text, index)}><Icon name="close" size={14}/></button>
        {sendNow && <button type="button" className="queue-send" aria-describedby={id + index} onClick={() => sendNow(text)}>{uiText(en.queue_send_now)}</button>}
      </li>)}</ul>
      {items.length > shown && <button type="button" className="queue-more" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? uiText(en.queue_less) : uiText(en.approval_more, items.length - shown)}</button>}
    </section>}
  </>;
}
