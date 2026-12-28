import { officeSpec, replyParts, type ReplyPart } from '../docgen/reply';
import { officeFormats } from '../docgen/types';
import { asMarkdown, SpecError, type OfficeKind } from '../office/spec';
import * as en from './locales/en';
import { message as uiText } from './locale';
import { Icon, RenderMessage, type MessageProps } from './visuals';

/** The two file types a document can be saved as, for a menu or a row of actions. */
export function SaveAs({ save, className }: { save: (format: 'pdf' | 'docx') => void; className?: string }) {
  return <>{(['pdf', 'docx'] as const).map(format => <button type="button" className={className} key={format}
    onClick={() => save(format)}>{uiText(en.save_as, format === 'pdf' ? 'PDF' : 'Word')}</button>)}</>;
}

type FilePart = Exclude<ReplyPart, { kind: 'text' }>;
type CardProps = { part: FilePart; writing?: boolean } & Pick<MessageProps, 'canvas' | 'make' | 'fix'>;

function DocumentCard({ part, writing, canvas, make }: CardProps) {
  const title = part.title || uiText(en.document);
  return <section className="document-card" aria-label={title}>
    <Icon name="file" size={18}/>
    <div><strong>{title}</strong>{!part.complete && <span className="muted">{uiText(writing ? en.writing : en.document_cut_off)}</span>}</div>
    {!writing && part.text && <div className="document-actions">
      {canvas && <button type="button" className="text-action" onClick={() => canvas({ key: 'document:' + title.slice(0, 200).replace(/\p{Cc}/gu, ' '),
        kind: 'document', source: part.text, language: 'markdown', fileName: title })}>{uiText(en.canvas)}</button>}
      {make && <SaveAs className="text-action" save={format => make(part.text, format, title)}/>}
    </div>}
  </section>;
}

/** The most rows of a sheet that the card shows. The file holds all of them. */
const shownRows = 50;
/** A deck or a workbook. It is read as soon as it is whole, so a mistake shows here and not after the save dialog. */
function OfficeCard({ part, kind, writing, make, fix }: CardProps & { kind: OfficeKind }) {
  const slides = kind === 'slides', title = part.title || uiText(slides ? en.presentation : en.spreadsheet);
  const spec = writing ? undefined : officeSpec(kind, part.text), problem = spec instanceof Error ? spec : undefined;
  const count = !spec || spec instanceof Error ? 0 : spec.kind === 'slides' ? spec.slides.length : spec.sheets.length;
  const size = count === 1 ? uiText(slides ? en.one_slide : en.one_sheet) : uiText(slides ? en.slide_count : en.sheet_count, count);
  const reason = problem instanceof SpecError ? problem.problems.join(' ') : problem?.message ?? '';
  return <section className="document-card" aria-label={title}>
    <Icon name="file" size={18}/>
    <div><strong>{title}</strong>
      {(count > 0 || !part.complete) && <span className="muted">{[count && size, !part.complete && uiText(writing ? en.writing : en.document_cut_off)].filter(Boolean).join(' · ')}</span>}
      {problem && <span role="alert">{uiText(slides ? en.presentation_mistake : en.spreadsheet_mistake)}</span>}</div>
    <div className="document-actions">
      {count > 0 && make && <button type="button" className="text-action" onClick={() => make(part.text, officeFormats[kind], title)}>{uiText(en.save_as, slides ? 'PowerPoint' : 'Excel')}</button>}
      {problem && fix && <button type="button" className="secondary" onClick={() => fix(uiText(slides ? en.fix_presentation_request : en.fix_spreadsheet_request, title, reason))}>
        {uiText(slides ? en.fix_presentation : en.fix_spreadsheet)}</button>}
    </div>
    {problem ? <details><summary>{uiText(en.details)}</summary><p className="drawing-reason">{reason}</p></details>
      : spec && !(spec instanceof Error) && <details><summary>{uiText(en.file_contents)}</summary><RenderMessage text={asMarkdown(spec, shownRows)} plain/></details>}
  </section>;
}

/** A reply with files in it. Each one is a card with its actions, and the words around it are a normal reply. */
export default function DocumentReply(props: MessageProps) {
  const { text, streaming, canvas, make, fix } = props;
  return replyParts(text).map((part, index) => {
    if (part.kind === 'text') return <RenderMessage key={index} {...props} text={part.text} plain/>;
    const writing = streaming && !part.complete;
    if (part.kind !== 'document') return <OfficeCard key={index} part={part} kind={part.kind} writing={writing} make={make} fix={fix}/>;
    return canvas || make || streaming ? <DocumentCard key={index} part={part} writing={writing} canvas={canvas} make={make}/>
      : <RenderMessage key={index} {...props} text={part.text} plain/>;
  });
}
