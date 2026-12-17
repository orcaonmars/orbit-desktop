import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Icon, RenderMessage } from './visuals';
import { Syntax } from './syntax';
import { usePanelEntry } from './use-message-entry';
import { ErrorNote } from './error-note';
import { previewErrorMessage } from '../friendly-error';
import type { CanvasItem } from './canvas-content';

/** Shown in place of a canvas preview that couldn't load, with Retry when the preview can be loaded again. */
export function PreviewProblem({ detail, retry }: { detail?: string; retry?: () => void }) {
  return <div className="canvas-preview-problem" role="alert">
    <p title={detail}>{previewErrorMessage(Boolean(retry))}</p>
    {retry && <button type="button" className="secondary" onClick={retry}>Retry</button>}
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
  const [mode, setMode] = useState<'code' | 'preview'>('code');
  const [previewId, setPreviewId] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState('');
  const [previewError, setPreviewError] = useState('');
  const [editing, setEditing] = useState(unsavedSource !== undefined && unsavedSource !== source);
  const [draft, setDraft] = useState(unsavedSource ?? source);
  const [saving, setSaving] = useState(false);
  const panel = useRef<HTMLElement | null>(null);
  const panelEntry = usePanelEntry(panel);
  const drag = useRef<{ x: number; width: number }>();
  const dirty = editing && draft !== source;
  const previewing = item.kind === 'page' && mode === 'preview' && !editing;

  useEffect(() => {
    setDraft(unsavedSource ?? source);
    setEditing(unsavedSource !== undefined && unsavedSource !== source);
    setError('');
  }, [item.key, item.source, savedSource, selected]);

  useEffect(() => {
    let alive = true;
    let id = '';
    setPreviewId(''); setError(''); setPreviewError('');
    if (previewing) void window.orbit.previewCanvas(source).then(result => {
      if (!result.ok) { if (alive) setPreviewError(result.error || 'The preview could not load.'); return; }
      id = result.value;
      if (alive) setPreviewId(id); else void window.orbit.releaseCanvas(id);
    }, (problem: unknown) => {
      if (alive) setPreviewError(problem instanceof Error && problem.message ? problem.message : 'The preview could not load.');
    });
    return () => {
      alive = false;
      if (id) void window.orbit.releaseCanvas(id);
    };
  }, [source, previewing, refresh]);

  async function commit() {
    if (saving || !editing) return;
    setSaving(true);
    try {
      if (await saveEdit(draft)) { saveDraft(undefined); setEditing(false); }
      else setError('Changes were not saved. You can try again or discard them.');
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

  return <aside className="canvas-panel" aria-label="Canvas" ref={panelEntry}>
    <div className="canvas-handle" tabIndex={0} role="separator" aria-label="Resize canvas" aria-orientation="vertical"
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
      <h2 title={item.fileName}>{item.fileName ?? (item.kind === 'page' ? 'Page' : item.kind === 'document' ? 'Document' : 'Code')}</h2>
      {versions.length > 1 && <div className="branch-arrows" role="group" aria-label="Canvas versions">
        <button type="button" className="icon-plain" disabled={selected === 0 || dirty} onClick={() => change(selected - 1)}
          aria-label="Previous canvas version" title="Previous canvas version"><Icon name="left" size={14}/></button>
        <span>v{selected + 1}</span>
        <button type="button" className="icon-plain" disabled={selected === versions.length - 1 || dirty} onClick={() => change(selected + 1)}
          aria-label="Next canvas version" title="Next canvas version"><Icon name="right" size={14}/></button>
      </div>}
      <div className="canvas-actions">
        {editing ? <>
          <button className="text-action" type="button" disabled={saving} onClick={discard}>Discard</button>
          <button className="text-action canvas-save-edit" type="button" disabled={saving || !dirty} onClick={() => void commit()}>
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </> : <>
          <button className="text-action" type="button" onClick={() => copy(source)}>Copy</button>
          <button className="text-action" type="button" onClick={() => save(source, item.kind === 'document')}>Export</button>
          <button className="text-action" type="button" onClick={() => { saveDraft(undefined); setDraft(source); setEditing(true); setMode('code'); }}>Edit</button>
          {item.kind === 'page' && <div className="canvas-mode" role="group" aria-label="Canvas view">
            <button className="text-action" type="button" aria-pressed={mode === 'code'} onClick={() => setMode('code')}>Code</button>
            <button className="text-action" type="button" aria-pressed={mode === 'preview'} onClick={() => setMode('preview')}>Preview</button>
          </div>}
          {previewing && <button className="text-action" type="button" onClick={() => setRefresh(value => value + 1)}
            aria-label="Refresh canvas preview">Refresh</button>}
        </>}
        <button type="button" className="icon-plain" aria-label="Close canvas" title="Close canvas"
          disabled={dirty || saving} onClick={close}><Icon name="close" size={18}/></button>
      </div>
    </header>
    <div className="canvas-meta" role="status">
      <span>{editing ? (dirty ? 'Unsaved changes' : 'Editing local copy') :
        savedSource !== undefined ? 'Saved local copy' : 'Original response · read only'}</span>
      <span>{lines.toLocaleString()} {lines === 1 ? 'line' : 'lines'} · {source.length.toLocaleString()} {source.length === 1 ? 'character' : 'characters'}</span>
    </div>
    {error && <ErrorNote error={error}/>}
    {editing ? <div className="canvas-editor-wrap">
      <p>Unsaved changes stay in this window when switching chats. Save to keep them after restart. The original answer and workspace are unchanged.</p>
      <textarea aria-label="Edit artifact source" spellCheck={false} value={draft} maxLength={1_000_000}
        onChange={event => { setDraft(event.target.value); saveDraft(event.target.value); }} onKeyDown={editorKey}/>
      <p>Ctrl+S saves this local version. Esc discards unsaved changes.</p>
    </div> : previewing ? <div className="canvas-preview">
      <p>Preview runs offline in a sandbox with no Orbit access.</p>
      {!previewId && !error && !previewError && <p className="muted" role="status">Loading the preview…</p>}
      {previewError && <PreviewProblem detail={previewError} retry={() => setRefresh(value => value + 1)}/>}
      {previewId && <iframe title="Canvas preview" sandbox="allow-scripts" src={'orbit-preview://' + previewId + '/'}/>}
    </div> : item.kind === 'document'
      ? <div className="canvas-document markdown scroll"><RenderMessage text={source}/></div>
      : <div className="canvas-source scroll" tabIndex={0} role="region" aria-label="Code">
        <pre className="canvas-numbers" aria-hidden="true">{source.split('\n').map((_line, index) => index + 1).join('\n')}</pre>
        <pre><code><Syntax code={source} language={item.language}/></code></pre>
      </div>}
  </aside>;
}
