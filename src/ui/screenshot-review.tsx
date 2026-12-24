import * as en from './locales/en';
import { message as uiText } from './locale';
import { screenshotFormats, screenshotPreset, screenshotDraft, screenshotWords, type ScreenshotPreset, type ScreenshotResult } from '../screenshot-results';

const presets = Object.keys(screenshotFormats) as ScreenshotPreset[];
const formatTitles = { receipts: en.screenshot_receipts, timeline: en.screenshot_chat_timeline, notes: en.notes } as const;
// The response schema and exported headings use the original columns. Only the review translates them.
const columnTitles = {
  Photo: en.screenshot_column_photo, Merchant: en.screenshot_column_merchant, Date: en.screenshot_column_date,
  Total: en.screenshot_column_total, Currency: en.screenshot_column_currency, Time: en.time,
  Speaker: en.screenshot_column_speaker, Message: en.message, Heading: en.screenshot_column_heading,
  Paragraph: en.screenshot_column_paragraph,
} satisfies Record<(typeof screenshotFormats)[ScreenshotPreset]['columns'][number], Parameters<typeof uiText>[0]>;

/** With photos attached: put a visible, editable instruction in the draft. Choosing it again restores the draft. */
export function ScreenshotPresets({ draft, setDraft }: { draft: string; setDraft: (text: string) => void }) {
  const current = screenshotPreset(draft);
  return <div className="screenshot-presets" role="group" aria-label={uiText(en.turn_these_screenshots_into)}>
    {presets.map(kind => <button key={kind} type="button" className="follow-up" aria-pressed={current === kind}
      onClick={() => setDraft(current === kind ? screenshotWords(draft) : screenshotDraft(kind, draft))}>
      {uiText(formatTitles[kind])}</button>)}
  </div>;
}

/** The structured answer, checked against its numbered photos before anything is saved. */
export function ScreenshotReview({ result, canSave, save }: { result: ScreenshotResult; canSave: boolean; save: () => void }) {
  const { columns } = screenshotFormats[result.kind];
  const label = uiText(formatTitles[result.kind]);
  const file = result.kind === 'receipts' ? 'CSV' : uiText(en.screenshot_text_file);
  return <section className="screenshot-review" aria-label={uiText(en.screenshot_review_label, label)}>
    <div className="screenshot-review-head">
      <p><strong>{label}</strong> · {uiText(result.rows.length === 1 ? en.screenshot_row : en.screenshot_rows, result.rows.length)}
        {result.missing > 0 && <> · {uiText(result.missing === 1 ? en.screenshot_missing_one : en.screenshot_missing_many, result.missing)}</>}</p>
      {canSave ? <button type="button" className="secondary" onClick={save}>{uiText(en.save_as, file)}</button>
        : <span className="muted">{uiText(en.temporary_chats_can_t_be_saved)}</span>}
    </div>
    <div className="screenshot-table scroll" role="region" tabIndex={0} aria-label={uiText(en.screenshot_table_label, label)}>
      <table><thead><tr>{columns.map(name => <th key={name} scope="col">{uiText(columnTitles[name])}</th>)}</tr></thead>
        <tbody>{result.rows.map((row, index) => <tr key={index}><td>{row.photo}</td>
          {row.fields.map((value, cell) => <td key={cell} className={value === 'Not visible' ? 'muted' : undefined}>{value}</td>)}</tr>)}</tbody>
      </table>
    </div>
    <p className="muted">{uiText(en.check_each_row_against_its_photo_number_inferred_text)}</p>
  </section>;
}
