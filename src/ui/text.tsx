import { Fragment, type ReactNode } from 'react';
import * as en from './locales/en';
import { interfaceLanguage, message as uiText } from './locale';

/** A whole translated sentence with elements where its {0}, {1} are, so a language can put them in its own order. */
export function rich(english: Parameters<typeof uiText>[0], ...parts: ReactNode[]): ReactNode[] {
  return uiText(english).split(/\{(\d+)\}/).map((piece, index) => index % 2 ? <Fragment key={index}>{parts[Number(piece)]}</Fragment> : piece);
}

/** As many whole sentences as read at a glance, and the rest. The first sentence always stays. */
export function shortened(text: string): [string, string] {
  // Chinese says the same in about half the characters.
  const limit = interfaceLanguage() === 'zh-CN' ? 60 : 120;
  if (text.length <= limit) return [text, ''];
  const sentences = text.split(/(?<=[.?]) (?=\S)|(?<=[。？])/);
  const gap = /[。？]/.test(sentences[0]) ? '' : ' ';
  let count = 1;
  while (count < sentences.length && sentences.slice(0, count + 1).join(gap).length <= limit) count += 1;
  return [sentences.slice(0, count).join(gap), sentences.slice(count).join(gap)];
}

export function Details({ children }: { children: ReactNode }) {
  return <details className="more-text"><summary>{uiText(en.details)}</summary><div>{children}</div></details>;
}

/** Help that starts short. Past 120 characters, the rest waits behind Details. */
export function Note({ children, className = 'muted', id }: { children: string; className?: string; id?: string }) {
  const [short, rest] = shortened(children);
  return <><p className={className || undefined} id={id}>{short}</p>{rest && <Details>{rest}</Details>}</>;
}
