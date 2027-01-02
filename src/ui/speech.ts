import * as en from './locales/en';
import { message as uiText } from './locale';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import type { Root, RootContent } from 'mdast';

const parser = unified().use(remarkParse).use(remarkGfm);
type SpeechNode = Root | RootContent | { type: 'listItem'; children: RootContent[] };

function readNode(node: SpeechNode): string {
  if (node.type === 'code') return uiText(en.speech_code_omitted);
  if (node.type === 'table') return uiText(en.speech_table_omitted);
  if (node.type === 'text' || node.type === 'inlineCode') return node.value;
  if (node.type === 'image' || node.type === 'imageReference') return node.alt ?? '';
  if (node.type === 'break') return ' ';
  if (node.type === 'root' || node.type === 'list' || node.type === 'listItem' || node.type === 'blockquote') {
    return node.children.map(child => readNode(child as SpeechNode)).filter(Boolean).join('\n');
  }
  if (node.type === 'heading' || node.type === 'paragraph' || node.type === 'emphasis'
      || node.type === 'strong' || node.type === 'delete' || node.type === 'link' || node.type === 'linkReference') {
    return node.children.map(child => readNode(child as SpeechNode)).join('');
  }
  return '';
}

export function speakable(text: string) {
  // A deck or a workbook is JSON, which makes no sense aloud.
  return readNode(parser.parse(text.replace(/<(slides|sheets)[\s>][^]*?(?:<\/\1\s*>|$)/gi, '\n\n'))).replace(/\n{3,}/g, '\n\n').trim();
}

export function localVoice(voices: readonly SpeechSynthesisVoice[], language: string) {
  const local = voices.filter(voice => voice.localService);
  return local.find(voice => voice.lang.toLowerCase() === language.toLowerCase())
    ?? local.find(voice => voice.lang.split('-')[0] === language.split('-')[0]) ?? local[0];
}
