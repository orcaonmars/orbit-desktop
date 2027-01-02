import { createHash, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { KeyStoreError } from '../key-store';
import type { McpHttpServerConfig } from './client';

/**
 * Sign-in for remote MCP servers that use OAuth, as the MCP authorization spec describes:
 * find the authorization server from the server's metadata, register Pagoda as a public client,
 * and run the authorization code flow with PKCE through the browser and a loopback address on
 * this computer. Tokens are stored encrypted and are only ever sent to the URL they were issued for.
 */

export interface OAuthEndpoints {
  authorization: string;
  token: string;
  registration?: string;
  scopes?: string[];
}

export interface OAuthTokens {
  access: string;
  refresh?: string;
  /** Milliseconds since the epoch, when the server said how long the token lasts. */
  expiresAt?: number;
}

export interface OAuthRecord {
  url: string;
  endpoints: OAuthEndpoints;
  clientId: string;
  clientSecret?: string;
  redirectUri: string;
  tokens: OAuthTokens;
}

/** Where Pagoda keeps one secret string. Storage implements this with Windows protection. */
export interface SecretStore {
  storeKey(id: string, key: string, binding: string): Promise<void>;
  key(id: string, binding: string): Promise<string>;
  forgetKey(id: string): Promise<void>;
}

export interface McpOAuthOptions {
  store: SecretStore;
  openBrowser: (url: string) => Promise<void>;
  fetch?: typeof fetch;
  now?: () => number;
  /** How long to wait for the browser to come back. */
  signInTimeoutMs?: number;
}

const maxMetadata = 100_000;
const requestTimeoutMs = 15_000;
const refreshMarginMs = 60_000;
const localHosts = new Set(['localhost', '127.0.0.1', '[::1]']);

/** A sign-in problem whose message is fit to show the owner. */
export class SignInError extends Error {}

const base64url = (bytes: Buffer) => bytes.toString('base64url');

export function pkcePair() {
  const verifier = base64url(randomBytes(32));
  return { verifier, challenge: base64url(createHash('sha256').update(verifier).digest()) };
}

/** OAuth endpoints must use https, except on this computer. */
export function safeEndpoint(text: unknown): string | undefined {
  if (typeof text !== 'string' || text.length > 2048) return undefined;
  try {
    const url = new URL(text);
    if (url.username || url.password || url.hash) return undefined;
    if (url.protocol === 'https:' || (url.protocol === 'http:' && localHosts.has(url.hostname.toLowerCase()))) return url.href;
  } catch { /* not a URL */ }
  return undefined;
}

/** The resource indicator for a server: its URL without query or fragment. */
export function resourceOf(serverUrl: string) {
  const url = new URL(serverUrl);
  return url.origin + url.pathname;
}

/** Read the resource_metadata address from a WWW-Authenticate header, if the server sent one. */
export function resourceMetadataHint(header: string | null | undefined): string | undefined {
  const match = header ? /resource_metadata\s*=\s*"([^"]{1,2048})"/i.exec(header) : null;
  return match ? safeEndpoint(match[1]) : undefined;
}

function wellKnown(origin: string, name: string, path: string) {
  const trimmed = path.replace(/\/+$/, '');
  return origin + '/.well-known/' + name + (trimmed && trimmed !== '/' ? trimmed : '');
}

async function getJson(fetcher: typeof fetch, url: string): Promise<Record<string, unknown> | undefined> {
  try {
    const response = await fetcher(url, { headers: { accept: 'application/json', 'mcp-protocol-version': '2025-03-26' }, signal: AbortSignal.timeout(requestTimeoutMs) });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return undefined;
    }
    const text = await response.text();
    if (text.length > maxMetadata) return undefined;
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : undefined;
  } catch {
    return undefined;
  }
}

