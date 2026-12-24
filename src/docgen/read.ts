import type { Definition, FootnoteDefinition, Nodes, Root } from 'mdast';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkParse from 'remark-parse';
import { unified } from 'unified';

const reader = unified().use(remarkParse).use(remarkGfm).use(remarkMath);

export function visit(node: Nodes, see: (node: Nodes) => void): void {
  see(node);
  if ('children' in node) for (const child of node.children) visit(child, see);
}

/** Reads a document the way a reply is read. It starts with its title, unless its own first heading is one. */
export function readDocument(title: string | undefined, markdown: string): Root {
  const root = reader.parse(markdown);
  // Models use <br> inside table cells. All other HTML is left out, as in a chat.
  visit(root, node => {
    if ('children' in node) node.children = node.children.map(child =>
      child.type === 'html' && /^<br\s*\/?>$/i.test(child.value) ? { type: 'break' } : child) as typeof node.children;
  });
  const first = root.children[0];
  if (title && !(first?.type === 'heading' && first.depth === 1)) {
    root.children.unshift({ type: 'heading', depth: 1, children: [{ type: 'text', value: title }] });
  }
  return root;
}

export function lookUp(root: Root) {
  const links = new Map<string, Definition>(), notes = new Map<string, FootnoteDefinition>();
  visit(root, node => {
    if (node.type === 'definition' && !links.has(node.identifier)) links.set(node.identifier, node);
    if (node.type === 'footnoteDefinition' && !notes.has(node.identifier)) notes.set(node.identifier, node);
  });
  return { links, notes };
}

/** A picture for a drawing or a formula. Its size is in CSS pixels; the PNG has three times as many. */
export interface Picture { png: Uint8Array; width: number; height: number }
