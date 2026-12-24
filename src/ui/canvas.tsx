import * as en from './locales/en';
import { message as uiText } from './locale';
import { Note } from './text';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Icon, RenderMessage } from './visuals';
import { Syntax } from './syntax';
import { usePanelEntry } from './use-message-entry';
import { ErrorNote } from './error-note';
import { previewErrorMessage } from '../friendly-error';
import type { CanvasItem } from './canvas-content';
import { diagramLimit } from '../shared';

const diagramWait = 10_000;
type DiagramState = 'ready' | 'invalid' | 'large' | 'slow';

/** The diagram's text, always readable: on its own, or under the reason a drawing is missing. */
function Source({ source, language }: { source: string; language: string }) {
  return <div className="canvas-source scroll" tabIndex={0} role="region" aria-label={uiText(en.code)}>
    <pre className="canvas-numbers" aria-hidden="true">{source.split('\n').map((_line, index) => index + 1).join('\n')}</pre>
    <pre><code><Syntax code={source} language={language}/></code></pre>
  </div>;
}

/** Shown above the text of a diagram that could not be drawn. */
export function DiagramProblem({ state, source }: { state: Exclude<DiagramState, 'ready'>; source: string }) {
  return <>
    <p role="alert">{state === 'large' ? uiText(en.diagram_too_large)
      : state === 'slow' ? uiText(en.diagram_too_slow) : uiText(en.diagram_not_drawn)}</p>
    <Source source={source} language="mermaid"/>
  </>;
}

/** Shown in place of a canvas preview that couldn't load, with Retry when the preview can be loaded again. */
export function PreviewProblem({ detail, retry }: { detail?: string; retry?: () => void }) {
  return <div className="canvas-preview-problem" role="alert">
    <p title={detail}>{previewErrorMessage(Boolean(retry))}</p>
    {retry && <button type="button" className="secondary" onClick={retry}>{uiText(en.retry)}</button>}
  </div>;
}

