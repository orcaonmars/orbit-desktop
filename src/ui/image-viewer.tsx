import * as en from './locales/en';
import { message as uiText } from './locale';
import { useEffect, useRef, useState } from 'react';
import type { Attachment } from '../shared';
import { rememberOpener } from './focus-return';
import { imageUrl, sizeLabel } from './uploads';
import { Icon } from './visuals';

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
