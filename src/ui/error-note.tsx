import * as en from './locales/en';
import { interfaceLanguage, interpolate, message as uiText } from './locale';
import { friendlyError } from '../friendly-error';

const FRIENDLY_TEXT = [
  en.flow_copy_37,
  en.flow_copy_38,
  en.flow_copy_46,
] as const;
const FRIENDLY_FORMATS = [
  [en.flow_copy_39, true],
  [en.flow_copy_40, false],
  [en.flow_copy_41, true],
  [en.flow_copy_42, true],
  [en.flow_copy_43, false],
  [en.flow_copy_44, false],
] as const;
const defaultServer = en.flow_copy_45;

function translatedIssue(message: string, classified: boolean, provider: string): string {
  if (!classified || interfaceLanguage() === 'en') return message;
  const literal = FRIENDLY_TEXT.find(phrase => phrase === message);
  if (literal) return uiText(literal);
  const title = provider.charAt(0).toUpperCase() + provider.slice(1);
  const formatted = FRIENDLY_FORMATS.find(([format, starts]) => interpolate(format, [starts ? title : provider]) === message);
  if (!formatted) return message;
  return uiText(formatted[0], provider === defaultServer ? uiText(defaultServer) : formatted[1] ? title : provider);
}

/** Shows an error as a short, calm sentence, with the original text kept in the tooltip. */
export function ErrorNote({ error, name, className = 'error', id }: { error: string; name?: string; className?: string; id?: string }) {
  const { message, detail } = friendlyError(error, name);
  const text = translatedIssue(message, Boolean(detail) && message !== error, name ?? defaultServer);
  return <p id={id} className={className} role="alert" title={detail && detail !== message ? detail : undefined}>{text}</p>;
}
