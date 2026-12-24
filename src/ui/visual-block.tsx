import { useEffect, useRef, useState } from 'react';
import { problemLimit, type DrawingProblem } from '../shared';
import { visualHeight as highest, visualLimit, visualSizes, visualTitle, visualTooLarge, type VisualLibrary } from '../visual';
import * as en from './locales/en';
import { message as uiText } from './locale';
import { PreviewProblem } from './drawing';
import { problemText } from './drawing-report';
import { lessMotion } from './motion';
import { CopyButton } from './visuals';

const startWait = 10_000, lowest = 120, askLimit = 500;
const plainLine = (text: unknown, limit: number) => typeof text === 'string' ? text.slice(0, 4 * limit).replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, limit) : '';

export type VisualReport = { is: 'ready' } | { is: 'height'; height: number } | { is: 'problem'; problem: DrawingProblem } | { is: 'ask'; text: string };
/** Reads what a visual sent. Its page is not trusted, so every part is checked and cut to size. */
export function readVisualReport(data: unknown): VisualReport | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const { orbitVisual: is, height, problem, text } = data as Record<string, unknown>;
  if (is === 'ready') return { is };
  if (is === 'height') return typeof height === 'number' && height > 0 && height < 100_000 ? { is, height: Math.min(highest, Math.max(lowest, Math.ceil(height))) } : undefined;
  if (is === 'ask') { const line = plainLine(text, askLimit); return line ? { is, text: line } : undefined; }
  if (is !== 'problem' || !problem || typeof problem !== 'object') return undefined;
  const { message, line } = problem as Record<string, unknown>;
  const reason = plainLine(message, problemLimit);
  return reason ? { is, problem: { message: reason, line: typeof line === 'number' && Number.isInteger(line) && line > 0 && line < 1_000_000 ? line : undefined } } : undefined;
}

/**
 * An interactive page a model wrote, in a sandbox without a network. A message it wants to send is shown first, word for
 * word, and only leaves when the owner sends it. After a no, this visual can't ask again.
 */
export default function VisualBlock({ html, libraries, title, send }: {
  html: string; libraries: readonly VisualLibrary[]; title?: string; send?: (text: string) => void;
}) {
  const name = title ?? visualTitle(html) ?? uiText(en.visual);
  const block = useRef<HTMLDivElement>(null), frame = useRef<HTMLIFrameElement>(null);
  const [near, setNear] = useState(false);
  // A visual can move from the start, so with less motion it waits for a press.
  const [started, setStarted] = useState(() => !lessMotion());
  const [text, setText] = useState(false);
  const [height, setHeight] = useState(360);
  const [page, setPage] = useState('');
  const [state, setState] = useState<'starting' | 'ready' | 'slow'>('starting');
  const [error, setError] = useState('');
  const [again, setAgain] = useState(0);
  const [problem, setProblem] = useState<DrawingProblem>();
  const [ask, setAsk] = useState('');
  const refused = useRef(false);
  const large = html.length > visualLimit || visualTooLarge(html);
  const wanted = libraries.join(' ');
  useEffect(() => {
    if (!block.current) return;
    const observer = new IntersectionObserver(entries => setNear(entries.at(-1)!.isIntersecting), { rootMargin: '1200px 0px' });
    observer.observe(block.current);
    return () => observer.disconnect();
  }, []);
  const running = near && started && !text && !large;
  useEffect(() => {
    if (!running) return;
    let alive = true, id = '', sizes = 0;
    setState('starting'); setError(''); setProblem(undefined); setAsk('');
    // Without an answer in time the page is removed, which also ends its script.
    const timer = setTimeout(() => { setState('slow'); setPage(''); }, startWait);
    function listen(event: MessageEvent) {
      if (event.source === null || event.source !== frame.current?.contentWindow) return;
      const said = readVisualReport(event.data);
      if (said?.is === 'ready') { clearTimeout(timer); setState('ready'); }
      // A page as high as its frame plus a margin would grow for ever.
      else if (said?.is === 'height') { if (sizes++ < visualSizes) setHeight(said.height); }
      else if (said?.is === 'problem') setProblem(said.problem);
      else if (said?.is === 'ask' && !refused.current) setAsk(before => before || said.text);
    }
    window.addEventListener('message', listen);
    void window.orbit.previewVisual(html, wanted ? wanted.split(' ') as VisualLibrary[] : []).then(result => {
      if (!result.ok) { clearTimeout(timer); if (alive) setError(result.error || uiText(en.l10n_the_preview_could_not_load)); return; }
      if (!alive) { void window.orbit.releaseCanvas(result.value); return; }
      id = result.value;
      setPage(id);
    }, () => { clearTimeout(timer); if (alive) setError(uiText(en.l10n_the_preview_could_not_load)); });
    return () => {
      alive = false;
      clearTimeout(timer);
      window.removeEventListener('message', listen);
      if (id) void window.orbit.releaseCanvas(id);
      setPage('');
    };
  }, [running, html, wanted, again]);
  const answer = (yes: boolean) => {
    if (yes) send?.(ask);
    else refused.current = true;
    setAsk('');
  };
  return <div className="code-block drawing-block visual-block" ref={block}>
    <div className="code-head"><span>{name}</span><div>
      <button type="button" className="text-action" aria-pressed={text} onClick={() => setText(value => !value)}>{uiText(en.drawing_source)}</button>
      <CopyButton label={uiText(en.copy)} name={uiText(en.l10n_copy_0_code, 'html')} read={() => html}/>
    </div></div>
    {text ? <pre tabIndex={0} role="region" aria-label={uiText(en.l10n_0_code, 'html')}><code>{html}</code></pre>
      : <div className="drawing" style={{ '--drawing-height': height + 'px' } as React.CSSProperties}>
        {large ? <p role="alert">{uiText(en.visual_too_large)}</p>
          : !started ? <div className="visual-start"><p>{uiText(en.visual_may_move)}</p>
            <button type="button" className="secondary" onClick={() => setStarted(true)}>{uiText(en.show_visual)}</button></div>
          : error ? <PreviewProblem detail={error} retry={() => setAgain(value => value + 1)}/>
          : state === 'slow' ? <div className="drawing-error"><p role="alert">{uiText(en.visual_too_slow)}</p>
            <button type="button" className="secondary" onClick={() => setAgain(value => value + 1)}>{uiText(en.retry)}</button></div>
          : page ? <iframe key={page} ref={frame} title={name} sandbox="allow-scripts" src={'orbit-preview://' + page + '/'}/>
          : <div className="drawing-space"/>}
        {problem && <div className="drawing-error"><div role="alert"><p>{uiText(en.visual_mistake)}</p><p className="drawing-reason">{problemText(problem)}</p></div>
          {send && <button type="button" className="secondary" onClick={() => send(uiText(en.fix_visual_request, name, problemText(problem)))}>{uiText(en.fix_visual)}</button>}</div>}
        {ask && send && <div className="drawing-error visual-ask" role="group" aria-label={uiText(en.visual_asks)}><div role="status">
          <p>{uiText(en.visual_asks)}</p><blockquote>{ask}</blockquote></div>
          <div className="button-row"><button type="button" className="secondary" onClick={() => answer(false)}>{uiText(en.visual_do_not_send)}</button>
            <button type="button" className="primary" onClick={() => answer(true)}>{uiText(en.visual_send)}</button></div></div>}
      </div>}
  </div>;
}
