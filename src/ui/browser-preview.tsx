import * as en from './locales/en';
import { message as uiText, translatedIssue } from './locale';
import { rich } from './text';
import { useEffect, useState } from 'react';
import type { ToolStep } from '../shared';
import { ApprovalActions } from './approval-actions';
import './browser-preview.css';

type Preview = { receipt: string; image: string; host: string; model: string; expiresAt: number };

/** Never render a live page inside Pagoda. The receipt names precisely the pixels displayed below. */
export default function BrowserPreviewCard({ thread, step, feedback, setFeedback, decide, draft, escape }: {
  thread: string; step: ToolStep; feedback?: string; setFeedback: (value?: string) => void;
  decide: (yes: boolean, receipt?: string) => void; draft?: boolean; escape?: boolean;
}) {
  const [picture, setPicture] = useState<Preview>();
  const [shown, setShown] = useState('');
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (!picture) return;
    const timer = setTimeout(() => {
      setPicture(undefined);
      setNotice(uiText(en.tab_preview_expired));
    }, Math.max(0, picture.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [picture]);

  async function preview() {
    setLoading(true);
    setNotice('');
    setPicture(undefined);
    try {
      const result = await window.orbit.previewBrowser(thread, step.id);
      if (result.ok) setPicture(result.value); else setNotice(translatedIssue(result.error));
    } catch { setNotice(uiText(en.tab_preview_rejected)); }
    finally { setLoading(false); }
  }
  return <section className="approval review-card" aria-labelledby="review-browser-title">
    <p className="approval-asker" role="status">{uiText(en.orbit)}<span className="visually-hidden">{uiText(en.flow_copy_17)}</span></p>
    <h2 id="review-browser-title">{uiText(en.share_a_screenshot_of, step.params.site)}</h2>
    <p className="muted">{uiText(en.only_this_private_tab_not_your_desktop_check_for)}</p>
    {picture && <>
      <img className="browser-preview" src={picture.image} alt={uiText(en.tab_preview_from, step.params.site)}
        onLoad={() => setShown(picture.receipt)} onError={() => { setPicture(undefined); setNotice(uiText(en.tab_preview_unreadable)); }}/>
      <p className="path-text">{rich(en.send_once_to, <bdi>{picture.model}</bdi>, <bdi>{picture.host}</bdi>)}</p>
    </>}
    {notice && <p role="alert">{notice}</p>}
    <button type="button" className="secondary" disabled={loading} onClick={() => void preview()}>
      {loading ? uiText(en.preparing_preview) : picture ? uiText(en.refresh_preview) : uiText(en.preview_on_this_pc)}
    </button>
    <ApprovalActions feedback={feedback} setFeedback={setFeedback} confirming={false} setConfirming={() => {}} requiresConfirmation={false} draft={draft} escape={escape}
      noSelection={!picture || shown !== picture.receipt} approvalLabel={uiText(en.share_once)} decide={yes => decide(yes, yes ? picture?.receipt : undefined)}/>
  </section>;
}