export function Canvas({ versions, selected, change, close, copy, save, resize, storeWidth, savedSource, saveEdit, unsavedSource, saveDraft }: {
  versions: CanvasItem[]; selected: number; change: (index: number) => void; close: () => void;
  copy: (text: string) => void; save: (text: string, document: boolean) => void;
  resize: (width: number) => void; storeWidth: () => void;
  savedSource?: string; saveEdit: (source: string) => Promise<boolean>;
  unsavedSource?: string; saveDraft: (source: string | undefined) => void;
}) {
  const item = versions[selected];
  const source = savedSource ?? item.source;
  const [mode, setMode] = useState<'code' | 'preview'>(item.kind === 'diagram' ? 'preview' : 'code');
  const [previewId, setPreviewId] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState('');
  const [previewError, setPreviewError] = useState('');
  const [diagram, setDiagram] = useState<DiagramState>();
  const frame = useRef<HTMLIFrameElement>(null);
  const [editing, setEditing] = useState(unsavedSource !== undefined && unsavedSource !== source);
  const [draft, setDraft] = useState(unsavedSource ?? source);
  const [saving, setSaving] = useState(false);
  const panel = useRef<HTMLElement | null>(null);
  const panelEntry = usePanelEntry(panel);
  // The width can come from the window as well as from the handle, so the handle reports what is on screen.
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!panel.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(panel.current);
    return () => observer.disconnect();
  }, []);
  const drag = useRef<{ x: number; width: number }>();
  const dirty = editing && draft !== source;
  const drawn = item.kind === 'diagram';
  const previewable = drawn || item.kind === 'page';
  const previewing = previewable && mode === 'preview' && !editing;

  useEffect(() => {
    setDraft(unsavedSource ?? source);
    setEditing(unsavedSource !== undefined && unsavedSource !== source);
    setError('');
  }, [item.key, item.source, savedSource, selected]);

  useEffect(() => {
    let alive = true;
    let id = '';
    setPreviewId(''); setError(''); setPreviewError(''); setDiagram(undefined);
    if (previewing && drawn && source.length > diagramLimit) { setDiagram('large'); return; }
    if (previewing) void (drawn ? window.orbit.previewDiagram(source) : window.orbit.previewCanvas(source)).then(result => {
      if (!result.ok) { if (alive) setPreviewError(result.error || uiText(en.l10n_the_preview_could_not_load)); return; }
      id = result.value;
      if (alive) setPreviewId(id); else void window.orbit.releaseCanvas(id);
    }, (problem: unknown) => {
      if (alive) setPreviewError(problem instanceof Error && problem.message ? problem.message : uiText(en.l10n_the_preview_could_not_load));
    });
    return () => {
      alive = false;
      if (id) void window.orbit.releaseCanvas(id);
    };
  }, [source, previewing, drawn, refresh]);

  // The drawing page reports one fixed word. Without it in time, the page is removed, which also ends its script.
  useEffect(() => {
    if (!drawn || !previewId) return;
    const timer = setTimeout(() => { setDiagram('slow'); setPreviewId(''); void window.orbit.releaseCanvas(previewId); }, diagramWait);
    function report(event: MessageEvent) {
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      const state: unknown = event.data?.orbitDiagram;
      if (state !== 'ready' && state !== 'invalid' && state !== 'large') return;
      clearTimeout(timer);
      setDiagram(state);
    }
    window.addEventListener('message', report);
    return () => { clearTimeout(timer); window.removeEventListener('message', report); };
  }, [drawn, previewId]);

  async function commit() {
    if (saving || !editing) return;
    setSaving(true);
    try {
      if (await saveEdit(draft)) { saveDraft(undefined); setEditing(false); }
      else setError(uiText(en.canvas_changes_not_saved));
    } finally { setSaving(false); }
  }
  function discard() { saveDraft(undefined); setDraft(source); setEditing(false); setError(''); }
  function editorKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault(); event.stopPropagation(); void commit();
    }
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); discard(); }
  }
  const lines = source.split('\n').length;

  return <aside className="canvas-panel" aria-label={uiText(en.canvas)} ref={panelEntry}>
    <div className="canvas-handle" tabIndex={0} role="separator" aria-label={uiText(en.resize_canvas)} aria-orientation="vertical"
      aria-valuenow={width} aria-valuemin={0} aria-valuemax={typeof window === 'undefined' ? 0 : window.innerWidth}
      onPointerDown={event => {
        if (!panel.current || event.button !== 0) return;
        drag.current = { x: event.clientX, width: panel.current.clientWidth };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => { if (drag.current) resize(drag.current.width + drag.current.x - event.clientX); }}
      onPointerUp={() => { if (drag.current) { drag.current = undefined; storeWidth(); } }}
      onPointerCancel={() => { drag.current = undefined; storeWidth(); }}
      onKeyDown={event => {
        if (panel.current && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
          event.preventDefault();
          resize(panel.current.clientWidth + (event.key === 'ArrowLeft' ? 16 : -16)); storeWidth();
        }
      }}/>
    <header className="canvas-header">
      <h2 title={item.fileName}>{item.fileName ?? (item.kind === 'page' ? uiText(en.page) : drawn ? uiText(en.diagram) : item.kind === 'document' ? uiText(en.document) : uiText(en.code))}</h2>
      {versions.length > 1 && <div className="branch-arrows" role="group" aria-label={uiText(en.canvas_versions)}>
        <button type="button" className="icon-plain" disabled={selected === 0 || dirty} onClick={() => change(selected - 1)}
          aria-label={uiText(en.previous_canvas_version)} title={uiText(en.previous_canvas_version)}><Icon name="left" size={14}/></button>
        <span>{uiText(en.v, selected + 1)}</span>
        <button type="button" className="icon-plain" disabled={selected === versions.length - 1 || dirty} onClick={() => change(selected + 1)}
          aria-label={uiText(en.next_canvas_version)} title={uiText(en.next_canvas_version)}><Icon name="right" size={14}/></button>
      </div>}
      <div className="canvas-actions">
        {editing ? <>
          <button className="text-action" type="button" disabled={saving} onClick={discard}>{uiText(en.discard)}</button>
          <button className="text-action canvas-save-edit" type="button" disabled={saving || !dirty} onClick={() => void commit()}>
            {saving ? uiText(en.saving) : uiText(en.save_changes)}
          </button>
        </> : <>
          <button className="text-action" type="button" onClick={() => copy(source)}>{uiText(en.copy)}</button>
          <button className="text-action" type="button" onClick={() => save(source, item.kind === 'document')}>{uiText(en.msg_export)}</button>
          <button className="text-action" type="button" onClick={() => { saveDraft(undefined); setDraft(source); setEditing(true); setMode('code'); }}>{uiText(en.edit)}</button>
          {previewable && <div className="canvas-mode" role="group" aria-label={uiText(en.canvas_view)}>
            <button className="text-action" type="button" aria-pressed={mode === 'code'} onClick={() => setMode('code')}>{uiText(en.code)}</button>
            <button className="text-action" type="button" aria-pressed={mode === 'preview'} onClick={() => setMode('preview')}>{uiText(en.preview)}</button>
          </div>}
          {previewing && <button className="text-action" type="button" onClick={() => setRefresh(value => value + 1)}
            aria-label={uiText(en.refresh_canvas_preview)}>{uiText(en.refresh)}</button>}
        </>}
        <button type="button" className="icon-plain" aria-label={uiText(en.close_canvas)} title={uiText(en.close_canvas)}
          disabled={dirty || saving} onClick={close}><Icon name="close" size={18}/></button>
      </div>
    </header>
    <div className="canvas-meta" role="status">
      <span>{editing ? (dirty ? uiText(en.unsaved_changes) : uiText(en.editing_local_copy)) :
        savedSource !== undefined ? uiText(en.saved_local_copy) : uiText(en.original_response_read_only)}</span>
      <span>{uiText(lines === 1 ? en.line : en.lines, lines.toLocaleString())} · {uiText(source.length === 1 ? en.character : en.characters, source.length.toLocaleString())}</span>
    </div>
    {error && <ErrorNote error={error}/>}
    {editing ? <div className="canvas-editor-wrap">
      <Note className="">{uiText(en.unsaved_changes_stay_in_this_window_when_switching_chats)}</Note>
      <textarea aria-label={uiText(en.edit_artifact_source)} spellCheck={false} value={draft} maxLength={1_000_000}
        onChange={event => { setDraft(event.target.value); saveDraft(event.target.value); }} onKeyDown={editorKey}/>
      <p>{uiText(en.ctrl_s_saves_this_local_version_esc_discards_unsaved)}</p>
    </div> : previewing ? <div className="canvas-preview">
      {(!diagram || diagram === 'ready') && <p>{drawn ? uiText(en.diagram_drawn_offline) : uiText(en.preview_runs_offline_in_a_sandbox_with_no_orbit)}</p>}
      {(drawn ? !diagram : !previewId) && !error && !previewError && <p className="muted" role="status">{drawn ? uiText(en.drawing_the_diagram) : uiText(en.loading_the_preview)}</p>}
      {previewError && <PreviewProblem detail={previewError} retry={() => setRefresh(value => value + 1)}/>}
      {diagram && diagram !== 'ready' ? <DiagramProblem state={diagram} source={source}/>
        : previewId && <iframe ref={frame} title={drawn ? uiText(en.diagram) : uiText(en.canvas_preview)} sandbox="allow-scripts" src={'orbit-preview://' + previewId + '/'}/>}
    </div> : item.kind === 'document'
      ? <div className="canvas-document markdown scroll"><RenderMessage text={source}/></div>
      : <Source source={source} language={item.language}/>}
  </aside>;
}
