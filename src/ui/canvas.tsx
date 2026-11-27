import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Icon, RenderMessage } from './visuals';
import { Syntax } from './syntax';
import type { CanvasItem } from './canvas-content';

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
  const [editing, setEditing] = useState(unsavedSource !== undefined && unsavedSource !== source);
  const [draft, setDraft] = useState(unsavedSource ?? source);
  const [saving, setSaving] = useState(false);
  const panel = useRef<HTMLElement>(null);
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
    setPreviewId(''); setError('');
    if (previewing) void window.orbit.previewCanvas(source).then(result => {
      if (!result.ok) { if (alive) setError(result.error); return; }
      id = result.value;
      if (alive) setPreviewId(id); else void window.orbit.releaseCanvas(id);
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

  return <aside className="canvas-panel" aria-label="Canvas" ref={panel}>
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
      {versions.length > 1 && <div className="branch-arrows">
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
      <span>{lines.toLocaleString()} lines · {source.length.toLocaleString()} characters</span>
    </div>
    {error && <div className="error" role="alert">{error}</div>}
    {editing ? <div className="canvas-editor-wrap">
      <p>Unsaved changes stay in this window when switching chats. Save to keep them after restart. The original answer and workspace are unchanged.</p>
      <textarea aria-label="Edit artifact source" spellCheck={false} value={draft} maxLength={1_000_000}
        onChange={event => { setDraft(event.target.value); saveDraft(event.target.value); }} onKeyDown={editorKey}/>
      <p>Ctrl+S saves this local version. Esc discards unsaved changes.</p>
    </div> : previewing ? <div className="canvas-preview">
      <p>Preview runs offline in a sandbox with no Orbit access.</p>
      {previewId && <iframe title="Canvas preview" sandbox="allow-scripts" src={'orbit-preview://' + previewId + '/'}/>}
    </div> : item.kind === 'document'
      ? <div className="canvas-document markdown scroll"><RenderMessage text={source}/></div>
      : <div className="canvas-source scroll" tabIndex={0} aria-label="Code">
        <pre className="canvas-numbers" aria-hidden="true">{source.split('\n').map((_line, index) => index + 1).join('\n')}</pre>
        <pre><code><Syntax code={source} language={item.language}/></code></pre>
      </div>}
  </aside>;
}
