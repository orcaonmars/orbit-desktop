import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import type { Nodes } from 'mdast';

const parser = unified().use(remarkParse).use(remarkGfm);
const indent = (text: string, mark: string) => mark + text.replace(/\n(?=.)/g, '\n' + ' '.repeat(mark.length));

function read(node: Nodes): string {
  switch (node.type) {
    case 'text': case 'inlineCode': case 'code': case 'html': return node.value;
    case 'break': return '\n';
    case 'image': case 'imageReference': return node.alt ?? '';
    case 'thematicBreak': case 'definition': return '';
    case 'footnoteReference': return '[' + node.identifier + ']';
    case 'footnoteDefinition': return '[' + node.identifier + '] ' + blocks(node.children);
    case 'root': case 'blockquote': return blocks(node.children);
    case 'list': return node.children.map((item, index) => indent(
      (typeof item.checked === 'boolean' ? item.checked ? '[x] ' : '[ ] ' : '') + item.children.map(read).filter(Boolean).join(node.spread ? '\n\n' : '\n'),
      node.ordered ? (node.start ?? 1) + index + '. ' : '- ')).join(node.spread ? '\n\n' : '\n');
    case 'table': return node.children.map(row => row.children.map(read).join('\t')).join('\n');
    default: return 'children' in node ? node.children.map(child => read(child as Nodes)).join('') : '';
  }
}
const blocks = (nodes: readonly Nodes[]) => nodes.map(read).filter(Boolean).join('\n\n');

/** A reply without its Markdown marks: code as it is, lists with their marks, and tables with tabs, so they paste into a sheet. */
export const plainText = (markdown: string) => read(parser.parse(markdown)).trim();
