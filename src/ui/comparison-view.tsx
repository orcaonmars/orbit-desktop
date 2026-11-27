import { useEffect, useRef } from 'react';
import type { Message } from '../shared';
import { Icon, OrbitIndicator, RenderMessage, ThoughtLine } from './visuals';
import type { CanvasItem } from './canvas-content';

type Card = { model: string; reply?: Message; streaming?: boolean; waiting?: boolean; error?: string };
type Actions = { keep: () => void; busy: boolean; save: (text: string) => void; canvas: (item: CanvasItem) => void };

function ReplyCard({ model, reply, streaming, waiting, error, keep, busy, save, canvas }: Card & Actions) {
  const characters = [...model];
  const suffixLength = characters.length > 16 ? 8 : 0;
  const split = characters.length - suffixLength;
  const failure = error ?? (reply?.status === 'error' ? reply.error ?? 'Orbit could not finish the reply. Try again.' : undefined);

  return <article className="compare-card" aria-label={model}>
    <header className="compare-head">
      <span className="compare-name" title={model} aria-hidden="true">
        <span>{characters.slice(0, split).join('')}</span><span>{characters.slice(split).join('')}</span>
      </span>
      <button type="button" className="secondary" disabled={busy} onClick={keep}>Keep this one</button>
    </header>
    <div className="compare-body">
      {streaming && <OrbitIndicator writing={Boolean(reply?.text)} size={18}/>}
      {waiting && <p className="muted" role="status">Still waiting for the model.</p>}
      <ThoughtLine text={reply?.thinking} milliseconds={reply?.thinkingMs}/>
      {reply?.text && <div className="markdown"><RenderMessage text={reply.text} save={streaming ? undefined : save}
        canvas={streaming ? undefined : canvas}/></div>}
      {reply?.status === 'cancelled' && <p className="stopped-reply">Stopped</p>}
      {failure && <div className="reply-error" role="status">{failure}</div>}
    </div>
  </article>;
}

export function ComparisonView({ original, candidate, keep, keeping, close, save, canvas, stop }: {
  original: Card; candidate: Card; keep: (alternative: boolean) => void; keeping: boolean; close: () => void;
  save: Actions['save']; canvas: Actions['canvas']; stop: () => void;
}) {
  const exit = useRef<HTMLButtonElement>(null);
  useEffect(() => { exit.current?.focus(); }, []);
  const busy = keeping || Boolean(candidate.streaming);
  return <section className="comparison" aria-label="Two replies to compare">
    <button type="button" className="icon-plain compare-close" onClick={close} disabled={keeping} ref={exit}
      aria-label="Close comparison" title="Close comparison"><Icon name="close" size={17}/></button>
    <div className="compare-grid">
      <ReplyCard {...original} keep={() => keep(false)} busy={busy} save={save} canvas={canvas}/>
      <ReplyCard {...candidate} keep={() => keep(true)} busy={busy || !candidate.reply?.id} save={save} canvas={canvas}/>
    </div>
    {candidate.streaming && <button type="button" className="secondary compare-stop" onClick={stop}>Stop</button>}
  </section>;
}
