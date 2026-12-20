import * as en from './locales/en';
import { message as uiText } from './locale';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { fileExtension, imageExtensions, maxDraftPhotos, maxDraftUploads, uploadSizeMB, uploadTooLarge, unreadableFile,
  type Attachment, type Reply } from '../shared';
import { rememberOpener } from './focus-return';
import { Icon, Mark, OrbitIndicator } from './visuals';
import type { uploadReview } from '../upload-sharing';
import { attachRejectionMessage, pickedFileMessage } from '../friendly-error';

const imageTypes = new Set<string>(imageExtensions);

const PhotoStack = lazy(() => import('./photo-stack'));

export interface UploadRow { key: string; name: string; file?: Attachment; error?: string; source?: File; stage?: 'reading' | 'processing' }

function isImage(file: File) {
  return imageTypes.has(fileExtension(file.name)) || file.type.startsWith('image/');
}

function isPhotoRow(row: UploadRow) {
  return row.file?.kind === 'image' || (row.source && isImage(row.source));
}

/** Preserve drop order and account for pending rows, even across a second drop. */
export function stageUploads(files: readonly File[], existing: readonly UploadRow[]) {
  const live = existing.filter(row => !row.error);
  let photos = live.filter(isPhotoRow).length;
  let documents = live.length - photos;
  return files.map((file): UploadRow => {
    const row = { key: crypto.randomUUID(), name: file.name };
    const limit = isImage(file) ? ++photos > maxDraftPhotos : ++documents > maxDraftUploads;
    if (limit) return { ...row, error: isImage(file)
      ? uiText(en.l10n_0_wasn_t_added_choose_up_to_1_photos, file.name, maxDraftPhotos)
      : attachRejectionMessage(file.name, 'too-many', maxDraftUploads) };
    return { ...row, source: file, stage: 'reading' };
  });
}

export function imageUrl(file: Attachment, thumbnail = false) {
  return 'orbit-file://attachments/' + file.id + (thumbnail ? '.thumb.jpg' : file.mime === 'image/png' ? '.png' : '.jpg');
}

async function normalizeImage(file: File, png: boolean) {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
    const context = canvas.getContext('2d');
    if (!context) throw new Error(unreadableFile(file.name));
    if (!png) {
      context.fillStyle = 'white';
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const image = await canvas.convertToBlob(png ? { type: 'image/png' } : { type: 'image/jpeg', quality: .9 });
    return new Uint8Array(await image.arrayBuffer());
  } finally { bitmap.close(); }
}

/** Dropped items known to be folders. Linux and macOS can report a folder as a 4096-byte file. */
const droppedFolders = new WeakSet<File>();

type DropItem = { kind: string; webkitGetAsEntry?: () => { isDirectory?: boolean } | null };

/**
 * Notes which dropped files are folders. Call it during the drop event, since the entries can't be
 * read after it ends. Items that are files line up with the dropped files in order.
 */
export function markDroppedFolders(items: ArrayLike<DropItem> | null | undefined, files: readonly File[]) {
  if (!items) return;
  const entries = Array.from(items).filter(item => item.kind === 'file');
  entries.forEach((item, index) => {
    let folder = false;
    try { folder = Boolean(item.webkitGetAsEntry?.()?.isDirectory); } catch { folder = false; }
    if (folder && files[index]) droppedFolders.add(files[index]);
  });
}

export async function prepareUpload(file: File) {
  if (droppedFolders.has(file)) throw new Error(attachRejectionMessage(file.name, 'folder'));
  if (!file.size) {
    // A dropped folder shows up as an empty file that can't be read.
    const readable = await file.arrayBuffer().then(() => true, () => false);
    throw new Error(attachRejectionMessage(file.name, readable ? 'empty' : 'folder'));
  }
  const extension = fileExtension(file.name);
  const kind = isImage(file) ? 'image'
    : extension === 'pdf' ? 'pdf' : extension === 'docx' ? 'docx' : 'text';
  if (file.size > uploadSizeMB[kind] * 1024 * 1024) throw new Error(uploadTooLarge(file.name, kind));
  const image = kind === 'image';
  const bytes = image ? await normalizeImage(file, extension === 'png' || file.type === 'image/png').catch(() => {
    throw new Error(unreadableFile(file.name));
  }) : new Uint8Array(await file.arrayBuffer().catch((error: unknown) => {
    // A folder that slipped past the drop check has no type or extension and can't be read.
    if (!file.type && !extension) throw new Error(attachRejectionMessage(file.name, 'folder'));
    throw error;
  }));
  return { bytes, image };
}

