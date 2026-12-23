import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { isObject } from './acp';

type Json = Record<string, unknown>;
/** The one tool this server offers, by the name the program is started with. */
export const promptServer = { name: 'orbit', tool: 'approve' } as const;
const bodyLimit = 2_000_000, openLimit = 8, aliveMs = 15_000;

/** Answers one permission request. `gone` ends when the program no longer waits. Undefined is a plain no. */
export type PromptAnswer = (request: Json, gone: AbortSignal) => Promise<{ allow: true } | { allow: false; message: string }>;

/**
 * A small Model Context Protocol server on this PC only, for the time of one run. It has one tool, which asks the owner.
 * The program gets a random address and a random token for it, and nothing else on the PC or in a browser can use it.
 */
export async function startPromptServer(answer: PromptAnswer) {
  const token = randomBytes(32).toString('base64url');
  const digest = (text: string) => createHash('sha256').update(text).digest();
  const expected = digest('Bearer ' + token);
  const open = new Map<string, AbortController>();
  let host = '';

  const server = createServer((request, response) => {
    void handle(request, response).catch(() => { if (!response.headersSent) response.writeHead(400); response.end(); });
  });
  server.requestTimeout = 60_000;
  // An answer can take a person hours. Only the request itself has a time limit.
  server.timeout = 0;

  async function handle(request: IncomingMessage, response: ServerResponse) {
    const end = (status: number, body?: Json) => {
      response.writeHead(status, body ? { 'content-type': 'application/json' } : {});
      response.end(body && JSON.stringify(body));
    };
    // A web page can't set these headers, and another program doesn't know the token.
    if (request.headers.host !== host || request.headers.origin !== undefined || !timingSafeEqual(digest(request.headers.authorization ?? ''), expected)) return end(403);
    if (request.url !== '/mcp') return end(404);
    if (request.method !== 'POST') return end(405);
    const parts: Buffer[] = [];
    let size = 0;
    for await (const part of request as AsyncIterable<Buffer>) {
      if ((size += part.length) > bodyLimit) { response.setHeader('connection', 'close'); return end(413); }
      parts.push(part);
    }
    const message: unknown = JSON.parse(Buffer.concat(parts).toString('utf8'));
    if (!isObject(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') return end(400);
    const { id, method } = message, params = isObject(message.params) ? message.params : {};
    if (id === undefined) {
      if (method === 'notifications/cancelled') open.get(JSON.stringify(params.requestId))?.abort();
      return end(202);
    }
    if (typeof id !== 'string' && typeof id !== 'number') return end(400);
    const result = (value: Json) => ({ jsonrpc: '2.0', id, result: value });
    const failed = (code: number, text: string) => ({ jsonrpc: '2.0', id, error: { code, message: text } });
    if (method === 'initialize') {
      return end(200, result({ protocolVersion: typeof params.protocolVersion === 'string' ? params.protocolVersion : '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'orbit-desktop', version: '1' } }));
    }
    if (method === 'ping') return end(200, result({}));
    if (method === 'tools/list') {
      return end(200, result({ tools: [{ name: promptServer.tool, description: 'Asks the owner for permission. The program calls it by itself.',
        inputSchema: { type: 'object', properties: { tool_name: { type: 'string' }, input: { type: 'object' }, tool_use_id: { type: 'string' } }, required: ['tool_name', 'input'] } }] }));
    }
    if (method !== 'tools/call' || params.name !== promptServer.tool || !isObject(params.arguments)) return end(200, failed(-32601, 'Method not found.'));
    const key = JSON.stringify(id);
    // An answer to one of two requests with one number could count for the other.
    if (open.has(key) || open.size >= openLimit) return end(200, failed(-32603, 'Too many open requests.'));
    const controller = new AbortController();
    open.set(key, controller);
    response.once('close', () => controller.abort());
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    response.write(': waiting\n\n');
    const alive = setInterval(() => response.write(': waiting\n\n'), aliveMs);
    try {
      const reply = await answer(params.arguments, controller.signal).catch(() => ({ allow: false as const, message: 'The request ended.' }));
      // A request that was taken back never becomes a yes.
      const decision = reply.allow && !controller.signal.aborted ? { behavior: 'allow' } : { behavior: 'deny', message: reply.allow ? 'The request ended.' : reply.message };
      response.end('event: message\ndata: ' + JSON.stringify(result({ content: [{ type: 'text', text: JSON.stringify(decision) }] })) + '\n\n');
    } finally {
      clearInterval(alive);
      open.delete(key);
    }
  }

  await new Promise<void>((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done); });
  host = '127.0.0.1:' + (server.address() as AddressInfo).port;
  return {
    url: `http://${host}/mcp`, token,
    close: () => new Promise<void>(done => {
      for (const controller of open.values()) controller.abort();
      server.close(() => done());
      server.closeAllConnections();
    }),
  };
}
