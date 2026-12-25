import * as en from './locales/en';
import { message as uiText } from './locale';
import { Note } from './text';
import { keyHint } from './shortcuts';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Icon, RenderMessage } from './visuals';
import { usePanelEntry } from './use-message-entry';
import { ErrorNote } from './error-note';
import { isDrawing, type CanvasItem } from './canvas-content';
import { SaveAs } from './document-reply';
import { Drawing, PreviewProblem, Source } from './drawing';

export function Canvas({ versions, selected, change, close, copy, save, make, resize, storeWidth, savedSource, saveEdit, unsavedSource, saveDraft }: {
  versions: CanvasItem[]; selected: number; change: (index: number) => void; close: () => void;
  copy: (text: string) => void; save: (text: string, document: boolean) => void;
  make?: (text: string, format: 'pdf' | 'docx', title?: string) => void;
  resize: (width: number) => void; storeWidth: () => void;
  savedSource?: string; saveEdit: (source: string) => Promise<boolean>;
  unsavedSource?: string; saveDraft: (source: string | undefined) => void;
}) {
  const item = versions[selected];
  const source = savedSource ?? item.source;
  const [mode, setMode] = useState<'code' | 'preview'>(isDrawing(item.kind) ? 'preview' : 'code');
  const [previewId, setPreviewId] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState('');
  const [previewError, setPreviewError] = useState('');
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
  const drawn = isDrawing(item.kind);
  const chart = item.kind === 'chart';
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
    setPreviewId(''); setError(''); setPreviewError('');
    if (previewing && !drawn) void window.orbit.previewCanvas(source).then(result => {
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
      <h2 title={item.fileName}>{item.fileName ?? (item.kind === 'page' ? uiText(en.page) : chart ? uiText(en.chart) : drawn ? uiText(en.diagram) : item.kind === 'document' ? uiText(en.document) : uiText(en.code))}</h2>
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
          <button className="primary" type="button" disabled={saving || !dirty} onClick={() => void commit()}>
            {saving ? uiText(en.saving) : uiText(en.save_changes)}
          </button>
        </> : <>
          <button className="text-action" type="button" onClick={() => copy(source)}>{uiText(en.copy)}</button>
          {item.kind === 'document' && make ? <details className="message-menu" onClick={event => {
            if ((event.target as Element).closest('.flyout button')) event.currentTarget.open = false;
          }}>
            <summary className="text-action">{uiText(en.msg_export)}<Icon name="down" size={14}/></summary>
            <div className="flyout">
              <SaveAs save={format => make(source, format, item.fileName)}/>
              <button type="button" onClick={() => save(source, true)}>{uiText(en.save_as, 'Markdown')}</button>
            </div>
          </details> : <button className="text-action" type="button" onClick={() => save(source, item.kind === 'document')}>{uiText(en.msg_export)}</button>}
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
      <p>{keyHint(uiText(en.ctrl_s_saves_this_local_version_esc_discards_unsaved))}</p>
    </div> : previewing ? !drawn && <div className="canvas-preview">
      <p>{uiText(en.preview_runs_offline_in_a_sandbox_with_no_orbit)}</p>
      {!previewId && !error && !previewError && <p className="muted" role="status">{uiText(en.loading_the_preview)}</p>}
      {previewError && <PreviewProblem detail={previewError} retry={() => setRefresh(value => value + 1)}/>}
      {previewId && <iframe title={uiText(en.canvas_preview)} sandbox="allow-scripts" src={'orbit-preview://' + previewId + '/'}/>}
    </div> : item.kind === 'document'
      ? <div className="canvas-document markdown scroll"><RenderMessage text={source}/></div>
      : <Source source={source} language={item.language}/>}
    {/* A drawing stays while its text is read or edited, so the last one that worked is there if the new text fails. */}
    {isDrawing(item.kind) && <div className={previewing ? 'canvas-preview' : 'canvas-preview away'} aria-hidden={!previewing || undefined}
      ref={item => { if (item) item.inert = !previewing; }}>
      <p>{uiText(chart ? en.chart_drawn_offline : en.diagram_drawn_offline)}</p>
      <Drawing source={source} language={item.language} kind={item.kind} refresh={refresh}/>
    </div>}
  </aside>;
}
