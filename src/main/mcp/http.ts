import { mcpErrorMessage, type McpFailure } from '../../friendly-error';
import { resourceMetadataHint } from './oauth';
import { McpClient, McpSession, type McpHttpServerConfig, type McpServerConfig } from './client';

/**
 * MCP over the Streamable HTTP transport: every JSON-RPC message is a POST to one URL, and the
 * server answers with either a JSON body or a short event stream. The server may hand out a
 * session id during initialize; Pagoda sends it back on later requests and ends the session on close.
 * Each client is used for one check or one call, like a fresh stdio process.
 */

export const mcpHttpProtocolVersion = '2025-03-26';

const maxResponse = 1_000_000;
const closeTimeoutMs = 3_000;

export interface McpHttpClientOptions {
  timeoutMs?: number;
  fetch?: typeof fetch;
  /** An OAuth access token from Pagoda's sign-in, sent as a bearer token. */
  token?: string;
}

/** An error whose message is already fit to show the owner. */
class Reported extends Error {}

export class McpHttpClient extends McpSession {
  readonly #config: McpHttpServerConfig;
  readonly #timeoutMs: number;
  readonly #fetch: typeof fetch;
  readonly #controllers = new Set<AbortController>();
  readonly #token?: string;
  #session?: string;
  #expired = false;
  #signIn?: { hint?: string };
  #protocol?: string;
  #nextId = 1;
  #started = false;
  #closed = false;

  constructor(config: McpHttpServerConfig, options: McpHttpClientOptions = {}) {
    super();
    this.#config = config;
    this.#timeoutMs = options.timeoutMs ?? 30_000;
    this.#fetch = options.fetch ?? fetch;
    this.#token = options.token;
  }

  get alive() {
    return !this.#closed && !this.#expired;
  }

  override get refused() {
    return this.#expired;
  }

  /** Set when the server asked for an OAuth sign-in. The hint is its resource metadata address, if it gave one. */
  get signIn() {
    return this.#signIn;
  }

  get name() {
    return this.#config.name;
  }

  /** The session id the server assigned, if any. */
  get sessionId() {
    return this.#session;
  }

