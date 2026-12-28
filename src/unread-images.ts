import type { Message } from './shared';

const image = (file: { kind: string }) => file.kind === 'image';

/** The question of a failed reply, when it can be sent without its images: it has words, and no earlier message would bring images along. */
export function questionWithImages(messages: readonly Message[], reply: Message): Message | undefined {
  const at = messages.indexOf(reply) - 1, asked = messages[at];
  return asked?.role === 'user' && asked.text.trim() && asked.attachments?.some(image) && !asked.photoBatch
    && !messages.slice(0, at).some(message => message.attachments?.some(image)) ? asked : undefined;
}

/** The same question as a new branch, with its new words and, if asked, without its images. Other files stay. */
export function rewritten(previous: Message, id: string, text: string, withoutImages = false): Message {
  if (!withoutImages) return { ...previous, id, text };
  const { attachments, firstPhoto: _first, ...rest } = previous, kept = attachments?.filter(file => !image(file));
  return { ...rest, ...(kept?.length ? { attachments: kept } : {}), id, text };
}
