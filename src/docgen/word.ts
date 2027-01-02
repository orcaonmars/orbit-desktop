import type { List, Nodes, Parent, PhrasingContent, RootContent, Table as MarkdownTable } from 'mdast';
import {
  AlignmentType, BorderStyle, Document, ExternalHyperlink, Footer, FootnoteReferenceRun, HeadingLevel, ImageRun, LevelFormat, Packer,
  PageNumber, Paragraph, ShadingType, Tab, Table, TableCell, TableLayoutType, TableRow, TextRun, WidthType,
  type IParagraphOptions, type IRunOptions, type ParagraphChild,
} from 'docx';
import { toString } from 'mdast-util-to-string';
import { latexToMath, Math as Equation, MathParagraph } from 'docx/math';
import { answerLink } from '../answer-links';
import { drawingKind } from '../drawing-kind';
import type { DrawingKind } from '../shared';
import type { DocumentJob } from './types';
import { asianFont, languageOf } from './language';
import { lookUp, readDocument, visit, type Picture } from './read';

/** What only a page can do. Each gives nothing when it can't draw the source, and the source is printed instead. */
export interface Pictures {
  drawing(kind: DrawingKind, source: string): Promise<Picture | undefined>;
  formula(source: string, display: boolean): Promise<Picture | undefined>;
}

const ink = '15181B', quiet = '5F666E', line = 'C9CDD2', tint = 'F1F3F4';
/** A4 less its margins, in twentieths of a point and in CSS pixels. */
const room = { twips: 9026, width: 600, height: 860 };
const step = 480;
type Paragraphs = (Paragraph | Table)[];
/** Where a block sits: how far in, and the list marker that its first paragraph still has to carry. */
interface Place { indent: number; quote?: boolean; tight?: boolean; marker?: Pick<IParagraphOptions, 'numbering'>; box?: string }

const headings = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4,
  HeadingLevel.HEADING_5, HeadingLevel.HEADING_6];

