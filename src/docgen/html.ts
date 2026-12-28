import type { Element, ElementContent, Root } from 'hast';
import { toHtml } from 'hast-util-to-html';
import katex from 'katex';
import remarkRehype from 'remark-rehype';
import { unified } from 'unified';
import { answerLink } from '../answer-links';
import { drawingKind } from '../drawing-kind';
import { readDocument } from './read';

/** One set of rules for formulas in both formats. Throws on LaTeX that KaTeX can't read. */
export const formulaHtml = (source: string, display: boolean) =>
  katex.renderToString(source, { displayMode: display, output: 'html', trust: false, maxSize: 20, maxExpand: 100, strict: false });

const sourceOf = (node: ElementContent): string => node.type === 'text' ? node.value
  : node.type === 'element' ? node.children.map(sourceOf).join('') : '';
const names = (node: Element) => [node.properties.className].flat().map(String);

/** The drawn form of a formula is a heap of loose signs, so a screen reader gets its source as a name instead. */
function formula(source: string, display: boolean): ElementContent {
  const tagName = display ? 'div' : 'span';
  try {
    return { type: 'element', tagName, properties: { className: ['formula'], role: 'img', ariaLabel: source },
      children: [{ type: 'raw', value: formulaHtml(source, display) }] };
  } catch {
    const code: Element = { type: 'element', tagName: 'code', properties: {}, children: [{ type: 'text', value: source }] };
    return display ? { type: 'element', tagName: 'pre', properties: {}, children: [code] } : code;
  }
}

/** Typesets formulas, marks the places where drawings go, and leaves nothing that loads or runs. */
function printed(child: ElementContent): ElementContent {
  if (child.type !== 'element') return child;
  if (child.tagName === 'img') return { type: 'text', value: String(child.properties.alt || '') };
  if (child.tagName === 'code' && names(child).includes('math-inline')) return formula(sourceOf(child), false);
  const code = child.tagName === 'pre' ? child.children[0] : undefined;
  if (code?.type === 'element') {
    const language = names(code).find(name => name.startsWith('language-'))?.slice(9) ?? '';
    if (language === 'math') return formula(sourceOf(code).trim(), true);
    const kind = drawingKind(language);
    return kind ? { type: 'element', tagName: 'figure', properties: { dataDrawing: kind }, children: [child] } : child;
  }
  let { tagName, properties } = child;
  if (tagName === 'a' && !String(properties.href).startsWith('#')) {
    const address = answerLink(properties.href);
    tagName = address ? 'a' : 'span';
    properties = address ? { href: address } : {};
  }
  return { ...child, tagName, properties, children: child.children.map(printed) };
}

/** The body of a printed document. The page fills in each figure[data-drawing]. */
export async function documentHtml(title: string | undefined, markdown: string): Promise<string> {
  const tree: Root = await unified().use(remarkRehype).run(readDocument(title, markdown));
  // The only raw parts are KaTeX's own. HTML in the Markdown was left out in the step above.
  return toHtml({ ...tree, children: tree.children.map(child => child.type === 'doctype' ? child : printed(child)) }, { allowDangerousHtml: true });
}
