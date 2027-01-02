import { afterEach, describe, expect, it } from 'vitest';
import { McpHttpClient } from '../src/main/mcp/http';

interface Call { method: string; headers: Record<string, string>; body?: { id?: unknown; method?: string; params?: unknown; error?: unknown } }
type Reply = Response | ((call: Call) => Response | Promise<Response>);

const encoder = new TextEncoder();
const clients: McpHttpClient[] = [];
afterEach(() => { while (clients.length) clients.pop()?.close(); });

/** A response body that arrives in the given pieces, one read at a time. */
function chunked(pieces: (string | Uint8Array)[], headers: Record<string, string>, status = 200) {
  const queue = pieces.map(piece => typeof piece === 'string' ? encoder.encode(piece) : piece);
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = queue.shift();
      if (next) controller.enqueue(next);
      else controller.close();
    },
  });
  return new Response(body, { status, headers });
}
const sse = (pieces: (string | Uint8Array)[], headers: Record<string, string> = {}) => chunked(pieces, { 'content-type': 'text/event-stream', ...headers });
const json = (value: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json', ...headers } });
const accepted = () => new Response(null, { status: 202 });
const initResult = { protocolVersion: '2025-03-26', capabilities: {} };

/** A client whose fetch answers initialize normally and every later call from `replies` in order. */
function client(replies: Reply[], init: Reply = call => json({ jsonrpc: '2.0', id: call.body?.id, result: initResult })) {
  const calls: Call[] = [];
  const queue = [...replies];
  const fake = (async (_url: string | URL | Request, options?: RequestInit) => {
    const headers = { ...(options?.headers as Record<string, string>) };
    const call: Call = { method: options?.method ?? 'GET', headers, body: options?.body ? JSON.parse(String(options.body)) : undefined };
    calls.push(call);
    if (call.method === 'DELETE') return new Response(null, { status: 200 });
    if (call.body?.method === 'initialize') return typeof init === 'function' ? init(call) : init;
    if (call.body?.method === 'notifications/initialized' || call.body?.error) return accepted();
    const next = queue.shift();
    if (!next) throw new Error('No reply left');
    return typeof next === 'function' ? next(call) : next;
  }) as typeof fetch;
  const made = new McpHttpClient({ name: 'Edge', type: 'http', url: 'https://mcp.example.test/mcp', headers: { 'x-team': 'one' } }, { fetch: fake, timeoutMs: 2_000 });
  clients.push(made);
  return { made, calls };
}
const tools = (id: unknown) => ({ jsonrpc: '2.0', id, result: { tools: [{ name: 'echo', description: 'Echo' }] } });
const unreadable = 'Edge sent a response Pagoda could not read. Check that its URL in mcp.json points to an MCP server that uses Streamable HTTP.';

/** The failure names the server and what to check, and never shows a raw status code. */
async function failsWith(failure: Promise<unknown>, message: string) {
  await expect(failure).rejects.toThrow(message);
  await expect(failure).rejects.not.toThrow(/HTTP \d|\b\d{3}\b/);
}

describe('MCP over HTTP: event streams', () => {
  it('reassembles an event whose line is split across reads, even inside a multi-byte character', async () => {
    const payload = JSON.stringify({ jsonrpc: '2.0', id: 2, result: { content: [{ type: 'text', text: 'héllo ✓' }] } });
    const bytes = encoder.encode('data: ' + payload + '\n\n');
    const cut = bytes.indexOf(0xc3) + 1;
    const { made } = client([sse([bytes.slice(0, 5), bytes.slice(5, cut), bytes.slice(cut)])]);
    await made.start();
    expect(await made.callTool('echo', {})).toEqual({ text: 'héllo ✓', isError: false });
  });

  it('accepts CRLF line endings split between the carriage return and the line feed', async () => {
    const payload = JSON.stringify(tools(2));
    const { made } = client([sse(['event: message\r', '\ndata: ' + payload + '\r', '\n\r', '\n'])]);
    await made.start();
    expect((await made.listTools()).map(tool => tool.name)).toEqual(['echo']);
  });

  it('accepts bare carriage returns as line endings', async () => {
    const { made } = client([sse(['data: ' + JSON.stringify(tools(2)) + '\r\rdata: ignored\r\r'])]);
    await made.start();
    expect(await made.listTools()).toHaveLength(1);
  });

  it('joins multi-line data fields and accepts data without a space after the colon', async () => {
    const result = JSON.stringify(tools(2), null, 1).split('\n');
    const lines = result.map((line, index) => (index % 2 ? 'data:' : 'data: ') + line).join('\n');
    const { made } = client([sse([': comment\nid: 7\n' + lines + '\n\n'])]);
    await made.start();
    expect(await made.listTools()).toHaveLength(1);
  });

  it('skips events with bad JSON, notifications and answers to other ids before the real answer', async () => {
    const { made } = client([sse([
      'data: {not json\n\n',
      'data: ' + JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress', params: {} }) + '\n\n',
      'data: ' + JSON.stringify({ jsonrpc: '2.0', id: 99, result: {} }) + '\n\n',
      'data: ' + JSON.stringify(tools(2)) + '\n\n',
    ])]);
    await made.start();
    expect(await made.listTools()).toHaveLength(1);
  });

  it('uses a final event whose line ends but is not followed by a blank line', async () => {
    const { made } = client([sse(['data: ' + JSON.stringify(tools(2)) + '\n'])]);
    await made.start();
    expect(await made.listTools()).toHaveLength(1);
  });

  it('finds the answer inside a batch', async () => {
    const { made } = client([sse(['data: ' + JSON.stringify([{ jsonrpc: '2.0', method: 'notifications/x' }, tools(2)]) + '\n\n'])]);
    await made.start();
    expect(await made.listTools()).toHaveLength(1);
  });

  it('drops an unfinished last line, as event streams require', async () => {
    const { made } = client([sse(['data: ' + JSON.stringify(tools(2))])]);
    await made.start();
    await failsWith(made.listTools(), unreadable);
  });

  it('reports a stream that ends without an answer', async () => {
    const { made } = client([sse(['data: {"jsonrpc":"2.0","method":"notifications/x"}\n\n', ': still here\n'])]);
    await made.start();
    await failsWith(made.listTools(), unreadable);
  });

  it('stops reading a stream that sends too much data', async () => {
    const filler = ': ' + 'x'.repeat(300_000) + '\n';
    const { made } = client([sse([filler, filler, filler, filler])]);
    await made.start();
    await failsWith(made.listTools(), "Edge sent too much data at once. Check the server’s settings, then try again.");
  });

  it('declines a server request with a string id sent inside the stream', async () => {
    const { made, calls } = client([sse([
      'data: ' + JSON.stringify({ jsonrpc: '2.0', id: 'srv-1', method: 'sampling/createMessage', params: {} }) + '\n\n',
      'data: ' + JSON.stringify(tools(2)) + '\n\n',
    ])]);
    await made.start();
    await made.listTools();
    await new Promise(resolve => setTimeout(resolve, 0));
    const declined = calls.find(call => call.body?.id === 'srv-1');
    expect(declined?.body?.error).toMatchObject({ code: -32601 });
  });
});

describe('MCP over HTTP: JSON bodies and errors', () => {
  it('reports a JSON body that is not valid JSON', async () => {
    const { made } = client([new Response('{"jsonrpc":', { status: 200, headers: { 'content-type': 'application/json' } })]);
    await made.start();
    await expect(made.listTools()).rejects.toThrow('Edge sent a response Pagoda could not read.');
  });

  it('reports a JSON answer for another id, or an empty body', async () => {
    const { made } = client([json(tools(42)), new Response('', { status: 200, headers: { 'content-type': 'application/json' } })]);
    await made.start();
    await expect(made.listTools()).rejects.toThrow('could not read');
    await expect(made.listTools()).rejects.toThrow('could not read');
  });

  it('accepts a content type with parameters and different case', async () => {
    const { made } = client([new Response(JSON.stringify(tools(2)), { status: 200, headers: { 'content-type': 'Application/JSON; charset=utf-8' } })]);
    await made.start();
    expect(await made.listTools()).toHaveLength(1);
  });

  it('refuses an unknown content type', async () => {
    const { made } = client([new Response(JSON.stringify(tools(2)), { status: 200, headers: { 'content-type': 'text/plain' } })]);
    await made.start();
    await expect(made.listTools()).rejects.toThrow('could not read');
  });

  it('turns a JSON-RPC error into a plain message without the server text', async () => {
    const { made } = client([call => json({ jsonrpc: '2.0', id: call.body?.id, error: { code: -1, message: 'secret internals' } })]);
    await made.start();
    const failure = made.listTools();
    await expect(failure).rejects.toThrow('The MCP server could not complete this request.');
    await expect(failure).rejects.not.toThrow(/secret internals/);
  });

  it.each([
    [500, 'Edge could not answer right now. Try again later, or check that the server is running.'],
    [302, 'Edge could not answer right now. Try again later, or check that the server is running.'],
    [401, 'Edge turned down the request. Check its headers in mcp.json, such as the API key or token.'],
    [403, 'Edge turned down the request. Check its headers in mcp.json, such as the API key or token.'],
    [404, 'Edge has no MCP server at that address. Check its URL in mcp.json.'],
    [408, 'Edge did not answer in time. Check that the server is running and its URL in mcp.json is right, then try again.'],
    [504, 'Edge did not answer in time. Check that the server is running and its URL in mcp.json is right, then try again.'],
  ])('explains HTTP %i', async (status, message) => {
    const { made } = client([new Response('nope', { status })]);
    await made.start();
    await failsWith(made.listTools(), message);
  });

  it('explains a failed initialize and never sends a redirect-following request', async () => {
    const { made, calls } = client([], new Response('', { status: 503 }));
    await failsWith(made.start(), 'Edge could not answer right now. Try again later, or check that the server is running.');
    expect(calls).toHaveLength(1);
  });

  it('turns a network failure into a plain message', async () => {
    const { made } = client([() => { throw new TypeError('fetch failed'); }]);
    await made.start();
    const failure = made.listTools();
    await failsWith(failure, "Pagoda couldn’t reach Edge. Check your connection and its URL in mcp.json.");
    await expect(failure).rejects.not.toThrow(/fetch failed/);
  });
});

describe('MCP over HTTP: session ids', () => {
  it('keeps the session id, sends it with the protocol version, and ends the session on close', async () => {
    const { made, calls } = client([json(tools(2))], call => json({ jsonrpc: '2.0', id: call.body?.id, result: initResult }, { 'mcp-session-id': 'abc-123' }));
    await made.start();
    expect(made.sessionId).toBe('abc-123');
    await made.listTools();
    const later = calls.filter(call => call.body?.method !== 'initialize');
    for (const call of later) {
      expect(call.headers['mcp-session-id']).toBe('abc-123');
      expect(call.headers['mcp-protocol-version']).toBe('2025-03-26');
      expect(call.headers['x-team']).toBe('one');
    }
    made.close();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', headers: { 'mcp-session-id': 'abc-123' } });
  });

  it('refuses a session id with spaces or control characters, or one that is too long', async () => {
    for (const bad of ['has space', 'x'.repeat(257), 'tab\there']) {
      const { made } = client([], call => json({ jsonrpc: '2.0', id: call.body?.id, result: initResult }, { 'mcp-session-id': bad }));
      await expect(made.start(), bad).rejects.toThrow('Edge sent a session id Pagoda could not use.');
      expect(made.sessionId).toBeUndefined();
    }
  });

  it('sends no session header or DELETE when the server gave no session id', async () => {
    const { made, calls } = client([json(tools(2))]);
    await made.start();
    await made.listTools();
    made.close();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(calls.every(call => !('mcp-session-id' in call.headers))).toBe(true);
    expect(calls.some(call => call.method === 'DELETE')).toBe(false);
  });

  it('ignores a session id that arrives after initialize', async () => {
    const { made } = client([call => json(tools(call.body?.id), { 'mcp-session-id': 'late' })]);
    await made.start();
    await made.listTools();
    expect(made.sessionId).toBeUndefined();
  });

  it('reports a 404 after a session as an ended session', async () => {
    const { made } = client([new Response('', { status: 404 })], call => json({ jsonrpc: '2.0', id: call.body?.id, result: initResult }, { 'mcp-session-id': 's1' }));
    await made.start();
    await expect(made.listTools()).rejects.toThrow('Edge ended the session.');
  });

  it('skips a protocol version it cannot send in a header', async () => {
    const { made, calls } = client([json(tools(2))], call => json({ jsonrpc: '2.0', id: call.body?.id, result: { protocolVersion: 'bad version\n' } }));
    await made.start();
    await made.listTools();
    expect(calls.at(-1)?.headers['mcp-protocol-version']).toBeUndefined();
  });

  it('refuses to start again after close, and starts only once', async () => {
    const { made, calls } = client([]);
    await made.start();
    await made.start();
    expect(calls.filter(call => call.body?.method === 'initialize')).toHaveLength(1);
    made.close();
    made.close();
    await expect(made.start()).rejects.toThrow('The MCP session is closed.');
    await expect(made.listTools()).rejects.toThrow('Edge is not running.');
  });
});
