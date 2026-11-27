import { lazy, memo, Suspense, useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { toCsv } from './csv';
import { Syntax } from './syntax';
import { codeCanvas, codeCanvases, type CanvasItem } from './canvas-content';

const paths = {
  sidebar: 'M3 5h18v14H3zM9 5v14M6 9v6', left: 'm14 6-6 6 6 6', right: 'm10 6 6 6-6 6',
  share: 'M13 3h8v8m0-8L10 14m8-1v8H3V6h8', canvas: 'M3 5h18v14H3zM14 5v14',
  temporary: 'M10 3.2a9 9 0 0 1 4 0m2.4 1a9 9 0 0 1 2.9 2.9m1 2.4a9 9 0 0 1 0 4.9m-1 2.4a9 9 0 0 1-2.9 2.9m-2.4 1a9 9 0 0 1-4 0m-2.4-1a9 9 0 0 1-2.9-2.9m-1-2.4a9 9 0 0 1 0-4.9m1-2.4a9 9 0 0 1 2.9-2.9',
  microphone: 'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0zM5 11v1a7 7 0 0 0 14 0v-1m-7 8v3m-3 0h6',
  speak: 'M3 9h4l5-4v14l-5-4H3zm12 0a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12',
  retry: 'M20 6v5h-5m4.5-1a7.5 7.5 0 1 0-1.2 6.4',
  edit: 'm4 16 12-12 4 4L8 20H4zm10-10 4 4',
  plus: 'M12 5v14M5 12h14', task: 'M7 6h13M7 12h13M7 18h13M3 6h.01M3 12h.01M3 18h.01',
  search: 'm20 20-4.4-4.4M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z', chat: 'M4 5h16v11H9l-5 4V5Z',
  gear: 'M10 3h4l1 3 2 1 3-.5 2 3.5-2 2v1.5l2 2-2 3.5-3-.5-2 1-1 2.5h-4l-1-2.5-2-1-3 .5-2-3.5 2-2V12l-2-2 2-3.5 3 .5 2-1zM15 12a3 3 0 1 0-6 0 3 3 0 0 0 6 0Z',
  down: 'm6 9 6 6 6-6', send: 'm6 12 6-6 6 6m-6-6v13', stop: 'M7 7h10v10H7z', close: 'm6 6 12 12m0-12L6 18',
  copy: 'M8 8h12v12H8zM4 16V4h12', file: 'M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6',
  bolt: 'm13 2-8 12h6l-1 8 9-12h-6l1-8Z', book: 'M3 4h7l2 2 2-2h7v15h-7l-2 2-2-2H3zM12 6v15',
  bulb: 'M9 18h6m-5 3h4M9 15c0-2-4-3-4-7a7 7 0 1 1 14 0c0 4-4 5-4 7', code: 'm8 7-5 5 5 5m8-10 5 5-5 5',
  folder: 'M3 6h7l2 2h9v12H3z', phone: 'M7 2h10v20H7zM11 18h2', check: 'm5 12 4 4L19 6',
  more: 'M5 12h.01M12 12h.01M19 12h.01', sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l2 2m10 10 2 2m0-14-2 2M7 17l-2 2',
} as const;
export type IconName = keyof typeof paths;
export function iconName(value: string): IconName {
  return Object.hasOwn(paths, value) ? value as IconName : 'bulb';
}
export function Icon({ name, size = 19 }: { name: IconName; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}
export function Mark({ size = 22, orbiting = false }: { size?: number; orbiting?: boolean }) {
  return <span className="mark"><svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none">
    <circle cx="12" cy="12" r="8.25" stroke="currentColor" strokeWidth="1.75"/>
    <g className={orbiting ? 'orbit-dot' : undefined}>
      <circle cx="16.125" cy="4.855" r="2.4" fill="currentColor"/>
    </g>
  </svg></span>;
}

export function OrbitIndicator({ writing = false, size = 22 }: { writing?: boolean; size?: number }) {
  return <span className="orbit-indicator" role="status" aria-label={writing ? 'Orbit is writing' : 'Thinking'}>
    <Mark size={size} orbiting/><span className="orbit-fallback" aria-hidden="true">{writing ? 'Writing' : 'Thinking'}</span>
  </span>;
}

function CopyButton({ read, label }: { read: () => string; label: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    if (!(await window.orbit.copy(read())).ok) return;
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1500);
  }
  return <button className="text-action" aria-label={copied ? 'Copied' : label} type="button" onClick={() => void copy()}>
    {copied ? <Icon name="check" size={16}/> : <Icon name="copy" size={16}/>}
    {copied ? 'Copied' : label}
  </button>;
}

function TableBlock({ children }: { children: ReactNode }) {
  const table = useRef<HTMLTableElement>(null);
  return <div className="markdown-table">
    <div className="table-copy"><CopyButton label="Copy as CSV" read={() => table.current ? toCsv(table.current) : ''}/></div>
    <div className="table-wrap" tabIndex={0} aria-label="Table"><table ref={table}>{children}</table></div>
  </div>;
}

function CodeBlock({ code, language, save, canvas }: {
  code: string; language: string; save?: (value: string) => void; canvas?: () => void;
}) {
  const [wrap, setWrap] = useState(false);
  return <div className="code-block"><div className="code-head"><span>{language}</span><div>
    <CopyButton label="Copy" read={() => code}/>
    {save && <button className="text-action" type="button" onClick={() => save(code)}>Save</button>}
    {canvas && <button className="text-action" type="button" onClick={canvas}>Canvas</button>}
    <details>
      <summary className="icon-plain" aria-label="Code options" title="Code options"><Icon name="more" size={16}/></summary>
      <div className="flyout"><button type="button" onClick={event => {
        setWrap(value => !value);
        const details = event.currentTarget.closest('details');
        if (details) details.open = false;
      }}>{wrap ? 'Turn off line wrap' : 'Wrap lines'}</button></div>
    </details>
  </div></div><pre tabIndex={0} className={wrap ? 'wrap-code' : ''}><code><Syntax code={code} language={language}/></code></pre></div>;
}

type MessageProps = { text: string; save?: (text: string) => void; canvas?: (item: CanvasItem) => void };
type MarkdownOptions = Pick<ComponentProps<typeof Markdown>, 'remarkPlugins' | 'rehypePlugins'>;

const MathMessage = lazy(async () => {
  const { mathPlugins } = await import('./math-plugins');
  return { default: (props: MessageProps) => <MessageMarkdown {...props} math={mathPlugins}/> };
});

export const RenderMessage = memo(function RenderMessage(props: MessageProps) {
  if (!/\$|\\[([]/.test(props.text)) return <MessageMarkdown {...props}/>;
  return <Suspense fallback={<MessageMarkdown {...props}/>}><MathMessage {...props}/></Suspense>;
});

function MessageMarkdown({ text, save, canvas, math }: MessageProps & { math?: MarkdownOptions }) {
  const items = canvas ? codeCanvases(text) : [];
  return <Markdown skipHtml remarkPlugins={[remarkGfm, ...(math?.remarkPlugins ?? [])]}
    rehypePlugins={math?.rehypePlugins} components={{
    a: ({ children }) => <span className="text-link">{children}</span>,
    img: ({ alt }) => <span className="muted">{alt || 'Image'}</span>,
    table: ({ children }) => <TableBlock>{children}</TableBlock>,
    pre: ({ node, children }) => {
      const child = node?.children[0];
      if (child?.type !== 'element' || child.tagName !== 'code') return <pre>{children}</pre>;
      const language = Array.isArray(child.properties.className)
        ? child.properties.className.find(name => typeof name === 'string' && name.startsWith('language-')) : undefined;
      const code = child.children.map(part => part.type === 'text' ? part.value : '').join('').replace(/\n$/, '');
      const label = typeof language === 'string' ? language.slice(9) : 'text';
      const item = items.find(candidate => candidate.source === code && candidate.language === label);
      return <CodeBlock code={code} language={label} save={save}
        canvas={canvas ? () => canvas(item ?? codeCanvas(code, label)) : undefined}/>;
    },
  }}>{text}</Markdown>;
}

export function ThoughtLine({ text, milliseconds, running }: { text?: string; milliseconds?: number; running?: boolean }) {
  if (running) return <div className="thought-line"><Mark size={14} orbiting/>Thinking</div>;
  if (!text) return null;
  const seconds = Math.round((milliseconds ?? 0) / 1000);
  return <details className="thought-line">
    <summary><Mark size={14}/>{(milliseconds ?? 0) < 2000 ? 'Thought for a moment' : 'Thought for ' + seconds + ' seconds'}
      <Icon name="down" size={14}/></summary>
    <div className="thought-text scroll">{text}</div>
  </details>;
}
