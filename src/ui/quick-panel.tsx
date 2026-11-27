import { useEffect, useRef, useState } from 'react';
import type { Message, Thread } from '../shared';
import type { QuickInfo } from '../quick-ask';
import { Icon, OrbitIndicator, RenderMessage, ThoughtLine } from './visuals';

const idleInfo: QuickInfo = { theme: 'system' };

export default function QuickPanel() {
  const [info, setInfo] = useState(idleInfo);
  const [draft, setDraft] = useState('');
  const [question, setQuestion] = useState('');
  const [reply, setReply] = useState<Message>();
  const [thread, setThread] = useState<Thread>();
  const [waiting, setWaiting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const root = useRef<HTMLElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const job = useRef(0);

  function clear() {
    job.current++;
    setDraft(''); setQuestion(''); setReply(undefined); setThread(undefined); setBusy(false); setWaiting(false); setError('');
    input.current?.focus();
  }
  useEffect(() => {
    async function focus() {
      const result = await window.orbit.quickInfo();
      if (result.ok) setInfo(result.value);
      input.current?.focus();
    }
    void focus();
    const unsubShown = window.orbit.onQuickShown(() => void focus());
    const unsubReset = window.orbit.onQuickReset(clear);
    const unsub = window.orbit.onStream(event => {
      if (event.waiting !== undefined || event.done) setWaiting(event.waiting === true);
      if (event.done || (!event.delta && !event.thinking)) return;
      setReply(previous => ({
        role: 'assistant', id: event.messageId, text: (previous?.text ?? '') + (event.delta ?? ''),
        thinking: (previous?.thinking ?? '') + (event.thinking ?? ''), status: 'streaming',
      }));
    });
    return () => { unsubShown(); unsubReset(); unsub(); };
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = info.theme;
    document.documentElement.dataset.accent = info.accent ?? 'sun';
    document.documentElement.dataset.readingFont = info.readingFont ?? 'sans';
    const element = root.current;
    if (!element) return;
    const observe = new ResizeObserver(() => void window.orbit.quickResize(Math.ceil(element.getBoundingClientRect().height)));
    observe.observe(element);
    return () => observe.disconnect();
  }, [info]);
  useEffect(() => {
    document.documentElement.classList.add('quick-document');
    return () => document.documentElement.classList.remove('quick-document');
  }, []);

  async function send(value = draft) {
    const text = value.trim();
    if (!text || !info.model || busy) return;
    const id = ++job.current;
    setDraft(''); setQuestion(text); setReply(undefined); setThread(undefined); setError(''); setBusy(true);
    try {
      const result = await window.orbit.quickSend(text);
      if (job.current !== id) return;
      if (result.ok) {
        setThread(result.value);
        setReply(result.value.messages.at(-1));
      } else { setError(result.error); setDraft(text); }
    } catch {
      if (job.current === id) { setError('Orbit could not finish the reply. Try again.'); setDraft(text); }
    } finally { if (job.current === id) setBusy(false); }
  }

  return <main className="quick-panel" ref={root} aria-label="Quick ask" onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); void window.orbit.quickHide(); }
    if (event.ctrlKey && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'n') {
      event.preventDefault();
      if (busy) void window.orbit.quickStop();
      clear();
    }
  }}>
    <form className="quick-compose" onSubmit={event => { event.preventDefault(); void send(); }}>
      <span className="quick-model" title={info.model}>{info.model ?? 'No model selected'}</span>
      <textarea ref={input} rows={1} maxLength={64_000} aria-label="Ask Orbit" placeholder="Ask Orbit" value={draft}
        onChange={event => setDraft(event.target.value)} onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void send();
          }
        }}/>
      {busy ? <button type="button" className="send-button" title="Stop" aria-label="Stop" onClick={() => void window.orbit.quickStop()}>
        <Icon name="stop" size={16}/></button> : <button className="send-button" title="Send message" aria-label="Send message"
          disabled={!draft.trim() || !info.model}><Icon name="send" size={17}/></button>}
    </form>
    {(question || error) && <div className="quick-content scroll">
      {question && <div className="user-bubble">{question}</div>}
      {busy && <OrbitIndicator writing={Boolean(reply?.text)}/>}
      {busy && waiting && <p className="muted" role="status">Still waiting for the model.</p>}
      <ThoughtLine text={reply?.thinking} milliseconds={reply?.thinkingMs}/>
      {reply?.role === 'assistant' && reply.text && <div className="markdown"><RenderMessage text={reply.text}/></div>}
      {reply?.status === 'cancelled' && <p className="stopped-reply">Stopped</p>}
      {(error || reply?.error) && <p className="reply-error" role="status">{error || reply?.error}</p>}
      {thread && !busy && <div className="quick-actions">
        {reply?.status === 'error' && <button type="button" className="secondary" disabled={Boolean(draft.trim())}
          onClick={() => void send(question)}>Try again</button>}
        {reply?.text && <button type="button" className="secondary" onClick={() => void window.orbit.copy(reply.text)}>Copy</button>}
        <button type="button" className="secondary" onClick={() => void window.orbit.quickOpen(thread.id)}>Open in Orbit</button>
      </div>}
    </div>}
  </main>;
}
