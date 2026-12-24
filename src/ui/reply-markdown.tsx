import Markdown, { type Options } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Element, ElementContent, Root } from 'hast';

const chinese = new Intl.Segmenter('zh', { granularity: 'word' });
/** Words and the spaces between them. Chinese has no spaces, so a run of it is cut where its words end. */
export function wordsOf(text: string): string[] {
  return text.split(/(\s+)/).filter(Boolean).flatMap(part =>
    /\p{Script=Han}/u.test(part) ? Array.from(chinese.segment(part), item => item.segment) : part);
}

/** Puts each word of a reply being written in its own element, so only a new one fades in. Code, math and tables stay whole. */
export function eachWord() {
  const visit = (parent: Root | Element) => {
    parent.children = parent.children.flatMap((child): ElementContent[] => {
      if (child.type === 'text') return wordsOf(child.value).map(value => value.trim()
        ? { type: 'element', tagName: 'span', properties: { className: ['word'] }, children: [{ type: 'text', value }] } : { type: 'text', value });
      if (child.type === 'element' && !/^(?:code|pre|table|button)$/.test(child.tagName) && !/katex|math/.test(String(child.properties.className ?? ''))) visit(child);
      return [child as ElementContent];
    });
  };
  return visit;
}

export default function ReplyMarkdown({ words, ...props }: Options & { words?: boolean }) {
  return <Markdown {...props} skipHtml remarkPlugins={[remarkGfm, ...(props.remarkPlugins ?? [])]}
    rehypePlugins={words ? [...(props.rehypePlugins ?? []), eachWord] : props.rehypePlugins}/>;
}
