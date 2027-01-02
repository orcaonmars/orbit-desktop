import * as en from './locales/en';
import { interfaceLanguage, message as uiText, translatedHistoryIssue } from './locale';
import { Note } from './text';
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { AppData, HistoryImportFailure, HistoryPreview } from '../shared';
import { ErrorNote } from './error-note';

const counts = {
  'new chat': [en.review_copy_41, en.review_copy_42],
  'message': [en.review_copy_43, en.review_copy_44],
  'duplicate': [en.review_copy_45, en.review_copy_46],
  'chat': [en.review_copy_47, en.review_copy_48],
} as const;
const number = (n: number, noun: keyof typeof counts) => uiText(counts[noun][n === 1 ? 0 : 1], n.toLocaleString(interfaceLanguage()));

export function HistoryPicker({ blocked, busy, update, open }: {
  blocked: boolean; busy: (pending: boolean) => void; update: Dispatch<SetStateAction<AppData>>; open?: (id: string) => void;
}) {
  const [preview, setPreview] = useState<HistoryPreview>();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState<HistoryImportFailure>();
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
  function finish(message: string, problem?: HistoryImportFailure) {
    request.current = undefined;
    setPreview(undefined); setSaving(false); setNotice(message); setError(problem); busy(false);
    requestAnimationFrame(() => chooseButton.current?.focus());
  }
  function cancel() {
    if (!request.current || saving) return;
    release();
    finish(uiText(en.review_copy_50));
  }
  async function choose() {
    if (blocked || request.current) return;
    const id = request.current = crypto.randomUUID();
    busy(true); setPreview(undefined); setLatest(undefined); setError(undefined); setNotice(uiText(en.review_copy_51));
    requestAnimationFrame(() => cancelButton.current?.focus());
    const result = await window.orbit.chooseHistory(id)
      .catch(() => ({ ok: false as const, error: uiText(en.review_copy_52) }));
    if (id !== request.current) return;
    if (!result.ok) { finish('', result); return; }
    if (!result.value) { finish(''); return; }
    if (!result.value.token) finish(uiText(en.review_copy_53));
    else setNotice('');
    setPreview(result.value);
  }
  async function save() {
    if (!preview?.token || saving) return;
    setSaving(true); setNotice(uiText(en.review_copy_54));
    const result = await window.orbit.confirmHistory(preview.token)
      .catch(() => ({ ok: false as const, error: uiText(en.review_copy_55) }));
    if (!result.ok) { finish('', result); return; }
    // Keep any other chat or setting that changed while the save was in progress.
    update(current => {
      const ids = new Set(current.threads.map(item => item.id));
      return { ...current, threads: [...current.threads, ...result.value.filter(item => !ids.has(item.id))] };
    });
    setLatest(result.value.find(chat => !chat.archived)?.id);
    const archived = result.value.some(chat => chat.archived);
    finish(uiText(en.review_copy_56, number(result.value.length, 'chat')) + (archived ? ' ' + uiText(en.review_copy_57) : ''));
  }

  return <details className="setting-card library-import history-picker" onToggle={event => {
    if (!event.currentTarget.open) cancel();
  }} onKeyDown={event => {
    if (event.key === 'Escape' && request.current) { event.preventDefault(); event.stopPropagation(); cancel(); }
  }}>
    <summary>{uiText(en.import_chatgpt_or_claude_chats)}</summary>
    <div className="section-label">
      <div><h2>{uiText(en.bring_your_chats_to_this_pc)}</h2>
        <Note className="">{uiText(en.choose_the_zip_you_downloaded_from_chatgpt_or_claude)}</Note>
      </div>
    </div>
    <div role="status">
      {notice && <p>{notice}</p>}
      {preview && <p id="history-counts">{number(preview.count, 'new chat')} · {number(preview.messages, 'message')} · {number(preview.duplicates, 'duplicate')} · {uiText(en.skipped, preview.skipped.toLocaleString())}{preview.latest ? ' · ' + uiText(en.review_copy_49, new Date(preview.latest).toLocaleDateString(interfaceLanguage())) : ''}</p>}
      {!!preview?.older && <p>{uiText(preview.older === 1 ? en.older_chat_doesnt_fit : en.older_chats_dont_fit, preview.older.toLocaleString(interfaceLanguage()))}</p>}
      {!!preview?.skipped && <p>{uiText(en.some_chats_had_no_visible_text_or_no_clear)}</p>}
    </div>
    {error?.error && <ErrorNote error={translatedHistoryIssue(error)}/>}
    <div className="form-actions">
      {request.current ? <>
        <button type="button" className="secondary" ref={cancelButton} disabled={saving} onClick={cancel}>{uiText(en.cancel)}</button>
        {preview?.token && <button type="button" className="primary" aria-describedby="history-counts" disabled={saving}
          onClick={() => void save()}>{uiText(en.msg_import, number(preview.count, 'chat'))}</button>}
      </> : <>
        <button type="button" className="secondary" disabled={blocked} ref={chooseButton} onClick={() => void choose()}>{uiText(en.choose_export)}</button>
        {latest && open && <button type="button" className="primary" onClick={() => open(latest)}>{uiText(en.open_latest_chat)}</button>}
      </>}
    </div>
  </details>;
}
