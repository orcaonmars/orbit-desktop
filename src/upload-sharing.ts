import { maxDraftUploads, presets, requiresWebSearch, type Attachment, type Connection } from './shared';

// Match a standalone reference, not a filename, range, decimal or fragment of another word.
export const photoReference = /(?<![\p{L}\p{N}_/@.\\])photo[ \t]+#?([1-9]\d{0,8})(?![\p{L}\p{N}_/\\]|[.,:][\p{L}\p{N}]|[ \t]*[-\u2013\u2014][ \t]*\d)/giu;
// The same reference in raw Markdown, where a model may embolden only the number: "photo **1**".
export const markdownPhotoReference = /(?<![\p{L}\p{N}_/@.\\])photo[ \t]+(\*{1,2}|_{1,2})?#?([1-9]\d{0,8})\1(?![\p{L}\p{N}_/\\]|[.,:][\p{L}\p{N}]|[ \t]*[-\u2013\u2014][ \t]*\d)/giu;

// A 12 MiB image batch already becomes 16 MiB of base64 before request serialization.
export const imageBatchLimit = 12 * 1024 * 1024;
export const imageBatchProblem = 'Send up to 12 MB of images at a time. Remove a photo or use a smaller copy.';

export function imageBytes(files: readonly Attachment[]) {
  return files.reduce((sum, file) => file.kind !== 'image' ? sum
    : !Number.isSafeInteger(file.size) || file.size <= 0 ? Infinity : sum + file.size, 0);
}

/** The renderer must show and confirm exactly the destination the main process will use. */
export function uploadReview(files: readonly Attachment[], connection?: Connection) {
  if (!files.length) return;
  if (files.length > maxDraftUploads) return { note: files.length + ' files on this PC. Choose up to ' + maxDraftUploads
    + ' per message, with up to 12 MB of photos. Nothing has been sent.' };
  if (!connection) return { note: 'Choose a model before sending files.' };
  if (requiresWebSearch(connection.kind, connection.model)) return { note: 'Choose a model without web search before sharing files.' };
  if (connection.webSearch) return { note: 'Turn off web search before sharing files.' };
  const bytes = imageBytes(files);
  if (bytes && connection.kind === 'codex') return { note: 'Choose a model that accepts images, or remove the photos.' };
  if (bytes > imageBatchLimit) return { note: imageBatchProblem };
  const url = new URL(connection.kind === 'custom' ? connection.url : presets[connection.kind].url);
  const count = files.length === 1 ? '1 file' : files.length + ' files';
  const target = connection.kind === 'codex' ? 'the signed-in CLI' : url.host;
  return {
    note: 'Share ' + count + ' with ' + connection.model + ' at ' + target + ' for up to six turns in this chat.',
    confirmation: JSON.stringify([connection.id, connection.kind, url.href, connection.model, files.map(file => [file.id, file.checksum])]),
  };
}
