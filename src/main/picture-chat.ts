import { randomUUID } from 'node:crypto';
import { failedPictureUsage, makePicture, pictureIssues } from './picture-maker';
import { estimatePicture, maxPicturePrompt, offeredPictures, type PictureJob, type PictureRequest } from '../pictures';
import { treeOf } from '../tree';
import type { Attachment, Connection, Message, Thread } from '../shared';

/** Checks what the window asked for. The price must still be the one the owner saw. */
export function acceptPicture(value: unknown, connections: readonly Connection[]) {
  const input = (value !== null && typeof value === 'object' ? value : {}) as Partial<PictureRequest>;
  const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
  if (!prompt || prompt.length > maxPicturePrompt) throw new Error('Describe the picture in up to 8,000 characters.');
  const connection = connections.find(item => item.id === input.connectionId);
  const model = connection && offeredPictures(connection).find(item => item.id === input.model);
  if (!connection || !model) throw new Error('Choose an image model again. Nothing was sent.');
  const job = { model: model.id, shape: input.shape, detail: input.detail } as PictureJob;
  const nanoUsd = estimatePicture(prompt, job);
  if (nanoUsd === undefined || nanoUsd !== input.nanoUsd) throw new Error('The price changed. Check it again. Nothing was sent.');
  return { prompt, connection, job };
}

/**
 * Adds the request and its picture to a chat. Both turns are for display only, so no chat model, relay or summary
 * ever gets them. They are saved before the request leaves, so a crash can't hide a possible charge.
 */
export async function addPicture(thread: Thread, { prompt, connection, job, replaces }: {
  prompt: string; connection: Connection; job: PictureJob; replaces?: string;
}, deps: {
  key: string; signal: AbortSignal; save: () => Promise<void>;
  append: (message: Message, parentId?: string | null) => Message;
  store: (bytes: Buffer) => Promise<Attachment>;
}) {
  const nodes = treeOf(thread).nodes;
  const previous = replaces === undefined ? undefined : nodes[replaces];
  if (replaces !== undefined && !previous?.picture) throw new Error('This chat changed. Open it again.');
  const asked = previous?.parentId ? nodes[previous.parentId] : undefined;
  if (!thread.messages.length) thread.title = prompt.split(/\r?\n/)[0].slice(0, 54);
  // The same words again are another answer to the same message. Other words are another version of the message.
  const parentId = asked?.text === prompt ? asked.id
    : deps.append({ id: randomUUID(), role: 'user', text: prompt, status: 'done', displayOnly: true }, asked ? asked.parentId : undefined).id;
  const answer = deps.append({ id: randomUUID(), role: 'assistant', text: '', status: 'streaming', displayOnly: true,
    model: job.model, provider: connection.name, picture: job }, parentId);
  thread.updated = Date.now();
  try {
    await deps.save();
  } catch (error) {
    // Without a saved record nothing is sent.
    answer.status = 'error';
    answer.error = error instanceof Error ? error.message : 'Pagoda could not save this chat.';
    throw error;
  }
  try {
    const made = await makePicture(connection, deps.key, prompt, job, deps.signal);
    answer.usage = made.usage;
    try { answer.attachments = [await deps.store(made.bytes)]; }
    catch { throw new Error(pictureIssues.notSaved); }
    answer.status = 'done';
  } catch (error) {
    answer.usage ??= failedPictureUsage(connection, error);
    answer.status = deps.signal.aborted && !answer.usage?.estimatedUsd ? 'cancelled' : 'error';
    if (answer.status === 'error') answer.error = error instanceof Error ? error.message : pictureIssues.missing;
  }
  thread.updated = Date.now();
  await deps.save();
  return thread;
}
