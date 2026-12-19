import * as en from './locales/en';
import { message as uiText } from './locale';
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { AppData, HistoryPreview } from '../shared';
import { ErrorNote } from './error-note';
import { Icon } from './visuals';

const number = (n: number, noun: string) => n.toLocaleString() + ' ' + noun + (n === 1 ? '' : 's');

export function HistoryPicker({ blocked, busy, update, open }: {
  blocked: boolean; busy: (pending: boolean) => void; update: Dispatch<SetStateAction<AppData>>; open?: (id: string) => void;
}) {
  const [preview, setPreview] = useState<HistoryPreview>();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [latest, setLatest] = useState<string>();
  const request = useRef<string>();
  const chooseButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);

  function release() {
    if (request.current) void window.orbit.cancelHistory(request.current).catch(() => undefined);
    request.current = undefined;
  }
  useEffect(() => release, []);
  function finish(message: string, problem = '') {
    request.current = undefined;
    setPreview(undefined); setSaving(false); setNotice(message); setError(problem); busy(false);
    requestAnimationFrame(() => chooseButton.current?.focus());
  }
  function cancel() {
    if (!request.current || saving) return;
    release();
    finish('Nothing was imported.');
  }
  async function choose() {
    if (blocked || request.current) return;
    const id = request.current = crypto.randomUUID();
    busy(true); setPreview(undefined); setLatest(undefined); setError(''); setNotice('Reading on this PC…');
    requestAnimationFrame(() => cancelButton.current?.focus());
    const result = await window.orbit.chooseHistory(id)
      .catch(() => ({ ok: false as const, error: 'The file didn’t open. Choose it again.' }));
    if (id !== request.current) return;
    if (!result.ok) { finish('', result.error); return; }
    if (!result.value) { finish(''); return; }
    if (!result.value.token) finish('No new chats.');
    else setNotice('');
    setPreview(result.value);
  }
  async function save() {
    if (!preview?.token || saving) return;
    setSaving(true); setNotice('Saving chats…');
    const result = await window.orbit.confirmHistory(preview.token)
      .catch(() => ({ ok: false as const, error: 'Check your history before trying again. Orbit couldn’t confirm the save.' }));
    if (!result.ok) { finish('', result.error); return; }
    // Keep any other chat or setting that changed while the save was in progress.
    update(current => {
      const ids = new Set(current.threads.map(item => item.id));
      return { ...current, threads: [...current.threads, ...result.value.filter(item => !ids.has(item.id))] };
    });
    setLatest(result.value.find(chat => !chat.archived)?.id);
    const archived = result.value.some(chat => chat.archived);
    finish('Imported ' + number(result.value.length, 'chat') + '.' + (archived ? ' Archived chats are in Settings.' : ''));
  }

  return <details className="setting-card library-import history-picker" onToggle={event => {
    if (!event.currentTarget.open) cancel();
  }} onKeyDown={event => {
    if (event.key === 'Escape' && request.current) { event.preventDefault(); event.stopPropagation(); cancel(); }
  }}>
    <summary>{uiText(en.import_chatgpt_history)}</summary>
    <div className="section-label"><span className="section-icon"><Icon name="file"/></span>
      <div><h2>{uiText(en.bring_your_chats_to_this_pc)}</h2>
        <p>{uiText(en.extract_your_export_then_choose_conversations_json_or_one)}</p>
      </div>
    </div>
    <div role="status">
      {notice && <p>{notice}</p>}
      {preview && <p id="history-counts">{number(preview.count, 'new chat')} · {number(preview.messages, 'message')} · {number(preview.duplicates, 'duplicate')} · {preview.skipped.toLocaleString()}{uiText(en.skipped)}{preview.latest ? ' · Latest: ' + new Date(preview.latest).toLocaleDateString() : ''}</p>}
      {!!preview?.skipped && <p>{uiText(en.some_chats_had_no_visible_text_or_no_clear)}</p>}
    </div>
    {error && <ErrorNote error={error}/>}
    <div className="form-actions">
      {request.current ? <>
        <button type="button" className="secondary" ref={cancelButton} disabled={saving} onClick={cancel}>{uiText(en.cancel)}</button>
        {preview?.token && <button type="button" className="primary" aria-describedby="history-counts" disabled={saving}
          onClick={() => void save()}>{uiText(en.msg_import)}{number(preview.count, 'chat')}</button>}
      </> : <>
        <button type="button" className="secondary" disabled={blocked} ref={chooseButton} onClick={() => void choose()}>{uiText(en.choose_json_file)}</button>
        {latest && open && <button type="button" className="primary" onClick={() => open(latest)}>{uiText(en.open_latest_chat)}</button>}
      </>}
    </div>
  </details>;
}
