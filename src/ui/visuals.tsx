import { subscribeLocale, localeVersion } from './locale';
import * as en from './locales/en';
import { message as uiText } from './locale';
import { lazy, memo, Suspense, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { Options } from 'react-markdown';
import { answerLink } from '../answer-links';
import { drawingKind } from '../drawing-kind';
import { visualFence } from '../visual';
import type { Attachment } from '../shared';
import { linkPhotos, type PhotoLinks } from './photo-links';
import { streamingBlocks } from './streaming';
import { toCsv } from './csv';
import { Syntax } from './syntax';
import { codeCanvas, codeCanvases, type CanvasItem } from './canvas-content';

const paths = {
  key: 'M13 6a5 5 0 1 1 2 8l-2 2H9v3H6v2H3v-4l9-9a5 5 0 0 1 1-2M17 8h.01',
  desktop: 'M3 4h18v13H3zM12 17v3m-5 0h10',
  profile: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1',
  archive: 'M3 4h18v5H3zM5 9v11h14V9m-10 4h6',
  fleet: 'M8 9l4-3m4 1 1 6m-3 3-6-3M9 11a3 3 0 1 1-6 0 3 3 0 0 1 6 0M18 5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M21 17a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  controls: 'M3 7h4m5 0h9M3 17h9m5 0h4M12 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M17 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
  sidebar: 'M3 5h18v14H3zM9 5v14M6 9v6', left: 'm14 6-6 6 6 6', right: 'm10 6 6 6-6 6',
  share: 'M12 15V3m-4 4 4-4 4 4M8 10H5v11h14V10h-3', canvas: 'M3 5h18v14H3zM14 5v14',
  temporary: 'M4 4l16 16M9.6 5.5a9.7 9.7 0 0 1 2.4-.3c5 0 8 4 9 6.8a12.6 12.6 0 0 1-2.4 3.7M6.3 7.5A12.6 12.6 0 0 0 3 12c1 2.8 4 6.8 9 6.8a9.4 9.4 0 0 0 4.3-1M10 10a2.8 2.8 0 0 0 4 4',
  microphone: 'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0zM5 11v1a7 7 0 0 0 14 0v-1m-7 8v3m-3 0h6',
  speak: 'M3 9h4l5-4v14l-5-4H3zm12 0a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12',
  retry: 'M20 6v5h-5m4.5-1a7.5 7.5 0 1 0-1.2 6.4',
  edit: 'm4 16 12-12 4 4L8 20H4zm10-10 4 4',
  rewind: 'M4 6v5h5m-4.5-1a7.5 7.5 0 1 1 1.2 6.4',
  keyboard: 'M3 6h18v12H3zM7 10h.01M11 10h.01M15 10h.01M7 14h10',
  warning: 'M12 4 2.8 20h18.4zM12 10v4m0 3h.01',
  star: 'm12 4 2.5 5.1 5.5.8-4 3.9 1 5.5-5-2.6-5 2.6 1-5.5-4-3.9 5.5-.8z',
  plus: 'M12 5v14M5 12h14', task: 'M7 6h13M7 12h13M7 18h13M3 6h.01M3 12h.01M3 18h.01',
  search: 'm20 20-4.4-4.4M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z', chat: 'M4 5h16v11H9l-5 4V5Z',
  gear: 'M10 3h4l1 3 2 1 3-.5 2 3.5-2 2v1.5l2 2-2 3.5-3-.5-2 1-1 2.5h-4l-1-2.5-2-1-3 .5-2-3.5 2-2V12l-2-2 2-3.5 3 .5 2-1zM15 12a3 3 0 1 0-6 0 3 3 0 0 0 6 0Z',
  down: 'm6 9 6 6 6-6', send: 'm6 12 6-6 6 6m-6-6v13', stop: 'M7 7h10v10H7z', close: 'm6 6 12 12m0-12L6 18',
  copy: 'M8 8h12v12H8zM4 16V4h12', file: 'M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6',
  bolt: 'm13 2-8 12h6l-1 8 9-12h-6l1-8Z', book: 'M3 4h7l2 2 2-2h7v15h-7l-2 2-2-2H3zM12 6v15',
  bulb: 'M9 18h6m-5 3h4M9 15c0-2-4-3-4-7a7 7 0 1 1 14 0c0 4-4 5-4 7', code: 'm8 7-5 5 5 5m8-10 5 5-5 5',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 5M15 9h.01', folder: 'M3 6h7l2 2h9v12H3z', phone: 'M7 2h10v20H7zM11 18h2', check: 'm5 12 4 4L19 6',
  more: 'M5 12h.01M12 12h.01M19 12h.01', sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l2 2m10 10 2 2m0-14-2 2M7 17l-2 2',
} as const;
export type IconName = keyof typeof paths;
export function iconName(value: string): IconName {
  return Object.hasOwn(paths, value) ? value as IconName : 'bulb';
}
export function Icon({ name, size = 19 }: { name: IconName; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}

/** The foot of the sidebar when it has no name to show. */
export function SettingsRow({ open }: { open: () => void }) {
  return <button type="button" className="sidebar-row" onClick={open}><Icon name="gear" size={18}/><span>{uiText(en.settings)}</span></button>;
}

/** The drawings in docs/brand/source: micro.svg below 24 px, app.svg from there. */
export function Mark({ size = 22, orbiting = false }: { size?: number; orbiting?: boolean }) {
  const small = size < 24;
  return <span className="mark"><svg aria-hidden="true" width={size} height={size} viewBox={orbiting ? '0 0 24 24' : small ? '0 0 16 16' : '24 24 60 60'} fill="none">
    {orbiting ? <>
      <g transform="rotate(-30 12 12)">
        <ellipse className="orbit-line" cx="12" cy="12" rx="9.6" ry="4"/>
        <g className="orbit-across"><g className="orbit-dot"><circle cx="12" cy="12" r="2.4" fill="currentColor"/></g></g>
      </g>
    </> : <>
      <path d={small ? 'M5.57 6.57A6.5 2.9 -28 1 0 12.75 4.69' : 'M46.44 43.95A30 12.5 -30 1 0 73.39 35.6'}
        stroke="var(--text)" strokeWidth={small ? 1.5 : 4.5} strokeLinecap="round"/>
      {small ? <circle cx="9" cy="5" r="2" fill="currentColor"/> : <circle cx="59.32" cy="37.85" r="6" fill="currentColor"/>}
    </>}
  </svg></span>;
}

/** Every mark that could turn. Only the first one does, so a window never has two moving at once. */
const turning: object[] = [];
const turns = new Set<() => void>();
// Nothing turns behind another window or in the tray.
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => document.documentElement.toggleAttribute('data-unseen', document.hidden));
const onTurn = (tell: () => void) => { turns.add(tell); return () => { turns.delete(tell); }; };

export function OrbitIndicator({ writing = false, size = 22, quiet, first }: { writing?: boolean; size?: number; quiet?: boolean;
  /** Turns even when another mark was here before it. */
  first?: boolean }) {
  const [self] = useState(() => ({}));
  useLayoutEffect(() => {
    if (first) turning.unshift(self); else turning.push(self);
    turns.forEach(tell => tell());
    return () => { turning.splice(turning.indexOf(self), 1); turns.forEach(tell => tell()); };
  }, []);
  const rests = useSyncExternalStore(onTurn, () => turning.length > 0 && turning[0] !== self, () => false);
  return <span className={'orbit-indicator' + (rests ? ' rests' : '')} role={quiet ? 'img' : 'status'} aria-label={writing ? uiText(en.orbit_is_writing) : uiText(en.thinking)}>
    <Mark size={size} orbiting/><span className="orbit-fallback" aria-hidden="true">{writing ? uiText(en.writing) : uiText(en.thinking)}</span>
  </span>;
}

/** Copies, then says on the button itself for a moment how it went. */
export function useCopied(write: () => Promise<{ ok: boolean }>, after?: () => void) {
  const [state, setState] = useState<{ ok: boolean }>();
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    const { ok } = await write().catch(() => ({ ok: false }));
    setState({ ok });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { setState(undefined); if (ok) after?.(); }, 1500);
  }
  const copied = state && uiText(state.ok ? en.copied : en.not_copied);
  return { copied, icon: state?.ok ? 'check' : state ? 'close' : 'copy', copy } as const;
}