/** Find where to sign in for an MCP server. */
export async function discoverOAuth(serverUrl: string, fetcher: typeof fetch = fetch, hint?: string): Promise<OAuthEndpoints> {
  const server = new URL(serverUrl);
  let authServer = server.origin;
  let scopes: string[] | undefined;
  const resourceCandidates = [...new Set([hint, wellKnown(server.origin, 'oauth-protected-resource', server.pathname),
    wellKnown(server.origin, 'oauth-protected-resource', '')].filter((item): item is string => Boolean(item)))];
  for (const candidate of resourceCandidates) {
    const metadata = await getJson(fetcher, candidate);
    const listed = Array.isArray(metadata?.authorization_servers) ? safeEndpoint(metadata.authorization_servers[0]) : undefined;
    if (!listed) continue;
    authServer = listed.replace(/\/+$/, '');
    if (Array.isArray(metadata?.scopes_supported)) {
      scopes = metadata.scopes_supported.filter((scope): scope is string => typeof scope === 'string' && /^[\x21\x23-\x5b\x5d-\x7e]{1,200}$/.test(scope)).slice(0, 20);
    }
    break;
  }
  const issuer = new URL(authServer);
  const metadataCandidates = [...new Set([
    wellKnown(issuer.origin, 'oauth-authorization-server', issuer.pathname),
    wellKnown(issuer.origin, 'openid-configuration', issuer.pathname),
    issuer.origin + issuer.pathname.replace(/\/+$/, '') + '/.well-known/openid-configuration',
  ])];
  for (const candidate of metadataCandidates) {
    const metadata = await getJson(fetcher, candidate);
    if (!metadata) continue;
    const authorization = safeEndpoint(metadata.authorization_endpoint);
    const token = safeEndpoint(metadata.token_endpoint);
    if (!authorization || !token) continue;
    const methods = metadata.code_challenge_methods_supported;
    if (Array.isArray(methods) && !methods.includes('S256')) {
      throw new SignInError('This server signs in without the protection Pagoda needs (PKCE with S256), so Pagoda will not sign in to it.');
    }
    const registration = safeEndpoint(metadata.registration_endpoint);
    return { authorization, token, ...(registration ? { registration } : {}), ...(scopes?.length ? { scopes } : {}) };
  }
  // Servers from the first MCP authorization spec may publish no metadata and use default paths.
  return {
    authorization: issuer.origin + '/authorize',
    token: issuer.origin + '/token',
    registration: issuer.origin + '/register',
    ...(scopes?.length ? { scopes } : {}),
  };
}

async function postJson(fetcher: typeof fetch, url: string, init: RequestInit): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetcher(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(requestTimeoutMs) });
  } catch {
    throw new SignInError('Pagoda could not reach the sign-in server. Check your connection and try again.');
  }
  const text = await response.text().catch(() => '');
  let parsed: unknown;
  try { parsed = text.length <= maxMetadata ? JSON.parse(text) : undefined; } catch { parsed = undefined; }
  const body = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : undefined;
  if (!response.ok || !body) {
    const code = typeof body?.error === 'string' && /^[\w.-]{1,60}$/.test(body.error) ? ` (${body.error})` : '';
    throw new SignInError(`The sign-in server turned down the request${code}. Try signing in again.`);
  }
  return body;
}

export async function registerClient(fetcher: typeof fetch, endpoints: OAuthEndpoints, redirectUri: string) {
  if (!endpoints.registration) {
    throw new SignInError('This server needs an app to be registered with it by hand, which Pagoda does not support yet.');
  }
  const body = await postJson(fetcher, endpoints.registration, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      client_name: 'Pagoda',
      redirect_uris: [redirectUri],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }),
  });
  if (typeof body.client_id !== 'string' || !body.client_id || body.client_id.length > 512) {
    throw new SignInError('The sign-in server did not register Pagoda. Try again later.');
  }
  return { clientId: body.client_id, ...(typeof body.client_secret === 'string' && body.client_secret.length <= 2048 ? { clientSecret: body.client_secret } : {}) };
}

