import * as en from './locales/en';
import { message as uiText } from './locale';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { defaultAccent, type Attachment, type Message, type Thread } from '../shared';
import type { QuickInfo } from '../quick-ask';
import { Icon, OrbitIndicator, RenderMessage, ThoughtLine } from './visuals';
import { ErrorNote } from './error-note';
import { onMac } from './shortcuts';
import { setTheme } from './theme-switch';
import { CopyNote, copyWith, type CopyState } from './copy-status';

const idleInfo: QuickInfo = { theme: 'system' };

export default function QuickPanel() {
  const [info, setInfo] = useState(idleInfo);
  // Only the first successful load can hydrate an untouched composer. A late
  // quickInfo response must not undo a keystroke, a send or a deliberate clear.
  const [value, setDraft] = useState<string>();
  const draft = value ?? '';
  useLayoutEffect(() => {
    if (value !== undefined) void window.orbit.quickDraft(value).catch(() => undefined);
  }, [value]);
  const [question, setQuestion] = useState('');
  const [reply, setReply] = useState<Message>();
  const [thread, setThread] = useState<Thread>();
  const [waiting, setWaiting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState<CopyState>('');
  const [snip, setSnip] = useState<Attachment>();
  const [snipProblem, setSnipProblem] = useState('');
  const root = useRef<HTMLElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const job = useRef(0);

  function clear(keepDraft = false) {
    job.current++;
    if (!keepDraft) setDraft('');
    setQuestion(''); setReply(undefined); setThread(undefined); setBusy(false); setWaiting(false); setError(''); setCopied('');
    setSnip(undefined); setSnipProblem('');
    input.current?.focus();
  }
  useEffect(() => {
    async function focus() {
      const result = await window.orbit.quickInfo();
      if (result.ok) {
        setInfo(result.value);
        setDraft(current => current ?? result.value.draft ?? '');
      }
      input.current?.focus();
    }
    void focus();
    const unsubShown = window.orbit.onQuickShown(() => void focus());
    const unsubReset = window.orbit.onQuickReset(() => clear(true));
    const unsubSnip = window.orbit.onQuickSnip((file, problem) => {
      job.current++;
      setQuestion(''); setReply(undefined); setThread(undefined); setError(''); setBusy(false);
      setSnip(file); setSnipProblem(file ? '' : problem ?? uiText(en.l10n_could_not_snip_this_window));
      input.current?.focus();
    });
    const unsub = window.orbit.onStream(event => {
      if (event.waiting !== undefined || event.done) setWaiting(event.waiting === true);
      if (event.done || (!event.delta && !event.thinking)) return;
      setReply(previous => ({
        role: 'assistant', id: event.messageId, text: (previous?.text ?? '') + (event.delta ?? ''),
        thinking: (previous?.thinking ?? '') + (event.thinking ?? ''), status: 'streaming',
      }));
    });
    return () => { unsubShown(); unsubReset(); unsubSnip(); unsub(); };
  }, []);
  const showingReply = Boolean(question || error);
  useLayoutEffect(() => {
    setTheme(info.theme);
    document.documentElement.dataset.accent = info.accent ?? defaultAccent;
    document.documentElement.dataset.readingFont = info.readingFont ?? 'sans';
    document.documentElement.dataset.motion = info.reduceMotion ? 'reduced' : '';
    const element = root.current;
    if (!element) return;
    const questionBar = element.querySelector('form')!;
    const body = element.querySelector('.quick-body');
    const snipRow = element.querySelector('.quick-snip');
    // Measure natural content inside the viewport, so the window can grow and
    // a zoomed reply stays scrollable even when the display clamps its bounds.
    const observe = new ResizeObserver(() => {
      const bodyHeight = body ? body.getBoundingClientRect().height + 1 : 0;
      const snipHeight = snipRow ? snipRow.getBoundingClientRect().height : 0;
      void window.orbit.quickResize(Math.ceil(questionBar.getBoundingClientRect().height + snipHeight + bodyHeight + 2));
    });
    observe.observe(questionBar);
    if (body) observe.observe(body);
    if (snipRow) observe.observe(snipRow);
    return () => observe.disconnect();
  }, [info, showingReply, snip, snipProblem]);
  useEffect(() => {
    document.documentElement.classList.add('quick-document');
    return () => document.documentElement.classList.remove('quick-document');
  }, []);

  async function send(value = draft) {
    const text = value.trim();
    if (!text || !info.model || busy) return;
    const id = ++job.current;
    const image = snip;
    setCopied('');
    setDraft(''); setQuestion(text); setReply(undefined); setThread(undefined); setError(''); setBusy(true);
    setSnip(undefined); setSnipProblem('');
    // A failed request puts the question back only into an empty composer, never over a newer draft.
    const restore = () => setDraft(current => current?.trim() ? current : text);
    try {
      const result = await window.orbit.quickSend(text, image?.id);
      if (job.current !== id) return;
      if (result.ok) {
        setThread(result.value);
        setReply(result.value.messages.at(-1));
      } else { setError(result.error); restore(); }
    } catch {
      if (job.current === id) { setError(uiText(en.quick_reply_did_not_finish)); restore(); }
    } finally { if (job.current === id) setBusy(false); }
  }

  return <main className="quick-panel" ref={root} aria-label={uiText(en.quick_ask)} onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); void window.orbit.quickHide(); }
    if ((onMac() ? event.metaKey : event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'n') {
      event.preventDefault();
      if (busy) void window.orbit.quickStop();
      clear();
    }
  }}>
    {(snip || snipProblem) && <div className="quick-snip">
      {snip ? <>
        <img src={'orbit-file://attachments/' + snip.id + '.thumb.jpg'} alt={snip.name}/>
        <span>{uiText(en.ask_a_question_about_it, snip.name)}</span>
        <button type="button" className="secondary" aria-label={uiText(en.flow_copy_27, snip.name)}
          onClick={() => { setSnip(undefined); void window.orbit.quickDropSnip(); input.current?.focus(); }}>{uiText(en.remove)}</button>
      </> : <p className="error" role="alert">{snipProblem}</p>}
    </div>}
    <form className="quick-compose" onSubmit={event => { event.preventDefault(); void send(); }}>
      <span className="quick-model" title={info.model}>{info.model ?? uiText(en.no_model_selected)}</span>
      <textarea ref={input} rows={1} maxLength={64_000} aria-label={snip ? uiText(en.ask_about_the_snip) : uiText(en.ask_orbit)}
        placeholder={snip ? uiText(en.ask_about_this_snip) : uiText(en.ask_orbit)} value={draft}
        onChange={event => setDraft(event.target.value)} onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void send();
          }
        }}/>
      {busy ? <button type="button" className="send-button" title={uiText(en.stop)} aria-label={uiText(en.stop)} onClick={() => void window.orbit.quickStop()}>
        <Icon name="stop" size={16}/></button> : <button className="send-button" title={uiText(en.send_message)} aria-label={uiText(en.send_message)}
          disabled={!draft.trim() || !info.model}><Icon name="send" size={17}/></button>}
    </form>
    {showingReply && <div className="quick-content scroll"><div className="quick-body">
      {question && <div className="user-bubble">{question}</div>}
      {busy && <OrbitIndicator writing={Boolean(reply?.text)}/>}
      {busy && waiting && <p className="muted" role="status">{uiText(en.still_waiting_for_the_model)}</p>}
      <ThoughtLine text={reply?.thinking} milliseconds={reply?.thinkingMs}/>
      {reply?.role === 'assistant' && reply.text && <div className="markdown" aria-live="polite" aria-busy={busy}><RenderMessage text={reply.text} streaming={busy}/></div>}
      {reply?.status === 'cancelled' && <p className="stopped-reply" role="status">{uiText(en.stopped)}</p>}
      {(error || reply?.error) && <ErrorNote error={error || reply?.error || ''} name={info.model} className="reply-error"/>}
      {thread && !busy && <div className="quick-actions">
        {reply?.status === 'error' && <button type="button" className="secondary" disabled={Boolean(draft.trim())}
          onClick={() => void send(question)}>{uiText(en.try_again)}</button>}
        {reply?.text && <button type="button" className="secondary"
          onClick={() => void copyWith(window.orbit.copy, reply.text).then(setCopied)}>{copied === 'done' ? uiText(en.copied) : uiText(en.copy)}</button>}
        <button type="button" className="secondary" onClick={() => void window.orbit.quickOpen(thread.id)}>{uiText(en.open_in_orbit)}</button>
      </div>}
      <CopyNote state={copied}/>
    </div></div>}
  </main>;
}
