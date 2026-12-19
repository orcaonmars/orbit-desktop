import * as en from './locales/en';
import { message as uiText } from './locale';
import { useId, useRef, useState } from 'react';
import { maxDraftUploads, type Attachment } from '../shared';
import { imageBatchLimit } from '../upload-sharing';
import { imageUrl, sizeLabel, type UploadRow } from './uploads';
import { Icon } from './visuals';
import './photo-stack.css';

const pageSize = 12;
const localBatch = 40;

export function photoProgress(photos: readonly UploadRow[], documents = 0) {
  const ready = photos.filter(row => row.file);
  const next = photos.findIndex(row => !row.file);
  const start = Math.floor(next / localBatch) * localBatch;
  const total = photos.length;
  let bytes = 0, fit = 0;
  for (const { file } of ready) {
    bytes += file!.size;
    if (bytes <= imageBatchLimit && fit + documents < maxDraftUploads) fit++;
  }
  return {
    bytes, fit, ready: ready.length, total,
    range: next < 0 ? undefined : uiText(en.l10n_preparing_0_to_1_of_2_on_this_pc, start + 1, Math.min(total, start + localBatch), total),
  };
}

function Thumb({ file }: { file: Attachment }) {
  const [missing, setMissing] = useState(false);
  return missing ? <span className="photo-unavailable">{uiText(en.no_preview)}</span>
    : <img loading="lazy" decoding="async" src={imageUrl(file, true)} alt="" onError={() => setMissing(true)}/>;
}

export default function PhotoStack({ photos, open, remove, documents, firstPhoto: ordinal }: {
  firstPhoto?: number; documents?: number; photos: UploadRow[]; open: (file: Attachment) => void; remove?: (keys: string[]) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [page, setPage] = useState(0);
  const toggle = useRef<HTMLButtonElement>(null);
  const panel = useId();
  const { bytes, fit, ready, total, range } = photoProgress(photos, documents);
  const firstPhoto = ordinal && Number.isSafeInteger(ordinal) && ordinal > 0 ? ordinal : 1;
  const title = ordinal ? 'Photos ' + firstPhoto + ' to ' + (firstPhoto + total - 1) : total + ' photos';
  const pages = Math.ceil(total / pageSize);
  const current = Math.min(page, pages - 1);
  const start = current * pageSize;
  const tooLarge = remove && !range && fit < total;
  return <div className="photo-stack">
    <div className="photo-stack-bar">
      <button type="button" className="photo-toggle" ref={toggle} aria-expanded={expanded} aria-controls={panel}
        onClick={() => setExpanded(!expanded)}>
        {expanded ? <strong>{uiText(en.hide_photos, total)}</strong> : <>
          <span aria-hidden="true" className="photo-fan">{photos.slice(0, 3).reverse().map(({ key, file }) =>
            <span key={key}>{file && <Thumb file={file}/>}</span>)}</span>
          <span className="photo-summary"><strong>{title}</strong>
            <span>{range ?? sizeLabel(bytes) + uiText(en.l10n_view_photos)}</span></span>
        </>}
        {!range && <Icon name={expanded ? 'down' : 'right'} size={17}/>}
      </button>
      {expanded && pages > 1 && <div className="photo-pages">
        <button type="button" className="icon-plain" aria-label={uiText(en.previous_photos)} disabled={!current}
          onClick={() => setPage(current - 1)}><Icon name="left"/></button>
        <select aria-label={uiText(en.show_photos)} value={current} onChange={event => setPage(Number(event.target.value))}>
          {Array.from({ length: pages }, (_, i) => <option key={i} value={i}>{uiText(en.to_c1e3e9, firstPhoto + i * pageSize, firstPhoto - 1 + Math.min((i + 1) * pageSize, total))}</option>)}
        </select>
        <button type="button" className="icon-plain" aria-label={uiText(en.next_photos)} disabled={current === pages - 1}
          onClick={() => setPage(current + 1)}><Icon name="right"/></button>
      </div>}
      {range && <svg className="photo-progress" width="32" height="32" viewBox="0 0 32 32" role="progressbar"
          aria-label={uiText(en.preparing_photos_locally)} aria-valuemin={0} aria-valuemax={total} aria-valuenow={ready}>
          <circle cx="16" cy="16" r="12"/>
          <circle cx="16" cy="16" r="12" pathLength="100" strokeDasharray={(100 * ready / total) + ' 100'}/>
      </svg>}
      {range && <span role="status" className="visually-hidden">{range}</span>}
      {remove && <button type="button" className="icon-plain" aria-label={uiText(en.l10n_remove_all_0_photos, total)}
        title={uiText(en.remove_all_photos)} onClick={() => remove(photos.map(row => row.key))}><Icon name="close" size={16}/></button>}
    </div>
    <div id={panel} hidden={!expanded}>
      {expanded && <ol className="photo-grid" start={firstPhoto + start}>
          {photos.slice(start, start + pageSize).map(({ key, name, file }, i) => {
            const number = firstPhoto + start + i;
            return <li key={key}>
              <button type="button" className="photo-thumb" title={name} aria-label={uiText(en.l10n_view_photo_0_1, number, name)}
                disabled={!file} onClick={() => file && open(file)}>
                {file ? <Thumb file={file}/> : <span>{uiText(en.preparing)}</span>}
                <b>{number}</b>
              </button>
              {remove && <button type="button" className="photo-remove" aria-label={uiText(en.l10n_remove_photo_0_1, number, name)}
                onClick={() => { remove([key]); toggle.current?.focus(); }}><Icon name="close" size={15}/></button>}
            </li>;
          })}
      </ol>}
    </div>
    {tooLarge && fit > 0 && <button type="button" className="photo-trim"
      onClick={() => { remove(photos.slice(fit).map(row => row.key)); toggle.current?.focus(); }}>{uiText(en.keep_only_the_first)}{fit} {fit === 1 ? uiText(en.photo) : uiText(en.photos)}
    </button>}
  </div>;
}