export function useUploads() {
  const [rows, setRows] = useState<UploadRow[]>([]);
  const values = useRef<UploadRow[]>([]);
  function publish(next: UploadRow[]) {
    values.current = next;
    setRows(next);
  }
  function update(key: string, changes: Partial<UploadRow>) {
    publish(values.current.map(item => item.key === key ? { ...item, ...changes } : item));
  }
  // One decoder across drops, paste and retries. Removed rows are skipped before decoding.
  const queue = useRef(Promise.resolve());
  function enqueue(rows: UploadRow[], threadId?: string) {
    return queue.current = queue.current.then(async () => {
      for (const row of rows) {
        if (row.source && values.current.some(item => item.key === row.key)) await addOne(row.source, row, threadId);
      }
    });
  }
  function removeMany(keys: string[]) {
    const selected = new Set(keys);
    const removed = values.current.filter(item => selected.has(item.key));
    publish(values.current.filter(item => !selected.has(item.key)));
    // Reclaim the draft allocation before the next drop. A disconnected window must not stall the queue.
    queue.current = queue.current.then(async () => {
      for (const row of removed) if (row.file) await window.orbit.removeUpload(row.file.id).catch(() => {});
    });
  }
  const remove = (key: string) => removeMany([key]);
  function clear(cancel: boolean) {
    if (cancel) removeMany(values.current.map(row => row.key));
    else publish([]);
  }
  async function addOne(file: File, row: UploadRow, threadId?: string) {
    try {
      const { bytes, image } = await prepareUpload(file);
      if (!values.current.some(item => item.key === row.key)) return;
      update(row.key, { stage: 'processing' });
      const result: Reply<Attachment> = image ? await window.orbit.addImage(file.name, bytes, threadId)
        : await window.orbit.addFile(file.name, bytes, threadId);
      if (!result.ok) throw new Error(result.error);
      if (!values.current.some(item => item.key === row.key)) {
        await window.orbit.removeUpload(result.value.id);
        return;
      }
      update(row.key, { file: result.value, source: undefined, stage: undefined, error: undefined });
    } catch (error) {
      if (values.current.some(item => item.key === row.key))
        update(row.key, { error: pickedFileMessage(error, file.name) ?? (error instanceof Error ? error.message : unreadableFile(file.name)), stage: undefined });
    }
  }
  async function add(files: readonly File[], threadId?: string) {
    const entries = stageUploads(files, values.current);
    publish([...values.current, ...entries]);
    await enqueue(entries, threadId);
  }
  async function retry(key: string, threadId?: string) {
    const row = values.current.find(item => item.key === key);
    if (!row?.error || !row.source) return;
    update(key, { error: undefined, file: undefined, stage: 'reading' });
    await enqueue([row], threadId);
  }
  return { rows, add, remove, removeMany, retry, clear,
    reading: rows.some(row => !row.file && !row.error),
    files: rows.flatMap(row => row.file ? [row.file] : []),
  };
}

function shortName(name: string) {
  return name.length > 26 ? name.slice(0, 16) + '...' + name.slice(-7) : name;
}

function fileType(name: string, file?: Attachment) {
  const extension = fileExtension(name);
  if (file?.kind === 'pdf' || extension === 'pdf') return 'PDF';
  if (file?.kind === 'docx' || extension === 'docx') return uiText(en.l10n_word);
  if (extension === 'csv' || extension === 'tsv') return uiText(en.l10n_sheet);
  return uiText(en.l10n_text);
}

export function sizeLabel(size: number) {
  return size >= 1024 * 1024 ? (size / (1024 * 1024)).toFixed(1) + ' MB' : Math.max(1, Math.round(size / 1024)) + ' KB';
}

