import { useEffect, useRef, useState } from 'react';
import { diagramLimit, type DrawingKind, type DrawingProblem } from '../shared';
import { previewErrorMessage } from '../friendly-error';
import * as en from './locales/en';
import { message as uiText } from './locale';
import { problemText, readReport } from './drawing-report';
import { Syntax } from './syntax';

const drawingWait = 10_000;
export type DrawingFailure = { state: 'invalid' | 'large' | 'slow'; problem?: DrawingProblem };
type Page = { id: string; source: string };

/** Text with line numbers, so a reported line is easy to find. */
export function Source({ source, language }: { source: string; language: string }) {
  return <div className="canvas-source scroll" tabIndex={0} role="region" aria-label={uiText(en.code)}>
    <pre className="canvas-numbers" aria-hidden="true">{source.split('\n').map((_line, index) => index + 1).join('\n')}</pre>
    <pre><code><Syntax code={source} language={language}/></code></pre>
  </div>;
}

/** Shown above the text of a drawing that could not be made. */
export function DrawingError({ failure, kind, source, language, fix }: {
  failure: DrawingFailure; kind: DrawingKind; source: string; language: string; fix?: (problem?: DrawingProblem) => void;
}) {
  const { state, problem } = failure, chart = kind === 'chart';
  return <>
    <div className="drawing-error"><div role="alert">
      <p>{state === 'large' ? uiText(chart ? en.chart_too_large : en.diagram_too_large)
        : state === 'slow' ? uiText(chart ? en.chart_too_slow : en.diagram_too_slow) : uiText(chart ? en.chart_not_drawn : en.diagram_not_drawn)}</p>
      {problem && <p className="drawing-reason">{problemText(problem)}</p>}
    </div>
    {fix && <button type="button" className="secondary" onClick={() => fix(problem)}>{uiText(chart ? en.fix_chart : en.fix_diagram)}</button>}</div>
    <Source source={source} language={language}/>
  </>;
}

/** Shown in place of a canvas preview that couldn't load, with Retry when the preview can be loaded again. */
export function PreviewProblem({ detail, retry }: { detail?: string; retry?: () => void }) {
  return <div className="canvas-preview-problem" role="alert">
    <p title={detail}>{previewErrorMessage(Boolean(retry))}</p>
    {retry && <button type="button" className="secondary" onClick={retry}>{uiText(en.retry)}</button>}
  </div>;
}

/**
 * One Mermaid diagram or chart, drawn in its own sandboxed page. A new text is drawn out of sight first. When it can't be
 * drawn, the last drawing that worked stays under the reason.
 */
export function Drawing({ source, language, kind, refresh = 0, height, fix }: {
  source: string; language: string; kind: DrawingKind; refresh?: number;
  /** Reports the drawing's own height, for a place that grows with it. */
  height?: (value: number) => void; fix?: (problem?: DrawingProblem) => void;
}) {
  const [shown, setShown] = useState<Page>();
  const [next, setNext] = useState<Page>();
  const [failure, setFailure] = useState<DrawingFailure>();
  const [error, setError] = useState('');
  const [again, setAgain] = useState(0);
  const frames = useRef(new Map<string, HTMLIFrameElement>());
  const report = useRef(height);
  report.current = height;
  const release = (page?: Page) => { if (page) void window.orbit.releaseCanvas(page.id); };
  const good = useRef<Page>();

  useEffect(() => {
    let alive = true, page: Page | undefined, timer: ReturnType<typeof setTimeout> | undefined;
    setFailure(undefined); setError('');
    const finish = (failed?: DrawingFailure) => {
      clearTimeout(timer);
      if (failed) { setFailure(failed); release(page); }
      else { release(good.current); good.current = page; setShown(page); }
      page = undefined;
      setNext(undefined);
    };
    function listen(event: MessageEvent) {
      const from = (item?: Page) => item && event.source !== null && frames.current.get(item.id)?.contentWindow === event.source;
      const current = from(page), old = !current && from(good.current);
      if (!current && !old) return;
      const said = readReport(event.data);
      if (!said) return;
      if (said.orbitDiagram === 'ready') {
        if (current) finish();
        if (said.height) report.current?.(said.height);
      } else if (current) finish({ state: said.orbitDiagram, problem: said.problem });
    }
    window.addEventListener('message', listen);
    if (source.length > diagramLimit) setFailure({ state: 'large' });
    else void window.orbit.previewDiagram(source, kind).then(result => {
      if (!result.ok) { if (alive) setError(result.error || uiText(en.l10n_the_preview_could_not_load)); return; }
      const made = { id: result.value, source };
      if (!alive) { release(made); return; }
      page = made;
      setNext(made);
      // Without an answer in time the page is removed, which also ends its script.
      timer = setTimeout(() => finish({ state: 'slow' }), drawingWait);
    }, (problem: unknown) => {
      if (alive) setError(problem instanceof Error && problem.message ? problem.message : uiText(en.l10n_the_preview_could_not_load));
    });
    return () => {
      alive = false;
      clearTimeout(timer);
      window.removeEventListener('message', listen);
      release(page);
      setNext(undefined);
    };
  }, [source, kind, refresh, again]);
  useEffect(() => () => { release(good.current); good.current = undefined; }, []);

  const chart = kind === 'chart', busy = !failure && !error && shown?.source !== source;
  // Keys keep the page that is already drawn in place, because a frame that moves loads again.
  const pages = [shown, next].filter((page): page is Page => page !== undefined);
  return <>
    {busy && <p className="muted" role="status">{uiText(chart ? en.drawing_the_chart : en.drawing_the_diagram)}</p>}
    {error && <PreviewProblem detail={error} retry={() => setAgain(value => value + 1)}/>}
    {failure && <DrawingError failure={failure} kind={kind} source={source} language={language} fix={fix}/>}
    {failure && shown && <p>{uiText(en.last_drawing_that_worked)}</p>}
    {pages.map(page => <iframe key={page.id} ref={item => { if (item) frames.current.set(page.id, item); else frames.current.delete(page.id); }}
      className={page === shown ? undefined : 'drawing-next'} aria-hidden={page !== shown || undefined} tabIndex={page === shown ? undefined : -1} title={uiText(chart ? en.chart : en.diagram)} sandbox="allow-scripts"
      src={'orbit-preview://' + page.id + '/'}/>)}
  </>;
}