export function authorizationUrl(endpoints: OAuthEndpoints, input: { clientId: string; redirectUri: string; challenge: string; state: string; resource: string }) {
  const url = new URL(endpoints.authorization);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', input.clientId);
  url.searchParams.set('redirect_uri', input.redirectUri);
  url.searchParams.set('code_challenge', input.challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', input.state);
  url.searchParams.set('resource', input.resource);
  if (endpoints.scopes?.length) url.searchParams.set('scope', endpoints.scopes.join(' '));
  return url.href;
}

function readTokens(body: Record<string, unknown>, now: number, previous?: OAuthTokens): OAuthTokens {
  const access = body.access_token;
  if (typeof access !== 'string' || !access || access.length > 16_384 || /[\0\r\n]/.test(access)) {
    throw new SignInError('The sign-in server sent a token Pagoda could not use.');
  }
  if (typeof body.token_type === 'string' && body.token_type.toLowerCase() !== 'bearer') {
    throw new SignInError('The sign-in server sent a kind of token Pagoda does not support.');
  }
  const refresh = typeof body.refresh_token === 'string' && body.refresh_token.length <= 16_384 ? body.refresh_token : previous?.refresh;
  const lifetime = typeof body.expires_in === 'number' && Number.isFinite(body.expires_in) && body.expires_in > 0 ? body.expires_in : undefined;
  return { access, ...(refresh ? { refresh } : {}), ...(lifetime ? { expiresAt: now + lifetime * 1000 } : {}) };
}

async function tokenRequest(fetcher: typeof fetch, record: Pick<OAuthRecord, 'endpoints' | 'clientId' | 'clientSecret'>, fields: Record<string, string>) {
  const form = new URLSearchParams({ ...fields, client_id: record.clientId });
  if (record.clientSecret) form.set('client_secret', record.clientSecret);
  return postJson(fetcher, record.endpoints.token, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: form.toString(),
  });
}

const page = (message: string) => `<!doctype html><meta charset="utf-8"><title>Pagoda</title><body style="font:16px system-ui;margin:48px;color:#222"><p>${message}</p></body>`;

/** Listen on a random port on this computer for the browser to come back with a code. */
export async function loopback(signal: AbortSignal) {
  let settle!: { resolve: (value: { code: string; state: string }) => void; reject: (error: Error) => void };
  const result = new Promise<{ code: string; state: string }>((resolve, reject) => { settle = { resolve, reject }; });
  result.catch(() => undefined);
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method !== 'GET' || url.pathname !== '/callback') {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
      return;
    }
    const error = url.searchParams.get('error');
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state') ?? '';
    if (error || !code) {
      res.writeHead(400, { 'content-type': 'text/html; charset=utf-8' }).end(page('Sign-in did not finish. You can close this window and try again in Pagoda.'));
      settle.reject(new SignInError(error === 'access_denied' ? 'Sign-in was cancelled in the browser.' : 'Sign-in did not finish in the browser. Try again.'));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page('You are signed in. You can close this window and return to Pagoda.'));
    settle.resolve({ code, state });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const abort = () => settle.reject(new SignInError('Sign-in was cancelled.'));
  signal.addEventListener('abort', abort, { once: true });
  const port = (server.address() as AddressInfo).port;
  return {
    redirectUri: `http://127.0.0.1:${port}/callback`,
    result,
    close() {
      signal.removeEventListener('abort', abort);
      server.closeAllConnections();
      server.close();
    },
  };
}

/** The saved-credential name and binding for one server URL. */
export function tokenSlot(url: string) {
  return { id: 'mcp-oauth-' + createHash('sha256').update(url).digest('hex').slice(0, 32), binding: 'mcp-oauth:' + url };
}

const hasAuthorization = (config: McpHttpServerConfig) => Object.keys(config.headers).some(key => key.toLowerCase() === 'authorization');

export class McpOAuth {
  readonly #store: SecretStore;
  readonly #open: (url: string) => Promise<void>;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  readonly #timeoutMs: number;
  readonly #pending = new Map<string, AbortController>();
  readonly #refreshing = new Map<string, Promise<string | undefined>>();
  /** How often each URL was signed out, so a refresh that finishes later cannot bring the sign-in back. */
  readonly #signOuts = new Map<string, number>();
  readonly #writes = new Map<string, Promise<void>>();

  constructor(options: McpOAuthOptions) {
    this.#store = options.store;
    this.#open = options.openBrowser;
    this.#fetch = options.fetch ?? fetch;
    this.#now = options.now ?? Date.now;
    this.#timeoutMs = options.signInTimeoutMs ?? 5 * 60_000;
  }

  async #read(config: McpHttpServerConfig): Promise<OAuthRecord | undefined> {
    const slot = tokenSlot(config.url);
    try {
      const record = JSON.parse(await this.#store.key(slot.id, slot.binding)) as OAuthRecord;
      return record?.url === config.url && typeof record.tokens?.access === 'string' ? record : undefined;
    } catch {
      return undefined;
    }
  }

