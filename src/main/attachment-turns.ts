import type { Attachment, Message } from '../shared';

const limitError = 'These files are too long for one message. Remove some, or split them up.';

export interface UploadReader {
  text(id: string): Promise<string>;
  image(id: string): Promise<{ file: Attachment; data: Buffer }>;
}
type Part = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };

export function fileBlock(file: Attachment, text: string) {
  const name = file.name.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return '<file name="' + name + '"' + (file.pages ? ' pages="' + file.pages + '"' : '') + '>\n' + text + '\n</file>';
}

function recentUsers(messages: readonly Message[]) {
  return new Set(messages.filter(message => message.role === 'user' && !message.displayOnly && message.id !== '').slice(-6));
}

export function checkUploadBudget(messages: readonly Message[]) {
  let total = 0;
  for (const message of recentUsers(messages)) {
    for (const upload of message.attachments ?? []) if (upload.kind !== 'image') total += upload.chars ?? 0;
  }
  if (total > 200_000) throw new Error(limitError);
}

export async function attachmentContent(messages: readonly Message[], reader?: UploadReader) {
  checkUploadBudget(messages);
  const recent = recentUsers(messages);
  let textCount = 0;
  const result: (string | Part[])[] = [];
  for (const message of messages) {
    const files = message.role === 'user' ? message.attachments ?? [] : [];
    if (!files.length) { result.push(message.text); continue; }
    if (!recent.has(message) || !reader) {
      result.push([message.text, ...files.map(file => '[earlier file: ' + file.name + ']')].filter(Boolean).join('\n\n'));
      continue;
    }
    const blocks: string[] = [];
    const images: Part[] = [];
    for (const file of files) {
      if (file.kind === 'image') {
        const { data, file: stored } = await reader.image(file.id);
        images.push({ type: 'image_url', image_url: { url: 'data:' + stored.mime + ';base64,' + data.toString('base64') } });
      } else {
        const text = await reader.text(file.id);
        textCount += text.length;
        if (textCount > 200_000) throw new Error(limitError);
        blocks.push(fileBlock(file, text));
      }
    }
    const text = [...blocks, message.text].filter(Boolean).join('\n\n');
    result.push(images.length ? [...(text ? [{ type: 'text' as const, text }] : []), ...images] : text);
  }
  return result;
}
