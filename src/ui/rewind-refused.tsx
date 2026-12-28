import type { RewindRefusal } from '../rewind';
import * as en from './locales/en';
import { message as uiText } from './locale';

/** Why the files were not put back, with the way on that touches none of them. */
export default function RewindRefused({ refusal: { why, files }, branch, dismiss }: { refusal: RewindRefusal; branch?: () => void; dismiss: () => void }) {
  const reason = why === 'edited' ? uiText(en.rewind_edited)
    : files.length === 1 ? uiText(en.rewind_committed_one, files[0]) : uiText(en.rewind_committed, files.length);
  return <section className="edit-offer" aria-labelledby="rewind-refused">
    <p id="rewind-refused" role="alert">{reason} {uiText(en.rewind_nothing_changed)}</p>
    <div><button type="button" className="secondary" onClick={dismiss}>{uiText(en.dismiss)}</button>
      {branch && <button type="button" className="secondary" onClick={branch}>{uiText(en.rewind_branch)}</button>}</div>
  </section>;
}
