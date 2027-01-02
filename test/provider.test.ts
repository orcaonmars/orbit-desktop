import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it, vi } from 'vitest';
import { consumeStream, listModels, providerError, probeLocalModels, providerUrl, sendSetupTest, streamChat } from '../src/main/provider';
import { presets, type Connection } from '../src/shared';
import { noImagesMessage } from '../src/friendly-error';

let server: ReturnType<typeof createServer> | undefined;
async function endpoint(handler: RequestListener): Promise<Connection> {
  server = createServer(handler);
  await new Promise<void>(done => server!.listen(0, '127.0.0.1', done));
  return { id: '', kind: 'custom', name: 'Mock', url: 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/v1', model: 'mock' };
}
afterEach(async () => {
  if (!server) return;
  await new Promise<void>(done => { server!.close(() => done()); server!.closeAllConnections(); });
  server = undefined;
});
function byteStream(value: string) {
  return new ReadableStream<Uint8Array>({ start(controller) {
    for (const byte of new TextEncoder().encode(value)) controller.enqueue(new Uint8Array([byte]));
    controller.close();
  } });
}
it.each([
  ['lmstudio', '', true],
  ['openai', '', true],
  ['custom', 'http://127.0.0.1:1234/v1/', true],
  ['custom', 'http://127.0.0.1:1234/other', false],
  ['custom', 'https://example.test/v1', false],
  ['google', '', true],
  ['anthropic', '', true],
  ['ollama', '', true],
  ['openrouter', '', false],
] as const)('requests stream usage only at known compatible endpoints (%s %s)', async (kind, url, enabled) => {
  const connection: Connection = { id: 'local', kind, name: 'Test', url, model: 'local' };
  const send = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_, init) => {
    const body = JSON.parse(String(init?.body));
    const usage = body.stream_options?.include_usage ? 'data: {"choices":[],"usage":{"total_tokens":101}}\n\n' : '';
    return new Response('data: {"choices":[{"delta":{"content":"24"}}]}\n\n' + usage + 'data: [DONE]\n\n',
      { headers: { 'content-type': 'text/event-stream' } });
  });
  try {
    const result = await streamChat(connection, undefined, [], AbortSignal.timeout(1000), () => {});
    const body = JSON.parse(String(send.mock.calls[0][1]?.body));
    expect(body.stream_options).toEqual(enabled ? { include_usage: true } : undefined);
    expect(result.content).toBe('24');
    expect(result.tokens).toBe(enabled ? 101 : undefined);
  } finally { send.mockRestore(); }
});
it('leaves out a reply that was stopped before its first word', async () => {
  const send = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('data: {"choices":[{"delta":{"content":"24"}}]}\n\ndata: [DONE]\n\n',
    { headers: { 'content-type': 'text/event-stream' } }));
  try {
    await streamChat({ id: 'local', kind: 'lmstudio', name: 'Test', url: '', model: 'local' }, undefined, [{ id: 'a', role: 'user', text: 'One' },
      { id: 'b', role: 'assistant', text: '', status: 'cancelled' }, { id: 'c', role: 'user', text: 'Two' }, { id: 'd', role: 'assistant', text: 'Tw', status: 'cancelled' },
      { id: 'e', role: 'user', text: 'Go on' }], AbortSignal.timeout(1000), () => {});
    expect(JSON.parse(String(send.mock.calls[0][1]?.body)).messages.map((turn: { content: string }) => turn.content)).toEqual(['One', 'Two', 'Tw', 'Go on']);
  } finally { send.mockRestore(); }
});
it('uses fixed presets and rejects credentials, file URLs and query arguments', () => {
  expect(providerUrl('google', 'https://unused.invalid')).toBe('https://generativelanguage.googleapis.com/v1beta/openai');
  for (const value of ['file:///tmp', 'https://user:pw@localhost', 'https://localhost/?q=1']) {
    expect(() => providerUrl('custom', value)).toThrow();
  }
});
it('only permits cleartext on the local machine', () => {
  for (const url of ['http://server.test/v1', 'http://localhost.example.org', 'http://192.168.1.17/v1']) {
    expect(() => providerUrl('custom', url)).toThrow('HTTPS');
  }
  for (const url of ['http://localhost:9000', 'http://[::1]:9000', 'http://127.0.0.1:1234/v1']) {
    expect(providerUrl('custom', url)).toEqual(url);
  }
});

