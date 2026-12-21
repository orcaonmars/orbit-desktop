import { createHash } from 'node:crypto';
import type { Attachment, Connection, Message } from '../shared';
import { imageBatchLimit, imageBatchProblem, imageBytes, markdownPhotoReference, uploadReview } from '../upload-sharing';

function receipt(confirmation: string) {
  return createHash('sha256').update(confirmation).digest('hex');
}

function approvedFor(message: Message, connection: Connection) {
  const confirmation = message.attachments && uploadReview(message.attachments, connection)?.confirmation;
  return confirmation && message.uploadReceipt === receipt(confirmation);
}

// Reserve numbers only for the same approved destination. A sliding history window must
// never silently reassign an earlier citation, and a different model starts at one.
function nextPhoto(previous: readonly Message[], connection: Connection) {
  for (let i = previous.length - 1; i >= 0; i--) {
    const turn = previous[i];
    if (turn.role === 'user' && !turn.inherited && !turn.displayOnly && turn.attachments && turn.firstPhoto &&
      Number.isSafeInteger(turn.firstPhoto) && turn.firstPhoto > 0 && approvedFor(turn, connection)) {
      return turn.firstPhoto + turn.attachments.filter(file => file.kind === 'image').length;
    }
  }
  return 1;
}

export function confirmUploads(files: Attachment[], connection: Connection, direct: boolean, confirmed: unknown,
  previous: readonly Message[] = []): Pick<Message, 'attachments' | 'uploadReceipt' | 'firstPhoto'> {
  const review = uploadReview(files, connection);
  if (!review) return {};
  if (!review.confirmation) throw new Error(review.note);
  if (!direct || confirmed !== review.confirmation) throw new Error('Check the files and model before sharing.');
  return { attachments: files, uploadReceipt: receipt(confirmed),
    ...(files.some(file => file.kind === 'image') ? { firstPhoto: nextPhoto(previous, connection) } : {}) };
}

/** Never forward uploaded bytes to a fallback, a different model, or a search tool.
 * Prefer the newest photos if several earlier turns together would overflow the request. */
export function uploadsForReply(messages: Message[], connection: Connection) {
  if (!messages.some(message => message.attachments?.length)) return messages;
  let remaining = imageBatchLimit;
  const recent = recentUsers(messages);
  const result = [...messages];
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (!message.attachments?.length) continue;
    const approved = approvedFor(message, connection);
    if (approved && !recent.has(message)) continue;
    const bytes = imageBytes(message.attachments);
    if (approved && bytes <= remaining) { remaining -= bytes; continue; }
    const note = approved ? '[Earlier images omitted for size.]' : '[Files not shared with this model.]';
    const kept = approved ? message.attachments.filter(file => file.kind !== 'image') : [];
    result[i] = { ...message, text: [message.text, note].filter(Boolean).join('\n\n'), attachments: kept };
  }
  return result;
}

/**
 * Number only the images that survived consent, size, and recency checks. This adds
 * a short legend before the existing image parts, never a file, path or new request.
 * An older unnumbered group makes the response ambiguous: leave it as plain text.
 */
export function photoReply(messages: Message[], connection: Connection, chat: string) {
  const turns = uploadsForReply(messages, connection);
  const recent = recentUsers(turns);
  const groups: NonNullable<Message['photoSources']>['groups'] = [];
  const labeled = [...turns];
  let last = 0;
  for (const [i, turn] of turns.entries()) {
    if (!recent.has(turn)) continue;
    const ids = turn.attachments?.filter(file => file.kind === 'image').map(file => file.id);
    if (!ids?.length) continue;
    const first = turn.firstPhoto;
    if (!turn.uploadReceipt || turn.inherited || !first || !Number.isSafeInteger(first) || first <= last ||
      !Number.isSafeInteger(first + ids.length) || ids.some(id => !/^[a-f0-9]{32}$/.test(id))) return { turns };
    const labels = ids.map((_, index) => 'photo ' + (first + index));
    labeled[i] = { ...turn, text: [turn.text, '[Images in order: ' + labels.join(', ') + '.]'].filter(Boolean).join('\n\n') };
    groups.push({ turn: turn.id, receipt: turn.uploadReceipt, first, ids });
    last = first + ids.length - 1;
  }
  return { turns: labeled, sources: groups.length ? { chat, model: connection.model, groups } : undefined };
}

// Keep only the groups needed to resolve this reply's citations, never image data.
export function mentionedPhotos(sources: Message['photoSources'], text: string) {
  if (!sources) return;
  const mentioned = new Set(Array.from(text.matchAll(markdownPhotoReference), match => Number(match[2])));
  const groups = sources.groups.filter(group => group.ids.some((_, i) => mentioned.has(group.first + i)));
  return groups.length ? { ...sources, groups } : undefined;
}

const limitError = 'These files are too long for one message. Remove some, or split them up.';

export interface UploadReader {
  text(id: string): Promise<string>;
  image(id: string): Promise<{ file: Attachment; data: Buffer }>;
  releaseImage?(data: Buffer): void;
}
type Part = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };

export function fileBlock(file: Attachment, text: string) {
  const name = file.name.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return '<file name="' + name + '"' + (file.pages ? ' pages="' + file.pages + '"' : '') + '>\n' + text + '\n</file>';
}

function recentUsers(messages: readonly Message[]) {
  return new Set(messages.filter(message =>
    message.role === 'user' && message.status !== 'error' && !message.displayOnly && message.id !== '').slice(-6));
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
  let textCount = 0, imageCount = 0;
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
        try {
          imageCount += data.length;
          if (imageCount > imageBatchLimit) throw new Error(imageBatchProblem);
          images.push({ type: 'image_url', image_url: { url: 'data:' + stored.mime + ';base64,' + data.toString('base64') } });
        } finally { reader.releaseImage?.(data); }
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