  async #write(record: OAuthRecord) {
    const slot = tokenSlot(record.url);
    const write = this.#store.storeKey(slot.id, JSON.stringify(record), slot.binding);
    this.#writes.set(record.url, write);
    try { await write; } finally { if (this.#writes.get(record.url) === write) this.#writes.delete(record.url); }
  }

  /** Whether Pagoda holds a sign-in for this server. Servers with their own Authorization header never use one. */
  async signedIn(config: McpHttpServerConfig) {
    return !hasAuthorization(config) && Boolean(await this.#read(config));
  }

  /** The access token to send, refreshed when it is about to run out. Undefined means no usable sign-in. */
  async token(config: McpHttpServerConfig): Promise<string | undefined> {
    if (hasAuthorization(config)) return undefined;
    const signOuts = this.#signOuts.get(config.url);
    const signedOut = () => this.#signOuts.get(config.url) !== signOuts;
    const record = await this.#read(config);
    if (!record || signedOut()) return undefined;
    if (record.tokens.expiresAt === undefined || record.tokens.expiresAt - refreshMarginMs > this.#now()) return record.tokens.access;
    if (!record.tokens.refresh) return undefined;
    const running = this.#refreshing.get(config.url);
    if (running) return running;
    const refresh = (async () => {
      try {
        const body = await tokenRequest(this.#fetch, record, { grant_type: 'refresh_token', refresh_token: record.tokens.refresh!, resource: resourceOf(config.url) });
        const tokens = readTokens(body, this.#now(), record.tokens);
        if (signedOut()) return undefined;
        await this.#write({ ...record, tokens });
        return signedOut() ? undefined : tokens.access;
      } catch {
        return undefined;
      } finally {
        this.#refreshing.delete(config.url);
      }
    })();
    this.#refreshing.set(config.url, refresh);
    return refresh;
  }

  /** Open the browser, wait for the owner to approve, and keep the tokens. */
  async signIn(config: McpHttpServerConfig, hint?: string): Promise<void> {
    if (hasAuthorization(config)) throw new SignInError(`${config.name} already sends an Authorization header from mcp.json, so Pagoda does not sign in to it.`);
    this.cancel(config);
    const controller = new AbortController();
    this.#pending.set(config.url, controller);
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, this.#timeoutMs);
    const listener = await loopback(controller.signal);
    try {
      const endpoints = await discoverOAuth(config.url, this.#fetch, hint);
      const client = await registerClient(this.#fetch, endpoints, listener.redirectUri);
      const { verifier, challenge } = pkcePair();
      const state = base64url(randomBytes(16));
      const resource = resourceOf(config.url);
      await this.#open(authorizationUrl(endpoints, { clientId: client.clientId, redirectUri: listener.redirectUri, challenge, state, resource }));
      const answer = await listener.result;
      if (answer.state !== state) throw new SignInError('The browser came back from a different sign-in. Try again.');
      const record = { url: config.url, endpoints, ...client, redirectUri: listener.redirectUri };
      const body = await tokenRequest(this.#fetch, record, {
        grant_type: 'authorization_code',
        code: answer.code,
        redirect_uri: listener.redirectUri,
        code_verifier: verifier,
        resource,
      });
      const tokens = readTokens(body, this.#now());
      if (controller.signal.aborted) throw new SignInError('Sign-in was cancelled.');
      await this.#write({ ...record, tokens });
    } catch (error) {
      if (timedOut) throw new SignInError('Sign-in took too long. Choose Sign in to try again.');
      if (controller.signal.aborted && !(error instanceof SignInError)) throw new SignInError('Sign-in was cancelled.');
      if (error instanceof SignInError) throw error;
      if (error instanceof KeyStoreError) throw new SignInError(error.message);
      throw new SignInError('Pagoda could not sign in to this server. Try again later.');
    } finally {
      clearTimeout(timer);
      listener.close();
      if (this.#pending.get(config.url) === controller) this.#pending.delete(config.url);
    }
  }

  /** Stop waiting for a sign-in that is still open in the browser. */
  cancel(config: McpHttpServerConfig) {
    this.#pending.get(config.url)?.abort();
    this.#pending.delete(config.url);
  }

  async signOut(config: McpHttpServerConfig) {
    this.cancel(config);
    this.#signOuts.set(config.url, (this.#signOuts.get(config.url) ?? 0) + 1);
    await this.#writes.get(config.url)?.catch(() => undefined);
    await this.#store.forgetKey(tokenSlot(config.url).id);
  }
}
