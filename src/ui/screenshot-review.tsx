import * as en from './locales/en';
import { message as uiText } from './locale';
import { screenshotFormats, screenshotPreset, screenshotDraft, screenshotWords, type ScreenshotPreset, type ScreenshotResult } from '../screenshot-results';

const presets = Object.keys(screenshotFormats) as ScreenshotPreset[];

/** With photos attached: put a visible, editable instruction in the draft. Choosing it again restores the draft. */
export function ScreenshotPresets({ draft, setDraft }: { draft: string; setDraft: (text: string) => void }) {
  const current = screenshotPreset(draft);
  return <div className="screenshot-presets" role="group" aria-label={uiText(en.turn_these_screenshots_into)}>
    {presets.map(kind => <button key={kind} type="button" className="follow-up" aria-pressed={current === kind}
      onClick={() => setDraft(current === kind ? screenshotWords(draft) : screenshotDraft(kind, draft))}>
      {screenshotFormats[kind].label}</button>)}
  </div>;
}

/** The structured answer, checked against its numbered photos before anything is saved. */
export function ScreenshotReview({ result, canSave, save }: { result: ScreenshotResult; canSave: boolean; save: () => void }) {
  const { label, columns } = screenshotFormats[result.kind];
  const file = result.kind === 'receipts' ? 'CSV' : 'text file';
  return <section className="screenshot-review" aria-label={label + ' review'}>
    <div className="screenshot-review-head">
      <p><strong>{label}</strong> · {result.rows.length} {result.rows.length === 1 ? uiText(en.row) : uiText(en.rows)}
        {result.missing > 0 && <> · {result.missing} {result.missing === 1 ? uiText(en.photo) : uiText(en.photos)}{uiText(en.without_a_row)}</>}</p>
      {canSave ? <button type="button" className="secondary" onClick={save}>{uiText(en.save_as, file)}</button>
        : <span className="muted">{uiText(en.temporary_chats_can_t_be_saved)}</span>}
    </div>
    <div className="screenshot-table scroll" role="region" tabIndex={0} aria-label={label + ' table'}>
      <table><thead><tr>{columns.map(name => <th key={name} scope="col">{name}</th>)}</tr></thead>
        <tbody>{result.rows.map((row, index) => <tr key={index}><td>{row.photo}</td>
          {row.fields.map((value, cell) => <td key={cell} className={value === 'Not visible' ? 'muted' : undefined}>{value}</td>)}</tr>)}</tbody>
      </table>
    </div>
    <p className="muted">{uiText(en.check_each_row_against_its_photo_number_inferred_text)}</p>
  </section>;
}
