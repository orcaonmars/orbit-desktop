/** The same request can hit this limit again even on a healthy connection. */
export class ReplyTooLong extends Error {
  constructor() { super('This reply is too long. Ask for a shorter answer or one section at a time.'); }
}

export function checkReplySize(characters: number, limit = 1_000_000) {
  if (characters > limit) throw new ReplyTooLong();
}

/**
 * A body can still have data queued after the request is aborted. Close pending
 * reads ourselves too, without waiting for the remote side to acknowledge cancel.
 */
export function responseReader(body: ReadableStream<Uint8Array>, signal?: AbortSignal) {
  const reader = body.getReader();
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  if (signal?.aborted) cancel();
  else signal?.addEventListener('abort', cancel, { once: true });
  return {
    async read() {
      signal?.throwIfAborted();
      const part = await reader.read();
      signal?.throwIfAborted();
      return part;
    },
    close() {
      signal?.removeEventListener('abort', cancel);
      cancel();
      reader.releaseLock();
    },
  };
}