it('lists and deduplicates models from the chosen endpoint', async () => {
  const connection = await endpoint((req, res) => {
    expect(req.url).toBe('/v1/models');
    res.end(JSON.stringify({ data: [{ id: 'fixture' }, { id: 'fixture' }, { id: 42 }] }));
  });
  expect(await listModels(connection)).toEqual(['fixture']);
});
it('probes just the two documented unauthenticated loopback model lists', async () => {
  const visited: string[] = [];
  const connection = await endpoint((req, res) => {
    expect(req.headers.authorization).toBeUndefined();
    res.end(JSON.stringify(req.url === '/v1/models'
      ? { data: [{ id: 'local-lm' }, { id: '' }] }
      : { models: [{ name: 'local-ollama' }, { model: 'local-ollama' }, { model: 'small' }] }));
  });
  const relay: typeof fetch = (input, init) => {
    const url = new URL(String(input));
    visited.push(url.href);
    return fetch(new URL(url.pathname, connection.url), init);
  };
  expect(await probeLocalModels('lmstudio', relay)).toEqual(['local-lm']);
  expect(await probeLocalModels('ollama', relay)).toEqual(['local-ollama', 'small']);
  expect(visited).toEqual(['http://127.0.0.1:1234/v1/models', 'http://127.0.0.1:11434/api/tags']);
});
it('times out a slow local model list', async () => {
  const connection = await endpoint(() => {});
  const relay: typeof fetch = (_input, init) => fetch(connection.url + '/models', init);
  await expect(probeLocalModels('lmstudio', relay)).rejects.toThrow('too long');
});
it('sends the one-line setup test and returns the actual reply', async () => {
  const connection = await endpoint(async (req, res) => {
    expect(req.method).toBe('POST');
    expect(req.url).toBe('/v1/chat/completions');
    let body = '';
    for await (const chunk of req) body += chunk;
    expect(JSON.parse(body)).toEqual({
      model: 'mock', stream: true, messages: [{ role: 'user', content: 'Say hello in one short sentence.' }],
    });
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end('data: {"choices":[{"delta":{"content":"Hello from the fixture."}}]}\n\ndata: [DONE]\n\n');
  });
  expect(await sendSetupTest(connection)).toBe('Hello from the fixture.');
});
it('gives a local model 90 seconds to load, and a hosted one 20', async () => {
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  const waits = async (kind: 'ollama' | 'openai') => {
    timeout.mockClear();
    await sendSetupTest({ id: '', name: 'Test', kind, url: presets[kind].url, model: 'demo' }, 'not-a-real-key').catch(() => undefined);
    return timeout.mock.calls[0][0];
  };
  vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
  try { expect([await waits('ollama'), await waits('openai')]).toEqual([90_000, 20_000]); }
  finally { vi.unstubAllGlobals(); timeout.mockRestore(); }
});
it.each([[401, 'rejected the API key'], [429, 'rate limited'], [503, 'unavailable']])('classifies HTTP %i safely', async (status, reason) => {
  const connection = await endpoint((_req, res) => { res.statusCode = status; res.end('mock body'); });
  await expect(listModels(connection)).rejects.toThrow(reason);
});
it('refuses redirects', async () => {
  const connection = await endpoint((_req, res) => { res.writeHead(302, { Location: '/wrong' }); res.end(); });
  await expect(listModels(connection)).rejects.toThrow('configured model server');
});
it('streams split UTF-8 and CRLF, with usage', async () => {
  const chunks: string[] = [];
  const input = 'data: {"choices":[{"delta":{"content":"Pagoda ✨"}}]}\r\n\r\ndata: {"usage":{"total_tokens":12}}\n\ndata: [DONE]\n\n';
  expect(await consumeStream(byteStream(input), value => chunks.push(value))).toEqual({ content: 'Pagoda ✨', calls: [], tokens: 12 });
  expect(chunks).toEqual(['Pagoda ✨']);
});
it('rejects malformed streaming JSON', async () => {
  await expect(consumeStream(byteStream('data: nope\n\n'), () => {})).rejects.toThrow('invalid streaming response');
});
it('aborts a live mock SSE response', async () => {
  const connection = await endpoint((req, res) => {
    expect(req.url).toBe('/v1/chat/completions');
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write('data: {"choices":[{"delta":{"content":"first"}}]}\n\n');
  });
  const controller = new AbortController();
  const chunks: string[] = [];
  await expect(streamChat(connection, undefined, [], controller.signal, value => { chunks.push(value); controller.abort(); })).rejects.toThrow();
  expect(chunks).toEqual(['first']);
});

it.each(['reasoning_content', 'reasoning'])('streams %s separately from the answer', async field => {
  const answer: string[] = [];
  const reasoning: string[] = [];
  const packet = (delta: object) => 'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\n';
  const result = await consumeStream(byteStream(packet({ [field]: 'Reasoning' }) + packet({ content: 'Answer' })),
    part => answer.push(part), part => reasoning.push(part));
  expect(result).toMatchObject({ content: 'Answer', thinking: 'Reasoning' });
  expect(reasoning).toEqual(['Reasoning']);
  expect(answer).toEqual(['Answer']);
});

const tooLongChat = 'This chat is too long for the model at Mock. Summarize it or choose a model with more room.';
const noToolsModel = 'The model at Mock can’t use tools. Choose another or use Text block fallback in Settings > Models.';

