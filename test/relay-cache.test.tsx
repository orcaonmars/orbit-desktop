import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { presets, type Connection, type Message } from '../src/shared';
import { relayCache, relayRoute, relayTarget, type RelayRoute } from '../src/relay';
import { RelayCooldowns, RelayTurn } from '../src/main/relay-policy';
import { preview } from '../src/main/relay-chat';
import { HttpStatusError, streamChat } from '../src/main/provider';
import RelaySettings from '../src/ui/relay-settings';
import RelayDialog from '../src/ui/relay-review';

const primary: Connection = { id: 'local', name: 'Desk', kind: 'ollama', model: 'small', url: presets.ollama.url };
const direct: Connection = { id: 'direct', name: 'Direct', kind: 'anthropic', model: 'text', url: presets.anthropic.url, keyMask: '••••' };
const gateway: Connection = { ...direct, id: 'gateway', name: 'Gateway', kind: 'openrouter', model: 'anthropic/example', url: presets.openrouter.url };
const saved = [primary, direct, gateway];
const route: RelayRoute = { enabled: true, carry: 'light', order: saved.map(connection => relayTarget(connection)!) };
const standby = new RelayCooldowns();
const messages: Message[] = [{ id: 'not-for-sharing', role: 'user', text: 'Explain the map.' }];
const event = (type: string, extra = {}) => 'data: ' + JSON.stringify({ type, ...extra }) + '\n\n';
const start = event('message_start', { message: { role: 'assistant', content: [], usage: {
  input_tokens: 21, cache_creation_input_tokens: 30, cache_read_input_tokens: 4096 } } });
