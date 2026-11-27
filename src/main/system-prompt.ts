import type { Attachment, MemoryItem, PersonalSettings } from '../shared';
import { fileBlock } from './attachment-turns';

export const defaultReplyStyle = [
  'You are Orbit, a helpful assistant. Answer the question first, then add detail only if it helps.',
  'Write plainly and naturally, like a knowledgeable friend. Keep paragraphs short.',
  'Use headings, lists or tables only when they make the answer easier to scan. Short questions get short answers.',
  "Don't open with praise or filler like \"Great question\" or \"Certainly\". Don't end with a list of offers.",
  "If you're not sure, say so. Put code in fenced blocks with a language tag.",
].join('\n');

export function systemPrompt(options: {
  persona?: string;
  personal?: PersonalSettings;
  memory?: readonly MemoryItem[];
  temporary?: boolean;
  useMemory?: boolean;
  instructions?: string;
  files?: { file: Attachment; text: string }[];
  thread?: string;
}) {
  const memory = !options.temporary && options.useMemory && options.memory?.length
    ? 'Memory:\n' + options.memory.map(item => '- ' + item.text).join('\n') : '';
  const files = options.files?.map(({ file, text }) => fileBlock(file, text)).join('\n\n');
  return [defaultReplyStyle, options.persona, options.personal?.about, options.personal?.reply, memory,
    options.instructions, files, options.thread].filter(Boolean).join('\n\n');
}