/** Makes a Word file from Markdown. Formulas become Word's own equations, which stay editable. */
export async function documentWord({ title, heading: name, markdown, words }: Omit<DocumentJob, 'format'>, pictures: Pictures): Promise<Uint8Array> {
  const root = readDocument(name, markdown);
  const { links, notes } = lookUp(root);
  const lists: { start: number; ordered: boolean }[] = [];
  const cited = new Map<string, number>();

  function image({ png, width, height }: Picture, name: string, source: string) {
    const scale = Math.min(1, room.width / width, room.height / height);
    return new ImageRun({ type: 'png', data: png, transformation: { width: Math.round(width * scale), height: Math.round(height * scale) },
      altText: { name, title: name, description: name + ': ' + source.slice(0, 1000) } });
  }

  async function formula(source: string, display: boolean): Promise<ParagraphChild> {
    try {
      const children = latexToMath(source);
      return display ? new MathParagraph({ children: [new Equation({ children })] }) : new Equation({ children });
    } catch {
      const drawn = await pictures.formula(source, display);
      return drawn ? image(drawn, words.formula, source) : new TextRun({ text: source, style: 'CodeWords' });
    }
  }

  async function inline(nodes: readonly PhrasingContent[], look: IRunOptions = {}): Promise<ParagraphChild[]> {
    const runs: ParagraphChild[] = [];
    for (const node of nodes) {
      if (node.type === 'text') runs.push(new TextRun({ ...look, text: node.value.replace(/\r?\n/g, ' ') }));
      else if (node.type === 'emphasis') runs.push(...await inline(node.children, { ...look, italics: true }));
      else if (node.type === 'strong') runs.push(...await inline(node.children, { ...look, bold: true }));
      else if (node.type === 'delete') runs.push(...await inline(node.children, { ...look, strike: true }));
      else if (node.type === 'inlineCode') runs.push(new TextRun({ ...look, text: node.value, style: 'CodeWords' }));
      else if (node.type === 'break') runs.push(new TextRun({ break: 1 }));
      else if (node.type === 'inlineMath') runs.push(await formula(node.value, false));
      else if (node.type === 'link' || node.type === 'linkReference') {
        const address = answerLink(node.type === 'link' ? node.url : links.get(node.identifier)?.url);
        const children = await inline(node.children, address ? { ...look, style: 'Hyperlink' } : look);
        if (address) runs.push(new ExternalHyperlink({ link: address, children })); else runs.push(...children);
      } else if (node.type === 'image' || node.type === 'imageReference') runs.push(new TextRun({ ...look, text: node.alt ?? '' }));
      else if (node.type === 'footnoteReference' && notes.has(node.identifier)) {
        if (!cited.has(node.identifier)) cited.set(node.identifier, cited.size + 1);
        runs.push(new FootnoteReferenceRun(cited.get(node.identifier)!));
      }
    }
    return runs;
  }

  /** The first paragraph of a list item takes its marker. Later ones only line up with it. */
  function paragraph(options: IParagraphOptions, place: Place): Paragraph {
    const { marker } = place;
    place.marker = undefined;
    return new Paragraph({
      ...(place.indent ? { indent: { left: place.indent, ...(marker && { hanging: 360 }) } } : {}),
      ...(place.tight && { spacing: { after: 40 } }),
      ...(place.quote && { border: { left: { style: BorderStyle.SINGLE, size: 12, space: 10, color: line } } }),
      ...marker, ...options,
    });
  }

  function code(source: string, place: Place): Paragraph {
    return paragraph({ style: 'CodeBlock', shading: { type: ShadingType.CLEAR, fill: tint, color: 'auto' }, children: source.split('\n').map((text, index) => new TextRun({ text, ...(index && { break: 1 }) })) }, place);
  }

  async function list(node: List, place: Place): Promise<Paragraphs> {
    const reference = 'list' + lists.length;
    lists.push({ start: node.start ?? 1, ordered: Boolean(node.ordered) });
    const result: Paragraphs = [];
    for (const item of node.children) {
      const task = typeof item.checked === 'boolean';
      const inner: Place = { indent: place.indent + step, quote: place.quote, tight: !node.spread && !item.spread,
        marker: task ? {} : { numbering: { reference, level: 0 } }, ...(task && { box: item.checked ? '☑' : '☐' }) };
      if (!item.children.length) result.push(paragraph({}, inner));
      else result.push(...await blocks(item, inner));
    }
    return result;
  }

  async function table(node: MarkdownTable, place: Place): Promise<Table> {
    const columns = Math.max(1, ...node.children.map(row => row.children.length));
    // Wide columns for long text, but never so narrow that a number breaks.
    const share = Array.from({ length: columns }, (_, column) =>
      Math.min(40, Math.max(6, ...node.children.map(row => row.children[column] ? toString(row.children[column]).length : 0))));
    const total = share.reduce((sum, value) => sum + value, 0);
    const widths = share.map(value => Math.floor((room.twips - place.indent) * value / total));
    const border = { style: BorderStyle.SINGLE, size: 4, color: line };
    const rows: TableRow[] = [];
    for (const [index, row] of node.children.entries()) {
      const cells: TableCell[] = [];
      for (let column = 0; column < columns; column++) {
        const align = node.align?.[column];
        cells.push(new TableCell({
          width: { size: widths[column], type: WidthType.DXA },
          margins: { top: 60, bottom: 60, left: 110, right: 110 },
          ...(index === 0 && { shading: { type: ShadingType.CLEAR, fill: tint, color: 'auto' } }),
          children: [new Paragraph({ spacing: { after: 0 },
            alignment: align === 'right' ? AlignmentType.RIGHT : align === 'center' ? AlignmentType.CENTER : AlignmentType.LEFT,
            children: await inline(row.children[column]?.children ?? [], index ? {} : { bold: true }) })],
        }));
      }
      rows.push(new TableRow({ children: cells, ...(index === 0 && { tableHeader: true }), cantSplit: true }));
    }
    return new Table({ rows, columnWidths: widths, width: { size: widths.reduce((sum, value) => sum + value, 0), type: WidthType.DXA },
      layout: TableLayoutType.AUTOFIT, ...(place.indent && { indent: { size: place.indent, type: WidthType.DXA } }),
      borders: { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border } });
  }

  async function block(node: RootContent, place: Place): Promise<Paragraphs> {
    switch (node.type) {
      case 'heading': return [paragraph({ heading: headings[node.depth - 1], children: await inline(node.children) }, place)];
      case 'paragraph': {
        const box = place.box ? [new TextRun({ children: [place.box, new Tab()] })] : [];
        place.box = undefined;
        return [paragraph({ children: [...box, ...await inline(node.children)] }, place)];
      }
      case 'math': return [paragraph({ alignment: AlignmentType.CENTER, children: [await formula(node.value, true)] }, place)];
      case 'code': {
        const kind = drawingKind(node.lang ?? '');
        const drawn = kind && await pictures.drawing(kind, node.value);
        return [drawn ? paragraph({ alignment: AlignmentType.CENTER, children: [image(drawn, words[kind], node.value)] }, place) : code(node.value, place)];
      }
      case 'list': return list(node, place);
      case 'table': return [await table(node, place), new Paragraph({ spacing: { after: 80 } })];
      case 'blockquote': return blocks(node, { indent: place.indent + 240, quote: true });
      case 'thematicBreak': return [paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, space: 1, color: line } } }, place)];
      default: return [];
    }
  }

  async function blocks(parent: Parent, place: Place): Promise<Paragraphs> {
    const result: Paragraphs = [];
    for (const child of parent.children) result.push(...await block(child as RootContent, place));
    return result;
  }

  const children = await blocks(root, { indent: 0 });
  // A footnote can cite another one, so the list may grow while it is read.
  const footnotes: Record<string, { children: Paragraph[] }> = {};
  for (const [name, id] of cited) {
    footnotes[id] = { children: (await blocks(notes.get(name)!, { indent: 0 })).filter(item => item instanceof Paragraph) };
  }

  let everything = '';
  visit(root, (node: Nodes) => { if ('value' in node) everything += node.value; });
  const language = languageOf(everything);
  const font = { ascii: 'Segoe UI', hAnsi: 'Segoe UI', cs: 'Segoe UI', eastAsia: asianFont[language] };
  const mono = { ascii: 'Consolas', hAnsi: 'Consolas', cs: 'Consolas', eastAsia: asianFont[language] };
  const heading = (size: number, before: number) => ({ run: { font, size, bold: true, color: ink },
    paragraph: { spacing: { before, after: 100 }, keepNext: true } });
  const file = new Document({
    title, creator: 'Pagoda', description: '',
    styles: {
      default: {
        document: { run: { font, size: 21, color: ink, language: { value: 'en-US', eastAsia: language === 'en' ? 'zh-CN' : language } },
          paragraph: { spacing: { after: 140, line: 288 } } },
        heading1: heading(36, 0), heading2: heading(28, 320), heading3: heading(24, 260),
        heading4: heading(22, 220), heading5: heading(21, 200), heading6: heading(21, 200),
      },
      paragraphStyles: [{ id: 'CodeBlock', name: 'Code block', basedOn: 'Normal', run: { font: mono, size: 18 },
        paragraph: { spacing: { before: 80, after: 160, line: 252 } } }],
      characterStyles: [{ id: 'CodeWords', name: 'Code words', run: { font: mono, size: 19 } }],
    },
    numbering: { config: lists.map(({ start, ordered }, index) => ({ reference: 'list' + index, levels: [{
      level: 0, start, format: ordered ? LevelFormat.DECIMAL : LevelFormat.BULLET, text: ordered ? '%1.' : '•', alignment: AlignmentType.LEFT,
      style: { paragraph: { indent: { left: step, hanging: 360 } } },
    }] })) },
    footnotes,
    sections: [{
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1300, bottom: 1300, left: 1440, right: 1440 } } },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [
        new TextRun({ children: [PageNumber.CURRENT, ' / ', PageNumber.TOTAL_PAGES], size: 17, color: quiet }) ] })] }) },
      children,
    }],
  });
  return new Uint8Array(await Packer.toArrayBuffer(file));
}