it.each([
  [undefined, '', "Can’t reach Mock. Make sure it’s running, then try again."],
  [409, 'no models loaded', 'Mock is running, but no model is loaded. Load one, then try again.'],
  [401, '', "Mock turned down the API key. Check it in Settings > Models."],
  [403, '', "Mock turned down the API key. Check it in Settings > Models."],
  [429, '', "Mock says you’ve hit a limit. Wait a minute, then try again."],
  [400, 'This model does not support images', noImagesMessage],
  [400, '{"error":{"message":"API key expired. Please renew the API key.","status":"INVALID_ARGUMENT"}}',
    "Mock turned down the API key. Check it in Settings > Models."],
  [400, '{"error":{"message":"API key not valid. Please pass a valid API key."}}', "Mock turned down the API key. Check it in Settings > Models."],
  [400, '{"error":{"message":"The api_key field is optional for this model."}}', "Mock rejected the request. Check the model in Settings > Models."],
  [400, "This model's maximum context length is 8192 tokens. However, your messages resulted in 9001 tokens.", tooLongChat],
  [400, '{"error":{"message":"prompt is too long: 210000 tokens > 200000 maximum"}}', tooLongChat],
  [400, '{"error":"the request exceeds the available context size, try increasing it"}', tooLongChat],
  [413, '{"error":{"message":"file too large"}}', 'Mock rejected the request. Check the model in Settings > Models.'],
  [400, '{"error":"registry.ollama.ai/library/gemma:2b does not support tools"}', noToolsModel],
  [404, '{"error":{"message":"No endpoints found that support tool use."}}', noToolsModel],
  [404, '{"error":{"message":"No endpoints found that support image input"}}', noImagesMessage],
  [400, '{"error":{"message":"Invalid value for tools[0].name"}}', 'Mock rejected the request. Check the model in Settings > Models.'],
])('explains provider failures without reflecting the response', (status, detail, message) => {
  expect(providerError('Mock', status, detail)).toBe(message);
});


it('explains a wrong endpoint and a closed loopback listener', async () => {
  const connection = await endpoint((_request, response) => {
    response.statusCode = 404;
    response.end('unused route');
  });
  await expect(streamChat(connection, undefined, [], AbortSignal.timeout(1000), () => {}))
    .rejects.toThrow("Couldn’t find the model server at that address. Check the address and model in Settings > Models.");
  await new Promise<void>(resolve => { server!.close(() => resolve()); server!.closeAllConnections(); });
  server = undefined;
  await expect(streamChat(connection, undefined, [], AbortSignal.timeout(1000), () => {}))
    .rejects.toThrow('Nothing answered at Mock. If it runs on this PC, start it, then try again.');
});

it('handles hosted-style unauthorized replies through a loopback test double', async () => {
  const value = ['local', 'fixture'].join('-');
  const connection = await endpoint((request, response) => {
    expect(request.headers.authorization).toBe('Bearer ' + value);
    response.statusCode = 401;
    response.end('This server echoed ' + value);
  });
  await expect(streamChat(connection, value, [], AbortSignal.timeout(1000), () => {}))
    .rejects.toThrow("Mock turned down the API key. Check it in Settings > Models.");
});

it('reports the first-token wait while leaving Stop available', async () => {
  const connection = await endpoint((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.flushHeaders();
  });
  const controller = new AbortController();
  const waiting: boolean[] = [];
  await expect(streamChat(connection, undefined, [], controller.signal, () => {}, undefined, undefined, undefined, undefined, {
    delayMs: 25,
    change(value) { waiting.push(value); if (value) controller.abort(); },
  })).rejects.toThrow('Stopped');
  expect(waiting).toEqual([true, false]);
});

it.each(['eof', 'disconnect', 'broken'])('keeps the visible words on %s and reports an early stop', async kind => {
  let sever: (() => void) | undefined;
  const connection = await endpoint((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.write('data: {"choices":[{"delta":{"content":"First words"}}]}\n\n');
    if (kind === 'disconnect') sever = () => response.destroy();
    else response.end(kind === 'broken' ? 'data: nope\n\n' : '');
  });
  const words: string[] = [];
  await expect(streamChat(connection, undefined, [], AbortSignal.timeout(2000), word => { words.push(word); sever?.(); }))
    .rejects.toThrow('The reply was cut off before it finished. Choose Try again for a full reply.');
  expect(words.join('')).toBe('First words');
});

it('accepts finish_reason followed by EOF and rejects unreadable output without a stack trace', async () => {
  let requestCount = 0;
  const connection = await endpoint((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.end(++requestCount === 1 ? 'data: {"choices":[{"delta":{"content":"Finished"},"finish_reason":"stop"}]}\n\n'
      : 'data: }bad JSON\n\n');
  });
  expect(await streamChat(connection, undefined, [], AbortSignal.timeout(1000), () => {})).toMatchObject({ content: 'Finished' });
  await expect(streamChat(connection, undefined, [], AbortSignal.timeout(1000), () => {}))
    .rejects.toThrow("The model sent a reply Pagoda couldn’t read. Check the server and try again.");
});

it('offers every model of a service with a long list', async () => {
  const data = Array.from({ length: 450 }, (_, index) => ({ id: 'maker/model-' + index }));
  const connection = await endpoint((_request, response) => {
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ data }));
  });
  expect(await listModels(connection)).toHaveLength(450);
});
