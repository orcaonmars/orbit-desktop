import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it } from 'vitest';
import { consumeStream, listModels, providerError, probeLocalModels, providerUrl, sendSetupTest, streamChat } from '../src/main/provider';
import type { Connection } from '../src/shared';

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
it('uses fixed presets and rejects credentials, file URLs and query arguments', () => {
  expect(providerUrl('google', 'https://unused.invalid')).toBe('https://generativelanguage.googleapis.com/v1beta/openai');
  for (const value of ['file:///tmp', 'https://user:pw@localhost', 'https://localhost/?q=1']) {
    expect(() => providerUrl('custom', value)).toThrow();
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
  const input = 'data: {"choices":[{"delta":{"content":"Orbit ✨"}}]}\r\n\r\ndata: {"usage":{"total_tokens":12}}\n\ndata: [DONE]\n\n';
  expect(await consumeStream(byteStream(input), value => chunks.push(value))).toEqual({ content: 'Orbit ✨', calls: [], tokens: 12 });
  expect(chunks).toEqual(['Orbit ✨']);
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

it.each([
  [undefined, '', "Can't reach Mock. Make sure it's running, then try again."],
  [409, 'no models loaded', 'Mock is running, but no model is loaded. Load one, then try again.'],
  [401, '', "Mock didn't accept the API key. Check it in Settings."],
  [403, '', "Mock didn't accept the API key. Check it in Settings."],
  [429, '', "Mock says you've hit a limit. Wait a minute, then try again."],
  [400, 'This model does not support images', "This model can't read images. Pick a vision model, or remove the image."],
])('explains provider failures without reflecting the response', (status, detail, message) => {
  expect(providerError('Mock', status, detail)).toBe(message);
});


it('explains a wrong endpoint and a closed loopback listener', async () => {
  const connection = await endpoint((_request, response) => {
    response.statusCode = 404;
    response.end('unused route');
  });
  await expect(streamChat(connection, undefined, [], AbortSignal.timeout(1000), () => {}))
    .rejects.toThrow("Couldn't find the model server at that address. Check the address and model in Settings.");
  await new Promise<void>(resolve => { server!.close(() => resolve()); server!.closeAllConnections(); });
  server = undefined;
  await expect(streamChat(connection, undefined, [], AbortSignal.timeout(1000), () => {}))
    .rejects.toThrow("Can't reach Mock. Make sure it's running, then try again.");
});

it('handles hosted-style unauthorized replies through a loopback test double', async () => {
  const value = ['local', 'fixture'].join('-');
  const connection = await endpoint((request, response) => {
    expect(request.headers.authorization).toBe('Bearer ' + value);
    response.statusCode = 401;
    response.end('This server echoed ' + value);
  });
  await expect(streamChat(connection, value, [], AbortSignal.timeout(1000), () => {}))
    .rejects.toThrow("Mock didn't accept the API key. Check it in Settings.");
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
    .rejects.toThrow('The reply stopped early.');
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
    .rejects.toThrow("The model sent a reply Orbit couldn't read. Check the server and try again.");
});
