import * as en from './locales/en';
import { message as uiText } from './locale';
import { useEffect, useState } from 'react';
import type { ToolStep } from '../shared';
import { ApprovalActions } from './approval-actions';
import './browser-preview.css';

type Preview = { receipt: string; image: string; host: string; model: string; expiresAt: number };

/** Never render a live page inside Orbit. The receipt names precisely the pixels displayed below. */
export default function BrowserPreviewCard({ thread, step, feedback, setFeedback, decide }: {
  thread: string; step: ToolStep; feedback?: string; setFeedback: (value?: string) => void;
  decide: (yes: boolean, receipt?: string) => void;
}) {
  const [picture, setPicture] = useState<Preview>();
  const [shown, setShown] = useState('');
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (!picture) return;
    const timer = setTimeout(() => {
      setPicture(undefined);
      setNotice('Preview expired. Check the tab again before sharing.');
    }, Math.max(0, picture.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [picture]);

  async function preview() {
    setLoading(true);
    setNotice('');
    setPicture(undefined);
    try {
      const result = await window.orbit.previewBrowser(thread, step.id);
      if (result.ok) setPicture(result.value); else setNotice(result.error);
    } catch { setNotice('Orbit could not preview this tab. Reject this step to keep working with text.'); }
    finally { setLoading(false); }
  }
  return <section className="approval review-card" aria-labelledby="review-browser-title">
    <p className="review-step" role="status">{uiText(en.waiting_for_your_approval)}</p>
    <h2 id="review-browser-title">{uiText(en.share_a_screenshot_of, step.params.site)}</h2>
    <p className="muted">{uiText(en.only_this_private_tab_not_your_desktop_check_for)}</p>
    {picture && <>
      <img className="browser-preview" src={picture.image} alt={'Tab preview from ' + step.params.site}
        onLoad={() => setShown(picture.receipt)} onError={() => { setPicture(undefined); setNotice('The preview could not be displayed.'); }}/>
      <p className="path-text">{uiText(en.send_once_to)}<bdi>{picture.model}</bdi>{uiText(en.at)}<bdi>{picture.host}</bdi>{uiText(en.the_description_not_the_picture_stays_in_the_task)}</p>
    </>}
    {notice && <p role="alert">{notice}</p>}
    <button type="button" className="secondary" disabled={loading} onClick={() => void preview()}>
      {loading ? uiText(en.preparing_preview) : picture ? uiText(en.refresh_preview) : uiText(en.preview_on_this_pc)}
    </button>
    <ApprovalActions feedback={feedback} setFeedback={setFeedback} confirming={false} setConfirming={() => {}} requiresConfirmation={false}
      noSelection={!picture || shown !== picture.receipt} approvalLabel="Share once" decide={yes => decide(yes, yes ? picture?.receipt : undefined)}/>
  </section>;
}
