import * as en from './locales/en';
import { message as uiText } from './locale';
import type { SearchReport } from '../shared';
import { CopyMessage } from './message-actions';

export function SearchAnswer({ text, report }: { text: string; report: SearchReport }) {
  const sources = Array.isArray(report?.sources) ? report.sources.slice(0, 20).filter(item =>
    item && typeof item.title === 'string' && typeof item.url === 'string') : [];
  return <div className="web-answer">
    <small>{uiText(en.web_search_read_only)}</small>
    <div className="web-answer-text">{text}</div>
    {sources.length ? <details>
      <summary>{report.cited ? uiText(en.cited_pages) : uiText(en.pages_found_not_cited)} · {sources.length}</summary>
      <ol>{sources.map(({ title, url }, index) => <li key={index}>
        <strong>{title}</strong>
        <div><span dir="ltr">{url}</span><CopyMessage text={url} label={uiText(en.l10n_copy_address_for_0, title)}/></div>
      </li>)}</ol>
    </details> : <small>{uiText(en.no_sources_returned_this_answer_may_not_reflect_a)}</small>}
  </div>;
}