  async start(): Promise<void> {
    if (this.#closed) throw new Error('The MCP session is closed.');
    if (this.#started) return;
    this.#started = true;
    const result = await this.request('initialize', {
      protocolVersion: mcpHttpProtocolVersion,
      capabilities: {},
      clientInfo: { name: 'Pagoda', version: '0' },
    }) as { protocolVersion?: unknown } | undefined;
    if (typeof result?.protocolVersion === 'string' && /^[\w.-]{1,40}$/.test(result.protocolVersion)) this.#protocol = result.protocolVersion;
    await this.#post({ jsonrpc: '2.0', method: 'notifications/initialized' });
  }

  close() {
    if (this.#closed) return;
    this.#closed = true;
    for (const controller of this.#controllers) controller.abort();
    this.#controllers.clear();
    if (this.#session) {
      // Ask the server to drop the session so nothing carries over to the next check or call.
      void this.#fetch(this.#config.url, { method: 'DELETE', headers: this.#headers(), redirect: 'error', signal: AbortSignal.timeout(closeTimeoutMs) })
        .then(response => response.body?.cancel())
        .catch(() => undefined);
    }
  }

  protected request(method: string, params: unknown): Promise<unknown> {
    const id = this.#nextId++;
    return this.#post({ jsonrpc: '2.0', id, method, params }, id);
  }

  #headers(): Record<string, string> {
    return {
      ...this.#config.headers,
      ...(this.#token ? { authorization: 'Bearer ' + this.#token } : {}),
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(this.#session ? { 'mcp-session-id': this.#session } : {}),
      ...(this.#protocol ? { 'mcp-protocol-version': this.#protocol } : {}),
    };
  }

  /** Send one message. With an id, wait for the matching response; without one, only check that it was accepted. */
  async #post(message: Record<string, unknown>, id?: number): Promise<unknown> {
    const name = this.#config.name;
    if (this.#closed) throw new Error(`${name} is not running.`);
    const controller = new AbortController();
    this.#controllers.add(controller);
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, this.#timeoutMs);
    try {
      const response = await this.#fetch(this.#config.url, {
        method: 'POST',
        headers: this.#headers(),
        body: JSON.stringify(message),
        redirect: 'error',
        signal: controller.signal,
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        const challenge = response.headers.get('www-authenticate');
        if (response.status === 401 && !Object.keys(this.#config.headers).some(key => key.toLowerCase() === 'authorization')
          && challenge !== null && /^\s*bearer\b/i.test(challenge)) {
          this.#signIn = { hint: resourceMetadataHint(challenge) };
          throw new Reported(mcpErrorMessage(name, this.#token ? 'http-signed-out' : 'http-sign-in'));
        }
        // The server no longer knows this session, so it did nothing with the request.
        if (response.status === 404 && this.#session) this.#expired = true;
        throw new Reported(mcpErrorMessage(name, httpFailure(response.status, Boolean(this.#session))));
      }
      if (message.method === 'initialize') {
        const session = response.headers.get('mcp-session-id');
        if (session !== null) {
          if (!/^[\x21-\x7e]{1,256}$/.test(session)) throw new Reported(`${name} sent a session id Pagoda could not use.`);
          this.#session = session;
        }
      }
      if (id === undefined) {
        await response.body?.cancel().catch(() => undefined);
        return undefined;
      }
      const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
      if (type === 'text/event-stream') return await this.#readEvents(response, id);
      if (type === 'application/json') {
        let parsed: unknown;
        try {
          parsed = JSON.parse(await readText(response, name));
        } catch (error) {
          if (error instanceof Reported) throw error;
          throw new Reported(mcpErrorMessage(name, 'http-unreadable'));
        }
        const answer = settle(parsed, id);
        if (answer) return answer.value;
        throw new Reported(mcpErrorMessage(name, 'http-unreadable'));
      }
      await response.body?.cancel().catch(() => undefined);
      throw new Reported(mcpErrorMessage(name, 'http-unreadable'));
    } catch (error) {
      if (error instanceof Reported) throw error;
      if (this.#closed) throw new Error(`${name} was closed.`);
      if (timedOut) throw new Error(mcpErrorMessage(name, 'http-timeout'));
      throw new Error(mcpErrorMessage(name, 'http-unreachable'));
    } finally {
      clearTimeout(timer);
      this.#controllers.delete(controller);
    }
  }

  /** Read server-sent events until the response for this request arrives. */
  async #readEvents(response: Response, id: number): Promise<unknown> {
    const name = this.#config.name;
    const reader = response.body?.getReader();
    if (!reader) throw new Reported(mcpErrorMessage(name, 'http-unreadable'));
    const decoder = new TextDecoder();
    let buffer = '';
    let data: string[] = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxResponse) throw new Reported(mcpErrorMessage(name, 'too-much'));
        buffer += decoder.decode(value, { stream: true });
        for (;;) {
          const match = /\r\n|\r|\n/.exec(buffer);
          // A lone carriage return at the end may be the first half of a CRLF pair.
          if (!match || (match[0] === '\r' && match.index === buffer.length - 1)) break;
          const line = buffer.slice(0, match.index);
          buffer = buffer.slice(match.index + match[0].length);
          if (line === '') {
            const answer = data.length ? this.#dispatch(data.join('\n'), id) : undefined;
            data = [];
            if (answer) return answer.value;
          } else if (line.startsWith('data:')) {
            data.push(line.slice(line.startsWith('data: ') ? 6 : 5));
          }
        }
      }
      const answer = data.length ? this.#dispatch(data.join('\n'), id) : undefined;
      if (answer) return answer.value;
      throw new Reported(mcpErrorMessage(name, 'http-unreadable'));
    } finally {
      void reader.cancel().catch(() => undefined);
    }
  }

  /** Handle one event. Requests from the server are declined, as on stdio; notifications are ignored. */
  #dispatch(text: string, id: number): { value: unknown } | undefined {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return undefined;
    }
    for (const message of Array.isArray(parsed) ? parsed : [parsed]) {
      const item = message as { id?: unknown; method?: unknown } | null;
      if (item && typeof item === 'object' && typeof item.method === 'string' && (Number.isSafeInteger(item.id) || typeof item.id === 'string')) {
        void this.#post({ jsonrpc: '2.0', id: item.id, error: { code: -32601, message: 'Not supported by Pagoda.' } }).catch(() => undefined);
      }
    }
    return settle(parsed, id);
  }
}

/** Which plain message fits an HTTP error status from an MCP server. */
export function httpFailure(status: number, hasSession: boolean): McpFailure {
  if (status === 404) return hasSession ? 'http-session' : 'http-not-found';
  if (status === 401 || status === 403) return 'http-refused';
  if (status === 408 || status === 504) return 'http-timeout';
  return 'http-status';
}

/** Find the response to request `id` in a message or batch. */
function settle(parsed: unknown, id: number): { value: unknown } | undefined {
  for (const message of Array.isArray(parsed) ? parsed : [parsed]) {
    const item = message as { id?: unknown; method?: unknown; result?: unknown; error?: unknown } | null;
    if (!item || typeof item !== 'object' || item.id !== id || item.method !== undefined) continue;
    if (item.error) throw new Reported('The MCP server could not complete this request.');
    return { value: item.result };
  }
  return undefined;
}

async function readText(response: Response, name: string): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let text = '';
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxResponse) throw new Reported(mcpErrorMessage(name, 'too-much'));
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    void reader.cancel().catch(() => undefined);
  }
}

/** Start a client for any configured server, choosing the transport from its settings. */
export function createMcpClient(config: McpServerConfig, timeoutMs: number, token?: string): McpSession {
  return config.type === 'http' ? new McpHttpClient(config, { timeoutMs, token }) : new McpClient(config, { timeoutMs });
}
