import { replyParts, type ReplyPart } from '../docgen/reply';
import * as en from './locales/en';
import { message as uiText } from './locale';
import { Icon, RenderMessage, type MessageProps } from './visuals';

/** The two file types a document can be saved as, for a menu or a row of actions. */
export function SaveAs({ save, className }: { save: (format: 'pdf' | 'docx') => void; className?: string }) {
  return <>{(['pdf', 'docx'] as const).map(format => <button type="button" className={className} key={format}
    onClick={() => save(format)}>{uiText(en.save_as, format === 'pdf' ? 'PDF' : 'Word')}</button>)}</>;
}

function DocumentCard({ part, writing, canvas, make }: { part: Extract<ReplyPart, { kind: 'document' }>; writing?: boolean } & Pick<MessageProps, 'canvas' | 'make'>) {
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

/** A reply with documents in it. Each one is a card with its file actions, and the words around it are a normal reply. */
export default function DocumentReply(props: MessageProps) {
  const { text, streaming, canvas, make } = props;
  return replyParts(text).map((part, index) => part.kind === 'text' || !(canvas || make || streaming)
    ? <RenderMessage key={index} {...props} text={part.text} plain/>
    : <DocumentCard key={index} part={part} writing={streaming && !part.complete} canvas={canvas} make={make}/>);
}
