import { responseReader } from './response-reader';
import { HttpStatusError, UnreachedError, mayBeBilled, providerError } from './provider';
import { neverReached, reachErrorMessage } from '../friendly-error';
import { pictureModels, type PictureJob, type PictureModel } from '../pictures';
import type { Connection, ReplyUsage } from '../shared';

export const pictureIssues = {
  refused: 'The provider refused to make this picture. Describe it differently, then try again.',
  missing: 'The provider answered without a picture. It may still charge for the request.',
  tooLarge: 'The picture was too large for Pagoda to receive. The provider may still charge for it.',
  notSaved: 'The picture was made, but Pagoda couldn’t save it on this PC. Free up some space first.',
} as const;

/** A picture that failed after the service may have charged for it. */
export class PictureError extends Error {
  constructor(message: string, readonly usage: ReplyUsage) { super(message); }
}

type Json = Record<string, unknown>;
const object = (value: unknown): Json => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Json : {};
const list = (value: unknown) => Array.isArray(value) ? value.map(object) : [];
const count = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;

/** Room for a 20 MB picture, which is a third longer as text, and a few drafts beside it. */
const replyLimit = 48 * 1024 * 1024;
const blocked = /SAFETY|PROHIBITED|BLOCKLIST|RECITATION|SPII/;

async function read(response: Response, limit: number, signal: AbortSignal) {
  if (!response.body) return '';
  const reader = responseReader(response.body, signal);
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return Buffer.concat(parts).toString('utf8');
      size += chunk.value.length;
      if (size > limit) return undefined;
      parts.push(chunk.value);
    }
  } finally { reader.close(); }
}

function usageOf(model: PictureModel, input?: number, output?: number, beside = 0): ReplyUsage {
  if (input === undefined || output === undefined || beside > output) return { costUnknown: true };
  return { input, output, total: input + output,
    estimatedUsd: (input * model.input + beside * model.text + (output - beside) * model.picture) / 1e9 };
}

/** The type comes from the bytes, not from what the service says they are. */
function decode(value: unknown) {
  if (typeof value !== 'string') return;
  const bytes = Buffer.from(value, 'base64');
  return bytes.length > 12 && (bytes.readUInt32BE(0) === 0x89504e47 || bytes.readUIntBE(0, 3) === 0xffd8ff) ? bytes : undefined;
}

function openAiReply(reply: Json, model: PictureModel) {
  const usage = object(reply.usage);
  return { bytes: decode(list(reply.data)[0]?.b64_json), refused: false,
    usage: usageOf(model, count(usage.input_tokens), count(usage.output_tokens)) };
}

function googleReply(reply: Json, model: PictureModel) {
  const usage = object(reply.usageMetadata);
  const all = count(usage.candidatesTokenCount), thought = count(usage.thoughtsTokenCount) ?? 0;
  const pictures = list(usage.candidatesTokensDetails).filter(item => item.modality === 'IMAGE').map(item => count(item.tokenCount) ?? 0);
  // Without a breakdown every token counts at the picture rate, which is the higher one.
  const words = all !== undefined && pictures.length ? Math.max(0, all - pictures.reduce((sum, value) => sum + value, 0)) : 0;
  const candidate = list(reply.candidates)[0] ?? {};
  // A thinking model may include drafts, marked as thoughts. The last other picture is the finished one.
  const bytes = list(object(candidate.content).parts).filter(part => part.thought !== true)
    .map(part => decode(object(part.inlineData).data)).filter(Boolean).at(-1);
  return { bytes, refused: object(reply.promptFeedback).blockReason !== undefined || blocked.test(String(candidate.finishReason ?? '')),
    usage: usageOf(model, count(usage.promptTokenCount), all === undefined ? undefined : all + thought, thought + words) };
}

/** Sends one request, once. Nothing here repeats it. */
export async function makePicture(connection: Connection, key: string, prompt: string, job: PictureJob, stop: AbortSignal,
  timeoutMs = 300_000): Promise<{ bytes: Buffer; usage: ReplyUsage }> {
  const model = pictureModels.find(item => item.id === job.model && item.kind === connection.kind);
  if (!model) throw new UnreachedError('Choose an image model.');
  const google = model.kind === 'google';
  const url = google ? 'https://generativelanguage.googleapis.com/v1beta/models/' + model.id + ':generateContent'
    : 'https://api.openai.com/v1/images/generations';
  const body = google ? {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { responseModalities: ['IMAGE'],
      imageConfig: { aspectRatio: { square: '1:1', wide: '3:2', tall: '2:3' }[job.shape], imageSize: job.detail } },
  } : { model: model.id, prompt, n: 1, size: { square: '1024x1024', wide: '1536x1024', tall: '1024x1536' }[job.shape],
    quality: job.detail, output_format: 'png' };
  const signal = AbortSignal.any([stop, AbortSignal.timeout(timeoutMs)]);
  const uncounted: ReplyUsage = { costUnknown: true };
  let text: string | undefined;
  try {
    // Nothing has left this PC yet.
    if (stop.aborted) throw new UnreachedError('Stopped.');
    const response = await fetch(url, { method: 'POST', redirect: 'error', signal, body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...(google ? { 'x-goog-api-key': key } : { Authorization: 'Bearer ' + key }) } });
    if (!response.ok) {
      const detail = await read(response, 64 * 1024, AbortSignal.any([signal, AbortSignal.timeout(3000)])).catch(() => '') ?? '';
      throw new HttpStatusError(detail.includes('moderation_blocked') ? pictureIssues.refused
        : providerError(connection.name, response.status, detail), response.status);
    }
    text = await read(response, replyLimit, signal);
  } catch (error) {
    if (error instanceof HttpStatusError || error instanceof UnreachedError) throw error;
    if (stop.aborted) throw new PictureError('Stopped.', uncounted);
    if (signal.aborted) throw new PictureError(connection.name + ' took too long to respond. Try again in a moment.', uncounted);
    const message = reachErrorMessage(error, connection.name) ?? providerError(connection.name);
    throw neverReached(error) ? new UnreachedError(message) : new PictureError(message, uncounted);
  }
  if (text === undefined) throw new PictureError(pictureIssues.tooLarge, uncounted);
  let reply: Json;
  try { reply = object(JSON.parse(text)); } catch { throw new PictureError(pictureIssues.missing, uncounted); }
  const { bytes, usage, refused } = google ? googleReply(reply, model) : openAiReply(reply, model);
  if (!bytes) throw new PictureError(refused ? pictureIssues.refused : pictureIssues.missing, usage);
  return { bytes, usage };
}

/** What a failed picture may have cost. A plain refusal costs nothing. */
export function failedPictureUsage(connection: Connection, error: unknown): ReplyUsage | undefined {
  return error instanceof PictureError ? error.usage : mayBeBilled(connection, error) ? { costUnknown: true } : undefined;
}
