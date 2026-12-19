import { translatedIssue } from './locale';
import { friendlyError } from '../friendly-error';

/** Shows an error as a short, calm sentence, with the original text kept in the tooltip. */
export function ErrorNote({ error, name, className = 'error', id }: { error: string; name?: string; className?: string; id?: string }) {
  const { message, detail } = friendlyError(error, name);
  const text = translatedIssue(message, name);
  return <p id={id} className={className} role="alert" title={detail && detail !== message ? detail : undefined}>{text}</p>;
}
