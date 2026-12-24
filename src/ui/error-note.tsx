import { translatedIssue } from './locale';
import { friendlyError } from '../friendly-error';
import { Details, shortened } from './text';

/** Shows an error as a short, calm sentence. The rest of it, and the original text, wait behind Details. */
export function ErrorNote({ error, name, className = 'error', id }: { error: string; name?: string; className?: string; id?: string }) {
  const { message, detail } = friendlyError(error, name);
  const [short, rest] = shortened(translatedIssue(message, name));
  const raw = detail && detail !== message ? detail : '';
  return <><p id={id} className={className} role="alert">{short}</p>
    {(rest || raw) && <Details>{rest && <p>{rest}</p>}{raw && <code>{raw}</code>}</Details>}</>;
}
