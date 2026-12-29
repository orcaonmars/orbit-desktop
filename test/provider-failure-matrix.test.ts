import { afterEach, expect, it, vi } from 'vitest';
import { streamChat } from '../src/main/provider';
import { presets, type Connection, type ProviderKind } from '../src/shared';

const httpKinds = (Object.keys(presets) as ProviderKind[]).filter(kind => kind !== 'codex');
const message = [{ id: 'note', role: 'user' as const, text: '旅行笔记 🌙' }];
const headers = { 'content-type': 'text/event-stream' };
const frame = (text: string) => new TextEncoder().encode(
  'data: ' + JSON.stringify({ choices: [{ delta: { content: text } }] }) + '\n\n');

afterEach(() => vi.unstubAllGlobals());

it('keeps the complete prefix without retrying an oversized reply', async () => {
  const server: Connection = { id: 'size', kind: 'custom', name: 'Local', model: 'demo', url: 'https://fixture.invalid/v1' };
  for (const size of [1_000_001, 2_000_001]) {
    for (const prefix of ['', 'First paragraph.']) {
      const fetch = vi.fn(async () => new Response(new ReadableStream({
        start(controller) {
          if (prefix) controller.enqueue(frame(prefix));
          controller.enqueue(frame('a'.repeat(size)));
          controller.close();
        },
      }), { headers }));
      vi.stubGlobal('fetch', fetch);
      const chunks: string[] = [];
      await expect(streamChat(server, undefined, message, new AbortController().signal, text => chunks.push(text)))
        .rejects.toThrow('This reply is too long. Ask for a shorter answer or one section at a time.');
      expect(fetch).toHaveBeenCalledOnce();
      expect(chunks.join('')).toBe(prefix);
    }
  }
});

for (const kind of httpKinds) {
  const connection: Connection = { id: 'demo', kind, model: 'demo', name: presets[kind].label,
    url: kind === 'custom' ? 'https://fixture.invalid/v1' : presets[kind].url };
  const send = (onDelta: (text: string) => void, signal = new AbortController().signal) =>
    streamChat(connection, undefined, message, signal, onDelta);

  it.each([[401, /key/i], [429, /limit/i], [503, /unavailable/i]] as const)(
    kind + ' reports HTTP %i without issuing a second request', async (status, wording) => {
      const fetch = vi.fn(async () => new Response('{"error":"fixture"}', { status }));
      vi.stubGlobal('fetch', fetch);
      const chunk = vi.fn();
      await expect(send(chunk)).rejects.toThrow(wording);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(chunk).not.toHaveBeenCalled();
    });

  it(kind + ' preserves the delivered prefix after disconnection; an explicit retry is independent', async () => {
    const fetch = vi.fn()
      .mockImplementationOnce(async () => {
        let first = true;
        return new Response(new ReadableStream({
          pull(controller) {
            if (first) { first = false; controller.enqueue(frame('第一段 🌙')); }
            else controller.error(new TypeError('Fixture network disconnected'));
          },
        }, { highWaterMark: 0 }), { headers });
      })
      .mockImplementationOnce(async () => new Response(new TextDecoder().decode(frame('第二次')) + 'data: [DONE]\n\n', { headers }));
    vi.stubGlobal('fetch', fetch);
    const chunks: string[] = [];
    await expect(send(part => chunks.push(part))).rejects.toThrow(/cut off|ended|interrupted/i);
    expect(chunks).toEqual(['第一段 🌙']);
    expect(fetch).toHaveBeenCalledTimes(1);
    const retryChunks: string[] = [];
    expect((await send(part => retryChunks.push(part))).content).toBe('第二次');
    expect(retryChunks).toEqual(['第二次']);
    expect(chunks).toEqual(['第一段 🌙']);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it(kind + ' maps synthetic timeout and Stop aborts without contacting the service', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await expect(send(() => {}, AbortSignal.abort(new DOMException('Fixture deadline', 'TimeoutError')))).rejects.toThrow(/too long/i);
    await expect(send(() => {}, AbortSignal.abort())).rejects.toThrow('Stopped.');
    expect(fetch).not.toHaveBeenCalled();
  });
}