export function AttachmentList({ rows, remove, removeMany, retry, open, sent = false, firstPhoto }: {
  firstPhoto?: number; rows: UploadRow[]; removeMany?: (keys: string[]) => void; remove?: (key: string) => void; retry?: (key: string) => void; open: (file: Attachment) => void; sent?: boolean;
}) {
  if (!rows.length) return null;
  const single = sent && rows.length === 1;
  const photos = sent || removeMany ? rows.filter(row => !row.error && isPhotoRow(row)) : [];
  const failures = rows.filter(row => row.error);
  const stack = photos.length > 1;
  const chips = stack ? rows.filter(row => row.error || !isPhotoRow(row)) : rows;
  return <div className={'upload-list' + (sent ? ' sent-uploads' : '')}>
    {stack && <Suspense fallback={<span role="status">{uiText(en.photos_42ef83, photos.length)}</span>}>
      <PhotoStack photos={photos} firstPhoto={firstPhoto} open={open} remove={removeMany} documents={rows.length - photos.length - failures.length}/>
    </Suspense>}
    {removeMany && failures.length > 1 && <button type="button" className="secondary"
      onClick={() => removeMany(failures.map(row => row.key))}>{uiText(en.remove_failed_files, failures.length)}</button>}
    {chips.map(({ key, name, file, error, source, stage }) => {
      const kind = fileType(name, file);
      const summary = file?.pages ? (file.pages === 1 ? uiText(en.l10n_0_1_page, kind) : uiText(en.l10n_0_1_pages, kind, file.pages))
        : file ? kind + ' · ' + sizeLabel(file.size) : '';
      const detail = file?.kind === 'pdf' && file.truncated && file.pages
        ? uiText(en.l10n_only_the_first_0_pages_of_1_were_added, file.pages, name) : summary;
      return <div className={'upload-item' + (file?.kind === 'image' ? ' upload-image' : '') + (single ? ' single-upload' : '')} key={key}>
        {file?.kind === 'image' ? <button type="button" className="thumbnail-button"
          title={firstPhoto ? uiText(en.l10n_photo_0_1, firstPhoto, name) : name}
          aria-label={firstPhoto ? uiText(en.l10n_view_photo_0_1, firstPhoto, name) : uiText(en.l10n_view_0, name)} onClick={() => open(file)}>
          <img src={imageUrl(file, !single)} alt={name} width={file.width} height={file.height}/>
        </button> : <button type="button" className={'upload-chip' + (error ? ' upload-error' : '')}
          title={error || name} disabled={!file} onClick={() => file && open(file)}>
          <span className="upload-tile" data-type={kind}>{!file && !error ? <OrbitIndicator size={16}/> : kind}</span>
          <span className="upload-info"><strong><span aria-hidden="true">{shortName(name)}</span><span className="visually-hidden">{name}</span></strong>
            <small>{error ?? (file ? detail : stage === 'processing' ? uiText(en.extracting_file) : uiText(en.preparing_file))}</small></span>
        </button>}
        {error && source && retry && <button type="button" className="retry-upload" aria-label={uiText(en.retry_file, name)}
          title={uiText(en.retry_file, name)} onClick={() => retry(key)}>{uiText(en.retry)}</button>}
        {remove && <button type="button" className="remove-upload" aria-label={uiText(en.flow_copy_27, name)} title={uiText(en.flow_copy_27, name)}
          onClick={() => remove(key)}><Icon name="close" size={12}/></button>}
      </div>;
    })}
  </div>;
}

export function UploadReview({ review, confirmed, change }: {
  review: NonNullable<ReturnType<typeof uploadReview>>; confirmed: boolean; change: (value?: string) => void;
}) {
  if (!review.confirmation) return <p className="upload-review" role="status">{review.note}</p>;
  return <label className="upload-review">
    <input type="checkbox" checked={confirmed} onChange={event => change(event.target.checked ? review.confirmation : undefined)}/>
    <span>{review.note}</span>
  </label>;
}

export function SentAttachments({ files, open, firstPhoto }: { firstPhoto?: number; files: Attachment[]; open: (file: Attachment) => void }) {
  return <AttachmentList rows={files.map(file => ({ key: file.id, name: file.name, file }))} firstPhoto={firstPhoto} open={open} sent/>;
}

export function DropOverlay() {
  return <div className="drop-scrim" aria-hidden="true"><div><div className="drop-instructions">
    <Mark size={36}/><strong>{uiText(en.drop_files_here)}</strong>
    <span>{uiText(en.prepare_up_to_photos_send_up_to_files_and, maxDraftPhotos, maxDraftUploads)}</span>
  </div></div></div>;
}

export function ImageViewer({ file, close, save }: { file: Attachment; close: () => void; save: () => void }) {
  const [missing, setMissing] = useState(false);
  const dismiss = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const restore = rememberOpener();
    dismiss.current?.focus();
    return restore;
  }, []);
  return <div className="image-viewer overlay" onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <section role="dialog" aria-modal="true" aria-label={file.name}>
      {missing ? <p role="status">{uiText(en.this_photo_is_no_longer_available_on_this_pc)}</p>
        : <img src={imageUrl(file)} alt={file.name} onError={() => setMissing(true)}/>}
      <div><small>{file.width && file.height ? file.width + ' × ' + file.height + ' · ' : ''}{sizeLabel(file.size)}</small>
        <button className="secondary" type="button" onClick={save} disabled={missing}>{uiText(en.save)}</button>
        <button ref={dismiss} className="icon-plain" type="button" aria-label={uiText(en.close_image)} title={uiText(en.close_image)} onClick={close}><Icon name="close" size={16}/></button></div>
    </section>
  </div>;
}
