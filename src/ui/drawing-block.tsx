import { useEffect, useRef, useState } from 'react';
import type { DrawingKind, DrawingProblem } from '../shared';
import * as en from './locales/en';
import { message as uiText } from './locale';
import { Drawing } from './drawing';
import { fixRequest } from './drawing-report';
import { CopyButton } from './visuals';

const lowest = 80, highest = 720;
/** Heights of drawings seen in this window, so a chat doesn't jump when one is drawn again. */
const heights = new Map<string, number>();
function remember(source: string, value: number) {
  heights.delete(source);
  heights.set(source, value);
  if (heights.size > 200) heights.delete(heights.keys().next().value!);
}

/** A diagram or chart inside a reply. It is drawn once it is near the screen, and let go when it is far away. */
export default function DrawingBlock({ source, language, kind, canvas, fix }: {
  source: string; language: string; kind: DrawingKind; canvas?: () => void; fix?: (text: string) => void;
}) {
  const block = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [text, setText] = useState(false);
  const [height, setHeight] = useState(() => heights.get(source) ?? 240);
  useEffect(() => {
    if (!block.current) return;
    const observer = new IntersectionObserver(entries => setNear(entries.at(-1)!.isIntersecting), { rootMargin: '1200px 0px' });
    observer.observe(block.current);
    return () => observer.disconnect();
  }, []);
  function grow(value: number) {
    const fitted = Math.min(highest, Math.max(lowest, value));
    remember(source, fitted);
    setHeight(fitted);
  }
  return <div className="code-block drawing-block" ref={block}>
    <div className="code-head"><span>{uiText(kind === 'chart' ? en.chart : en.diagram)}</span><div>
      <button type="button" className="text-action" aria-pressed={text} onClick={() => setText(value => !value)}>{uiText(en.drawing_source)}</button>
      <CopyButton label={uiText(en.copy)} name={uiText(en.l10n_copy_0_code, language)} read={() => source}/>
      {canvas && <button className="text-action" type="button" onClick={canvas}>{uiText(en.canvas)}</button>}
    </div></div>
    {text ? <pre tabIndex={0} role="region" aria-label={uiText(en.l10n_0_code, language)}><code>{source}</code></pre>
      : <div className="drawing" style={{ '--drawing-height': height + 'px' } as React.CSSProperties}>
        {near ? <Drawing source={source} language={language} kind={kind} height={grow}
          fix={fix && ((problem?: DrawingProblem) => fix(fixRequest(kind, language, source, problem)))}/> : <div className="drawing-space"/>}
      </div>}
  </div>;
}
