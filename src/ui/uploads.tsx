import { useRef, useState } from 'react';
import { fileExtension, imageExtensions, maxDraftUploads, uploadSizeMB, uploadTooLarge, unreadableFile,
  type Attachment, type Reply } from '../shared';
import { Icon, Mark, OrbitIndicator } from './visuals';

const imageTypes = new Set<string>(imageExtensions);

interface UploadRow { key: string; name: string; file?: Attachment; error?: string; source?: File; stage?: 'reading' | 'processing' }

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

export async function prepareUpload(file: File) {
  const extension = fileExtension(file.name);
  const kind = imageTypes.has(extension) || file.type.startsWith('image/') ? 'image'
    : extension === 'pdf' ? 'pdf' : extension === 'docx' ? 'docx' : 'text';
  if (file.size > uploadSizeMB[kind] * 1024 * 1024) throw new Error(uploadTooLarge(file.name, kind));
  const image = kind === 'image';
  const bytes = image ? await normalizeImage(file, extension === 'png' || file.type === 'image/png').catch(() => {
    throw new Error(unreadableFile(file.name));
  }) : new Uint8Array(await file.arrayBuffer());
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
  async function remove(key: string) {
    const file = values.current.find(item => item.key === key)?.file;
    publish(values.current.filter(item => item.key !== key));
    if (file) await window.orbit.removeUpload(file.id);
  }
  function clear(cancel: boolean) {
    const existing = values.current;
    publish([]);
    if (cancel) for (const row of existing) if (row.file) void window.orbit.removeUpload(row.file.id);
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
        update(row.key, { error: error instanceof Error ? error.message : unreadableFile(file.name), stage: undefined });
    }
  }
  async function add(files: readonly File[], threadId?: string) {
    const slots = Math.max(0, maxDraftUploads - values.current.filter(row => !row.error).length);
    const accepted = files.slice(0, slots);
    const entries: UploadRow[] = accepted.map(file => ({ key: crypto.randomUUID(), name: file.name, source: file, stage: 'reading' }));
    const rejected = files.length > accepted.length ? [{
      key: crypto.randomUUID(), name: files[accepted.length].name, error: 'You can add up to 10 files to one message.',
    }] : [];
    publish([...values.current, ...entries, ...rejected]);
    for (const [index, entry] of entries.entries()) {
      if (values.current.some(item => item.key === entry.key)) await addOne(accepted[index], entry, threadId);
    }
  }
  async function retry(key: string, threadId?: string) {
    const row = values.current.find(item => item.key === key);
    if (!row?.error || !row.source) return;
    update(key, { error: undefined, file: undefined, stage: 'reading' });
    await addOne(row.source, row, threadId);
  }
  return { rows, add, remove, retry, clear,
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
  if (file?.kind === 'docx' || extension === 'docx') return 'Word';
  if (extension === 'csv' || extension === 'tsv') return 'Sheet';
  return 'Text';
}

function sizeLabel(size: number) {
  return size >= 1024 * 1024 ? (size / (1024 * 1024)).toFixed(1) + ' MB' : Math.max(1, Math.round(size / 1024)) + ' KB';
}

export function AttachmentList({ rows, remove, retry, open, sent = false }: {
  rows: UploadRow[]; remove?: (key: string) => void; retry?: (key: string) => void; open: (file: Attachment) => void; sent?: boolean;
}) {
  if (!rows.length) return null;
  const single = sent && rows.length === 1;
  return <div className={'upload-list' + (sent ? ' sent-uploads' : '')}>
    {rows.map(({ key, name, file, error, source, stage }) => {
      const kind = fileType(name, file);
      const summary = file?.pages ? kind + ' · ' + file.pages + (file.pages === 1 ? ' page' : ' pages')
        : file ? kind + ' · ' + sizeLabel(file.size) : '';
      const detail = file?.kind === 'pdf' && file.truncated && file.pages
        ? 'Only the first ' + file.pages + ' pages of ' + name + ' were added.' : summary;
      return <div className={'upload-item' + (file?.kind === 'image' ? ' upload-image' : '') + (single ? ' single-upload' : '')} key={key}>
        {file?.kind === 'image' ? <button type="button" className="thumbnail-button" title={name}
          aria-label={'View ' + name} onClick={() => open(file)}>
          <img src={imageUrl(file, !single)} alt={name} width={file.width} height={file.height}/>
        </button> : <button type="button" className={'upload-chip' + (error ? ' upload-error' : '')}
          title={error || name} disabled={!file} onClick={() => file && open(file)}>
          <span className="upload-tile" data-type={kind}>{!file && !error ? <OrbitIndicator size={16}/> : kind}</span>
          <span className="upload-info"><strong aria-label={name}>{shortName(name)}</strong>
            <small>{error ?? (file ? detail : stage === 'processing' ? 'Extracting file' : 'Preparing file')}</small></span>
        </button>}
        {error && source && retry && <button type="button" className="retry-upload" aria-label={'Retry ' + name}
          title={'Retry ' + name} onClick={() => retry(key)}>Retry</button>}
        {remove && <button type="button" className="remove-upload" aria-label={'Remove ' + name} title={'Remove ' + name}
          onClick={() => remove(key)}><Icon name="close" size={12}/></button>}
      </div>;
    })}
  </div>;
}

export function SentAttachments({ files, open }: { files: Attachment[]; open: (file: Attachment) => void }) {
  return <AttachmentList rows={files.map(file => ({ key: file.id, name: file.name, file }))} open={open} sent/>;
}

export function DropOverlay() {
  return <div className="drop-scrim" aria-hidden="true"><div><div className="drop-instructions">
    <Mark size={36}/><strong>Drop files here</strong>
    <span>Images, PDFs, Word, text and code. Up to 10 files.</span>
  </div></div></div>;
}

export function ImageViewer({ file, close, save }: { file: Attachment; close: () => void; save: () => void }) {
  return <div className="image-viewer overlay" onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <section role="dialog" aria-modal="true" aria-label={file.name}>
      <img src={imageUrl(file)} alt={file.name}/>
      <div><button className="secondary" type="button" onClick={save}>Save</button>
        <button className="icon-plain" type="button" aria-label="Close image" title="Close image" onClick={close}><Icon name="close" size={16}/></button></div>
    </section>
  </div>;
}
