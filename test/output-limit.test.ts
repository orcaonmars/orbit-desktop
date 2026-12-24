import { describe, expect, it } from 'vitest';
import { consumeNativeStream, consumeStream } from '../src/main/provider';
import { replyWatch } from '../src/continuity-status';

// #247: a reply that stops at the provider's output limit keeps its text and is marked, never treated as finished.
const sse = (...packets: object[]) => packets.map(packet => 'data: ' + JSON.stringify(packet) + '\n\n').join('');
const body = (text: string) => new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new TextEncoder().encode(text)); controller.close(); } });

describe('replies cut off by the output limit', () => {
  it('marks an OpenAI-style length finish and leaves a stop finish alone', async () => {
    const cut = await consumeStream(body(sse({ choices: [{ delta: { content: 'The next step is' }, finish_reason: 'length' }] }) + 'data: [DONE]\n\n'), () => {}, undefined, true);
    expect(cut.content).toBe('The next step is');
    expect(cut.cutOff).toBe(true);
    const done = await consumeStream(body(sse({ choices: [{ delta: { content: 'Done.' }, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n'), () => {}, undefined, true);
    expect(done.content).toBe('Done.');
    expect('cutOff' in done).toBe(false);
  });

  it('marks Anthropic max_tokens and Gemini MAX_TOKENS', async () => {
    const anthropic = await consumeNativeStream('anthropic', body(sse(
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'The next step is' } },
      { type: 'message_delta', delta: { stop_reason: 'max_tokens' } }, { type: 'message_stop' })), () => {});
    expect(anthropic).toMatchObject({ content: 'The next step is', cutOff: true });
    const ended = await consumeNativeStream('anthropic', body(sse(
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Done.' } },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' } }, { type: 'message_stop' })), () => {});
    expect('cutOff' in ended).toBe(false);
    const gemini = await consumeNativeStream('google', body(sse(
      { candidates: [{ content: { parts: [{ text: 'The next step is' }] }, finishReason: 'MAX_TOKENS' }] })), () => {});
    expect(gemini).toMatchObject({ content: 'The next step is', cutOff: true });
  });

  it('tells the owner the reply ends early, after any stop or error status', () => {
    const base = { enabled: true, stallSeconds: 90 };
    expect(replyWatch({ ...base, status: 'done', outputLimit: true })).toEqual({
      label: 'Needs you', detail: 'The model reached its output limit, so this reply ends early. Send a message to continue.', tone: 'attention',
    });
    expect(replyWatch({ ...base, status: 'done' })).toBeUndefined();
    expect(replyWatch({ ...base, status: 'cancelled', outputLimit: true })?.label).toBe('Stopped early');
  });
});