export function CopyButton({ read, label, name }: { read: () => string; label: string; name?: string }) {
  const { copied, icon, copy } = useCopied(() => window.orbit.copy(read()));
  // The accessible name says what is copied and stays put; the hidden status announces "Copied".
  return <>
    <button className="text-action" aria-label={name ?? label} type="button" onClick={() => void copy()}>
      <Icon name={icon} size={16}/>
      <span aria-hidden="true">{copied ?? label}</span>
    </button>
    <span className="visually-hidden" role="status" aria-live="polite">{copied}</span>
  </>;
}

function TableBlock({ children }: { children: ReactNode }) {
  const table = useRef<HTMLTableElement>(null);
  return <div className="markdown-table">
    <div className="table-copy"><CopyButton label={uiText(en.copy_as_csv)} read={() => table.current ? toCsv(table.current) : ''}/></div>
    <div className="table-wrap" tabIndex={0} role="region" aria-label={uiText(en.table)}><table ref={table}>{children}</table></div>
  </div>;
}

function CodeBlock({ code, language, save, canvas }: {
  code: string; language: string; save?: (value: string) => void; canvas?: () => void;
}) {
  const [wrap, setWrap] = useState(false);
  return <div className="code-block"><div className="code-head"><span>{language}</span><div>
    <CopyButton label={uiText(en.copy)} name={language && language !== 'text' ? uiText(en.l10n_copy_0_code, language) : uiText(en.copy_code)} read={() => code}/>
    {save && <button className="text-action" type="button" onClick={() => save(code)}>{uiText(en.save)}</button>}
    {canvas && <button className="text-action" type="button" onClick={canvas}>{uiText(en.canvas)}</button>}
    <details>
      <summary className="icon-plain" aria-label={uiText(en.code_options)} title={uiText(en.code_options)}><Icon name="more" size={16}/></summary>
      <div className="flyout"><button type="button" onClick={event => {
        setWrap(value => !value);
        const details = event.currentTarget.closest('details');
        if (details) details.open = false;
      }}>{wrap ? uiText(en.turn_off_line_wrap) : uiText(en.wrap_lines)}</button></div>
    </details>
  </div></div><pre tabIndex={0} role="region" aria-label={language ? uiText(en.l10n_0_code, language) : uiText(en.code)} className={wrap ? 'wrap-code' : ''}><code><Syntax code={code} language={language}/></code></pre></div>;
}

