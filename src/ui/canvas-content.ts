import { unified } from 'unified';
import remarkParse from 'remark-parse';
import { drawingKind } from '../drawing-kind';
import { visualFence } from '../visual';
import type { DrawingKind, Message } from '../shared';

export interface CanvasItem {
  key: string;
  kind: 'code' | DrawingKind | 'document' | 'page';
  source: string;
  language: string;
  fileName?: string;
}

const parser = unified().use(remarkParse);

function fileName(meta?: string | null) {
  const original = meta?.match(/(?:^|\s)(?:file(?:name)?=)?(?:"([^"]+)"|([^\s]+\.[\w-]+))(?=\s|$)/i);
  const name = (original?.[1] ?? original?.[2])?.split(/[\\/]/).at(-1);
  return name && /^[^<>:"/\\|?*\p{Cc}]{1,120}$/u.test(name) ? name : undefined;
}

export const isDrawing = (kind: CanvasItem['kind']): kind is DrawingKind => kind === 'diagram' || kind === 'chart';

export function codeCanvas(source: string, language: string, name?: string): CanvasItem {
  const kind = /^(html|svg)$/i.test(language) ? 'page' : drawingKind(language) ?? 'code';
  const key = name ? 'file:' + name.toLowerCase() : 'code:' + language + ':' + source.split('\n')[0].trim();
  return { key, kind, source, language, fileName: name };
}

export function codeCanvases(markdown: string): CanvasItem[] {
  const result: CanvasItem[] = [];
  function visit(node: { type: string; children?: unknown[]; lang?: string | null; meta?: string | null; value?: string }) {
    // A visual runs where it stands in the reply, with libraries that Canvas doesn't have.
    if (node.type === 'code' && visualFence(node.lang ?? '', node.meta)) return;
    if (node.type === 'code' && typeof node.value === 'string') {
      result.push(codeCanvas(node.value, node.lang ?? 'text', fileName(node.meta)));
    } else {
      for (const child of node.children ?? []) {
        if (child && typeof child === 'object' && 'type' in child && typeof child.type === 'string') {
          visit(child as Parameters<typeof visit>[0]);
        }
      }
    }
  }
  visit(parser.parse(markdown));
  return result;
}

export function replyCanvas(markdown: string): CanvasItem | undefined {
  return codeCanvases(markdown)[0] ?? (markdown.length >= 600
    ? { key: 'document', kind: 'document', source: markdown, language: 'markdown' } : undefined);
}

export function canvasVersions(messages: readonly Message[], item: CanvasItem): CanvasItem[] {
  const result: CanvasItem[] = [];
  for (const message of messages) {
    if (message.role !== 'assistant') continue;
    const version = item.kind === 'document' ? replyCanvas(message.text)
      : codeCanvases(message.text).find(entry => entry.key === item.key);
    if (version?.key === item.key && result.at(-1)?.source !== version.source) result.push(version);
  }
  if (!result.some(version => version.source === item.source)) result.push(item);
  return result;
}

export function latestCanvas(messages: readonly Message[]): CanvasItem | undefined {
  for (const message of [...messages].reverse()) {
    if (message.role !== 'assistant') continue;
    const item = replyCanvas(message.text);
    if (item) return item;
  }
  return undefined;
}