const block = event('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
const begin = start + event('ping') + block + event('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'North' } });
const end = event('content_block_stop', { index: 0 });
const reason = (stop_reason = 'end_turn') => event('message_delta', { delta: { stop_reason }, usage: { output_tokens: 10 } });
const done = event('message_stop');
const reply = (value: string) => new Response(value, { headers: { 'content-type': 'text/event-stream' } });
const answer = 'data: {"choices":[{"delta":{"content":"North"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';

afterEach(() => vi.unstubAllGlobals());

function example(response: Response) {
  const request = vi.fn(async (_url: string, _options: RequestInit) => response);
  vi.stubGlobal('fetch', request);
  const cancel = new AbortController();
  const report = vi.fn();
  const text = vi.fn();
  const send = (connection = direct, cache: true | undefined = true, relay = true, turns = messages) =>
    streamChat(connection, undefined, turns, cancel.signal, text, 'Read the map.', undefined, undefined, undefined,
      { change: () => {}, cache, relay, usage: report });
  const body = () => JSON.parse(String(request.mock.calls[0][1].body));
  return { request, body, text, report, send, cancel };
}

it('requests writes only after opt-in, includes the warning before approval, and refuses stale approvals', () => {
  const base = RelayTurn.start(route, saved, primary, standby)!;
  expect(base.offer('rate', 20)?.cache).toBeUndefined();
  for (const cache of [false, 1, 'true', {}, null])
    expect(relayRoute({ ...route, cache }, saved)).toBeUndefined();
  const enabled = { ...route, cache: true as const };
  const turn = RelayTurn.start(enabled, saved, primary, standby)!;
  const offer = turn.offer('outage', 200)!;
  const share = preview(offer, 'light', { messages, carried: 15, full: 18, required: 20, summarized: 0, system: 'Read the map.' }, false);
  expect(share.cache).toBe(true);
  const html = renderToStaticMarkup(<RelayDialog review={{ chat: 'x', token: 't', share }} answer={vi.fn()}/>);
  expect(html).toContain('Writes can cost extra');
  expect(html).toContain('five minutes');
  expect(html).toContain('Reuse refreshes the timer');
  expect(visibleSettings(route)).not.toContain('checked=""');
  expect(visibleSettings(enabled)).toContain('checked=""');
  expect(turn.accept(offer, route, saved)).toBeUndefined();
});

function visibleSettings(savedRoute: RelayRoute) {
  return renderToStaticMarkup(<RelaySettings connections={saved} disabled={false} commit={vi.fn()} saved={savedRoute}/>);
}

it('requests only the reviewed direct text with a temporary cache and reports actual reads without inventing a price', async () => {
  const app = example(reply(begin + end + reason() + done));
  await expect(app.send()).resolves.toMatchObject({ content: 'North', calls: [], tokens: 4157 });
  expect(app.request).toHaveBeenCalledOnce();
  expect(app.request.mock.calls[0][0]).toBe(presets.anthropic.url + '/messages');
  expect(app.request.mock.calls[0][1].redirect).toBe('error');
  expect(app.body()).toEqual({ model: 'text', system: 'Read the map.', stream: true, max_tokens: 16_384,
    messages: [{ role: 'user', content: 'Explain the map.' }], cache_control: { type: 'ephemeral' } });
  expect(app.text).toHaveBeenCalledWith('North');
  expect(app.report).toHaveBeenCalledWith({ total: 4157, input: 4147, cached: 4096, output: 10 });
});

it('uses gateway cache hints only for supported model IDs and never changes an ordinary request', async () => {
  const supported = example(reply(answer));
  await supported.send(gateway);
  expect(supported.request.mock.calls[0][0]).toBe(presets.openrouter.url + '/chat/completions');
  expect(supported.body().cache_control).toEqual({ type: 'ephemeral' });
  expect(supported.body().tools).toBeUndefined();
  for (const target of [direct, gateway]) {
    const app = example(reply(answer));
    await streamChat(target, undefined, messages, app.cancel.signal, app.text);
    expect(app.request.mock.calls[0][0]).toBe(target.url + '/chat/completions');
    expect(app.body()).not.toHaveProperty('cache_control');
  }
  const blocked = example(reply(answer));
  for (const wrong of [primary, { ...direct, kind: 'custom' as const }, { ...direct, url: 'https://other.example' },
    { ...gateway, model: 'unrelated/example' }, { ...gateway, model: 'anthropic/example:online' }]) {
    expect(relayCache(wrong)).toBeUndefined();
    await expect(blocked.send(wrong)).rejects.toThrow();
  }
  await expect(blocked.send(direct, true, false)).rejects.toThrow();
  await expect(blocked.send(direct, true, true, [{ ...messages[0], role: 'tool' }])).rejects.toThrow();
  expect(blocked.request).not.toHaveBeenCalled();
});

it('explains an oversized cached answer without requesting a second reply', async () => {
  const app = example(reply(begin + event('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'a'.repeat(1_000_000) } })));
  await expect(app.send()).rejects.toThrow('Ask for a shorter answer');
  expect(app.text.mock.calls).toEqual([['North']]);
  expect(app.request).toHaveBeenCalledOnce();
  expect(app.report).not.toHaveBeenCalled();
});

it('stops incomplete, refused, hidden and tool streams without offering a new service or trusting partial usage', async () => {
  for (const text of [begin, begin + done, begin + end + done, begin + end + reason('max_tokens') + done,
    begin + end + reason('refusal') + done, begin + end + reason() + done.trim(),
    begin + event('error', { error: { code: 503, message: 'Overloaded' } }),
    start + event('content_block_start', { index: 0, content_block: { type: 'tool_use' } }),
    begin + event('content_block_delta', { index: 0, delta: { type: 'thinking_delta', thinking: 'Hidden' } })]) {
    const app = example(reply(text));
    const result = await app.send().then(() => null, e => e);
    expect(result).toBeInstanceOf(Error);
    expect(result).not.toBeInstanceOf(HttpStatusError);
    expect(app.request).toHaveBeenCalledOnce();
    expect(app.report).not.toHaveBeenCalled();
  }
  const refused = example(new Response('{"error":{"type":"overloaded_error"}}', { status: 529 }));
  await expect(refused.send()).rejects.toMatchObject({ relay: 'outage', interrupted: false });
  const stopped = example(reply(begin + end + reason() + done));
  stopped.text.mockImplementation(() => stopped.cancel.abort());
  await expect(stopped.send()).rejects.toThrow('Stopped.');
  expect(stopped.report).not.toHaveBeenCalled();
});

it('discards a complete omitted-thinking envelope before the visible answer and never exposes its signature', async () => {
  const first = event('content_block_start', { index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } });
  const shell = event('content_block_delta', { index: 0, delta: { type: 'thinking_delta', thinking: '' } });
  const seal = event('content_block_delta', { index: 0, delta: { type: 'signature_delta', signature: 'opaque' } });
  const part = first + shell + seal;
  const tail = (begin.slice(start.length) + end).replaceAll('"index":0', '"index":1') + reason() + done;
  const app = example(reply(start + part + end + tail));
  const answer = await app.send();
  expect(answer).toEqual({ content: 'North', calls: [], tokens: 4157 });
  expect(app.text.mock.calls).toEqual([['North']]);
  expect(JSON.stringify([answer, app.report.mock.calls, app.body()])).not.toContain('opaque');
  for (const malformed of [first, first + shell, first + seal, part + seal, part + shell,
    part.replace('"thinking":""', '"thinking":"Hidden"'), first + shell.replace('"thinking":""', '"thinking":"Hidden"') + seal]) {
    const blocked = example(reply(start + malformed + end + tail));
    await expect(blocked.send()).rejects.toThrow();
    expect(blocked.text).not.toHaveBeenCalled();
    expect(blocked.report).not.toHaveBeenCalled();
  }
});