/** Name an image without alt text after its file, so it is never announced as a bare "Image". */
export function imageName(src?: string): string {
  if (!src) return '';
  const path = src.split(/[?#]/)[0].replace(/\/+$/, '');
  const name = path.slice(path.lastIndexOf('/') + 1);
  try { return decodeURIComponent(name); } catch { return name; }
}

export type MessageProps = { text: string; streaming?: boolean; words?: boolean; photos?: PhotoLinks; openPhoto?: (photo: Attachment) => void;
  save?: (text: string) => void; canvas?: (item: CanvasItem) => void; fix?: (text: string) => void;
  /** Saves a document as a PDF or Word file, or a deck or a workbook as its own kind. */
  make?: (text: string, format: 'pdf' | 'docx' | 'pptx' | 'xlsx', title?: string) => void;
  /** Set once its documents are taken out, so a tag that is only an example stays text. */
  plain?: boolean };
type MarkdownOptions = Pick<Options, 'remarkPlugins' | 'rehypePlugins'>;

// Keep the original text selectable during the first load, or if the local chunk is missing.
// No markup, navigation, or photo actions until the normal renderer has checked the reply.
function PlainReply({ children, pending }: Options & { pending?: boolean; words?: boolean }) {
  return <p className="plain-reply" data-formatting={pending}>{children}</p>;
}
const DocumentReply = lazy(() => import('./document-reply'));
const DrawingBlock = lazy(() => import('./drawing-block'));
const VisualBlock = lazy(() => import('./visual-block'));
/** Whether a code block has its closing fence. A drawing waits for it, also in a reply that was cut off. */
const fenceClosed = (block: string) => /\n[ \t>]*(?:`{3,}|~{3,})[ \t]*$/.test(block.trimEnd());
const Markdown = lazy(() => import('./reply-markdown').catch(() => ({ default: PlainReply })));

const MathMessage = lazy(async () => {
  const mathPlugins = await import('./math-plugins').then(module => module.mathPlugins).catch(() => undefined);
  return { default: (props: MessageProps) => <MessageMarkdown {...props} math={mathPlugins}/> };
});

export const RenderMessage = memo(function RenderMessage(props: MessageProps) {
  useSyncExternalStore(subscribeLocale, localeVersion, localeVersion);
  if (!props.plain && /<(?:pdf|slides|sheets)[\s>]/i.test(props.text)) return <Suspense fallback={null}><DocumentReply {...props}/></Suspense>;
  if (props.streaming) return streamingBlocks(props.text).map((text, index) =>
    <RenderMessage key={index} text={text} words/>);
  if (!/\$|\\[([]/.test(props.text)) return <MessageMarkdown {...props}/>;
  return <Suspense fallback={<MessageMarkdown {...props}/>}><MathMessage {...props}/></Suspense>;
});

function MessageMarkdown({ text, words, save, canvas, fix, math, photos, openPhoto }: MessageProps & { math?: MarkdownOptions }) {
  const items = canvas ? codeCanvases(text) : [];
  return <Suspense fallback={<PlainReply pending>{text}</PlainReply>}><Markdown words={words} remarkPlugins={math?.remarkPlugins}
    rehypePlugins={photos && openPhoto ? [linkPhotos(photos), ...(math?.rehypePlugins ?? [])] : math?.rehypePlugins} components={{
    button: ({ node, children }) => {
      const number = Number(node?.properties.value);
      const file = photos?.get(number);
      return file && openPhoto ? <button type="button" className="photo-reference" aria-label={uiText(en.l10n_open_photo_0, number)}
        onClick={() => openPhoto(file)}>{children}</button> : <>{children}</>;
    },
    a: ({ href, children }) => {
      const address = answerLink(href);
      // Only https links open, and only after a native dialog shows the real address.
      return address ? <a className="text-link" href={address} title={address} draggable={false}
        onClick={event => { event.preventDefault(); void window.orbit.openLink(address); }}
        onAuxClick={event => event.preventDefault()}>{children}</a> : <span className="text-link">{children}</span>;
    },
    img: ({ alt, src }) => <span className="muted">{alt || imageName(src) || uiText(en.image)}</span>,
    table: ({ children }) => <TableBlock>{children}</TableBlock>,
    pre: ({ node, children }) => {
      const child = node?.children[0];
      if (child?.type !== 'element' || child.tagName !== 'code') return <pre>{children}</pre>;
      const language = Array.isArray(child.properties.className)
        ? child.properties.className.find(name => typeof name === 'string' && name.startsWith('language-')) : undefined;
      const code = child.children.map(part => part.type === 'text' ? part.value : '').join('').replace(/\n$/, '');
      const label = typeof language === 'string' ? language.slice(9) : 'text';
      const item = items.find(candidate => candidate.source === code && candidate.language === label);
      const open = canvas ? () => canvas(item ?? codeCanvas(code, label)) : undefined;
      const plain = <CodeBlock code={code} language={label} save={save} canvas={open}/>;
      const kind = drawingKind(label), { start, end } = node?.position ?? {};
      const visual = visualFence(label, (child.data as { meta?: string | null } | undefined)?.meta);
      if ((!kind && !visual) || !code.trim() || !fenceClosed(text.slice(start?.offset, end?.offset))) return plain;
      if (visual) return <Suspense fallback={plain}><VisualBlock html={code} libraries={visual} send={fix}/></Suspense>;
      return <Suspense fallback={plain}><DrawingBlock source={code} language={label} kind={kind!} canvas={open} fix={fix}/></Suspense>;
    },
  }}>{text}</Markdown></Suspense>;
}

const thoughtToggle = {
  display: 'flex', gap: 6, alignItems: 'center', minHeight: 32, maxWidth: '100%', padding: 0,
  border: 0, background: 'none', color: 'inherit', font: 'inherit', cursor: 'pointer', textAlign: 'start',
} as const;

export function ThoughtLine({ text, milliseconds, shown = false }: { text?: string; milliseconds?: number; shown?: boolean }) {
  const [open, setOpen] = useState(shown);
  const panel = useId();
  if (!text) return null;
  const seconds = Math.round((milliseconds ?? 0) / 1000);
  return <div className="thought-line" style={{ display: 'block' }}>
    <button type="button" style={thoughtToggle} aria-expanded={open} aria-controls={panel} onClick={() => setOpen(value => !value)}>
      {(milliseconds ?? 0) < 2000 ? uiText(en.thought_for_a_moment) : uiText(en.l10n_thought_for_0_seconds, seconds)}
      <Icon name="down" size={14}/></button>
    <div id={panel} className="thought-text scroll" hidden={!open}>{text}</div>
  </div>;
}
