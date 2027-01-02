import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { McpHttpServerConfig } from '../src/main/mcp/client';
import { McpHttpClient } from '../src/main/mcp/http';
import { McpOAuth, discoverOAuth, resourceMetadataHint, safeEndpoint, tokenSlot, type SecretStore } from '../src/main/mcp/oauth';
import { McpRegistry } from '../src/main/mcp/registry';

/** An MCP server that is also its own OAuth authorization server, as many hosted servers are. */
async function startOAuthServer(options: { lifetime?: number; noS256?: boolean } = {}) {
  const log: { path: string; body: string; auth?: string }[] = [];
  const codes = new Map<string, { challenge: string; redirect: string; client: string }>();
  let issued = 0;
  const valid = new Set<string>();
  const refreshes = new Set<string>();
  const server: Server = createServer((req: IncomingMessage, res) => {
    const chunks: Buffer[] = [];
    req.on('data', chunk => chunks.push(chunk as Buffer));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      const url = new URL(req.url ?? '/', base);
      log.push({ path: url.pathname, body, auth: req.headers.authorization });
      const json = (status: number, value: unknown, headers: Record<string, string> = {}) =>
        res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(value));
      if (url.pathname === '/.well-known/oauth-protected-resource/mcp') {
        return json(200, { resource: base + '/mcp', authorization_servers: [base], scopes_supported: ['tools'] });
      }
      if (url.pathname === '/.well-known/oauth-authorization-server') {
        return json(200, {
          issuer: base,
          authorization_endpoint: base + '/authorize',
          token_endpoint: base + '/token',
          registration_endpoint: base + '/register',
          code_challenge_methods_supported: options.noS256 ? ['plain'] : ['S256'],
        });
      }
      if (url.pathname === '/register') {
        const input = JSON.parse(body) as { redirect_uris: string[] };
        return json(201, { client_id: 'client-' + input.redirect_uris[0].length, redirect_uris: input.redirect_uris });
      }
      if (url.pathname === '/authorize') {
        // Play the part of the browser: approve at once and send the code back to Pagoda.
        const redirect = url.searchParams.get('redirect_uri')!, back = new URL('http://127.0.0.1/callback');
        back.port = new URL(redirect).port;
        if (back.href !== redirect) return json(400, { error: 'invalid_redirect_uri' });
        const code = 'code-' + (++issued);
        codes.set(code, { challenge: url.searchParams.get('code_challenge')!, redirect, client: url.searchParams.get('client_id')! });
        res.writeHead(204).end();
        back.searchParams.set('code', code);
        back.searchParams.set('state', url.searchParams.get('state')!);
        void fetch(back).then(answer => answer.text());
        return;
      }
      if (url.pathname === '/token') {
        const form = new URLSearchParams(body);
        if (form.get('grant_type') === 'authorization_code') {
          const grant = codes.get(form.get('code') ?? '');
          const verifier = form.get('code_verifier') ?? '';
          if (!grant || grant.redirect !== form.get('redirect_uri') || grant.client !== form.get('client_id')
            || createHash('sha256').update(verifier).digest('base64url') !== grant.challenge || form.get('resource') !== base + '/mcp') {
            return json(400, { error: 'invalid_grant' });
          }
          codes.delete(form.get('code')!);
        } else if (form.get('grant_type') === 'refresh_token') {
          if (!refreshes.has(form.get('refresh_token') ?? '')) return json(400, { error: 'invalid_grant' });
        } else return json(400, { error: 'unsupported_grant_type' });
        const access = 'access-' + (++issued);
        const refresh = 'refresh-' + issued;
        valid.add(access);
        refreshes.add(refresh);
        return json(200, { access_token: access, token_type: 'Bearer', refresh_token: refresh, ...(options.lifetime ? { expires_in: options.lifetime } : {}) });
      }
      if (url.pathname === '/mcp') {
        const token = req.headers.authorization?.replace(/^Bearer /, '');
        if (req.method === 'DELETE') return res.writeHead(200).end();
        if (!token || !valid.has(token)) {
          return res.writeHead(401, { 'www-authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"` }).end();
        }
        const message = JSON.parse(body) as { id?: number; method: string };
        if (message.id === undefined) return res.writeHead(202).end();
        const result = message.method === 'initialize'
          ? { protocolVersion: '2025-03-26', capabilities: {}, serverInfo: { name: 'secure', version: '1' } }
          : { tools: [{ name: 'whoami', description: 'Who is signed in', inputSchema: { type: 'object' } }] };
        return json(200, { jsonrpc: '2.0', id: message.id, result });
      }
      res.writeHead(404).end();
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    base, log, valid,
    close: () => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }),
  };
}

class MemoryStore implements SecretStore {
  readonly items = new Map<string, { binding: string; key: string }>();
  async storeKey(id: string, key: string, binding: string) { this.items.set(id, { binding, key }); }
  async key(id: string, binding: string) {
    const item = this.items.get(id);
    if (!item || item.binding !== binding) throw new Error('missing');
    return item.key;
  }
  async forgetKey(id: string) { this.items.delete(id); }
}

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => { while (cleanup.length) await cleanup.pop()!(); });

async function setup(options: Parameters<typeof startOAuthServer>[0] = {}) {
  const server = await startOAuthServer(options);
  cleanup.push(server.close);
  const store = new MemoryStore();
  const opened: string[] = [];
  let now = 1_000_000;
  const auth = new McpOAuth({
    store,
    openBrowser: async url => { opened.push(url); await fetch(url); },
    now: () => now,
    signInTimeoutMs: 5000,
  });
  const config: McpHttpServerConfig = { name: 'Secure', type: 'http', url: server.base + '/mcp', headers: {} };
  return { server, store, opened, auth, config, advance: (ms: number) => { now += ms; } };
}

describe('MCP OAuth sign-in', () => {
  it('finds the authorization server from the protected resource metadata', async () => {
    const { server } = await setup();
    expect(await discoverOAuth(server.base + '/mcp')).toEqual({
      authorization: server.base + '/authorize',
      token: server.base + '/token',
      registration: server.base + '/register',
      scopes: ['tools'],
    });
  });

  it('refuses a server that does not support PKCE with S256', async () => {
    const { server } = await setup({ noS256: true });
    await expect(discoverOAuth(server.base + '/mcp')).rejects.toThrow(/PKCE/);
  });

  it('signs in with PKCE through a loopback address and keeps the token for that URL only', async () => {
    const { server, store, opened, auth, config } = await setup();
    await auth.signIn(config);
    const link = new URL(opened[0]);
    expect(link.searchParams.get('code_challenge_method')).toBe('S256');
    expect(link.searchParams.get('resource')).toBe(server.base + '/mcp');
    expect(link.searchParams.get('scope')).toBe('tools');
    expect(link.searchParams.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    expect(await auth.signedIn(config)).toBe(true);
    const token = await auth.token(config);
    expect(token).toMatch(/^access-/);
    const slot = tokenSlot(config.url);
    expect(store.items.get(slot.id)?.binding).toBe('mcp-oauth:' + config.url);
    expect(await auth.token({ ...config, url: server.base + '/other' })).toBeUndefined();
    expect(await auth.token({ ...config, headers: { Authorization: 'Bearer mine' } })).toBeUndefined();
    await auth.signOut(config);
    expect(await auth.signedIn(config)).toBe(false);
  });

  it('refreshes a token that is about to run out', async () => {
    const { server, auth, config, advance } = await setup({ lifetime: 3600 });
    await auth.signIn(config);
    const first = await auth.token(config);
    advance(3600_000);
    const second = await auth.token(config);
    expect(second).toMatch(/^access-/);
    expect(second).not.toBe(first);
    expect(server.log.filter(entry => entry.path === '/token').map(entry => new URLSearchParams(entry.body).get('grant_type')))
      .toEqual(['authorization_code', 'refresh_token']);
  });

  it('stays signed out when a refresh finishes after signing out', async () => {
    const { server, auth, config, store, advance } = await setup({ lifetime: 3600 });
    await auth.signIn(config);
    advance(3600_000);
    const token = auth.token(config);
    // Sign out while the sign-in server is answering the refresh.
    while (server.log.filter(entry => entry.path === '/token').length < 2) await new Promise(resolve => setImmediate(resolve));
    await auth.signOut(config);
    expect(await token).toBeUndefined();
    expect(store.items.size).toBe(0);
    expect(await auth.signedIn(config)).toBe(false);
  });

  it('stops waiting when the sign-in is cancelled', async () => {
    const { auth, config } = await setup();
    const slow = new McpOAuth({ store: new MemoryStore(), openBrowser: async () => { setTimeout(() => slow.cancel(config), 50); } });
    await expect(slow.signIn(config)).rejects.toThrow('Sign-in was cancelled.');
    expect(await auth.signedIn(config)).toBe(false);
  });

  it('only opens and calls safe endpoints', () => {
    expect(safeEndpoint('https://auth.example.com/authorize')).toBe('https://auth.example.com/authorize');
    expect(safeEndpoint('http://127.0.0.1:9/token')).toBe('http://127.0.0.1:9/token');
    expect(safeEndpoint('http://auth.example.com/authorize')).toBeUndefined();
    expect(safeEndpoint('javascript:alert(1)')).toBeUndefined();
    expect(safeEndpoint('file:///C:/Windows')).toBeUndefined();
    expect(resourceMetadataHint('Bearer resource_metadata="https://example.com/.well-known/oauth-protected-resource"'))
      .toBe('https://example.com/.well-known/oauth-protected-resource');
    expect(resourceMetadataHint('Bearer resource_metadata="http://example.com/x"')).toBeUndefined();
  });

  it('asks for a sign-in on a bearer challenge, then lists tools once signed in', async () => {
    const { server, auth, config } = await setup();
    const directory = await mkdtemp(join(tmpdir(), 'orbit-oauth-'));
    cleanup.push(() => rm(directory, { recursive: true, force: true }));
    await writeFile(join(directory, 'mcp.json'), JSON.stringify({ servers: { Secure: { type: 'http', url: config.url } } }));
    const registry = new McpRegistry(directory, undefined, auth);
    cleanup.push(async () => registry.dispose());
    const [status] = (await registry.status()).servers;
    const first = await registry.check('Secure', status.revision);
    expect(first.signIn).toBe('needed');
    expect(first.error).toMatch(/needs you to sign in/);
    const signed = await registry.signIn('Secure', status.revision);
    expect(signed).toMatchObject({ signIn: 'signed-in', tools: ['whoami'] });
    expect(signed.error).toBeUndefined();
    const mcpCalls = server.log.filter(entry => entry.path === '/mcp' && entry.auth);
    expect(mcpCalls.every(entry => /^Bearer access-/.test(entry.auth!))).toBe(true);
    server.valid.clear();
    const expired = await registry.check('Secure', status.revision);
    expect(expired.error).toMatch(/no longer accepts/);
    const out = await registry.signOut('Secure');
    expect(out.signIn).toBe('needed');
  });

  it('keeps a plain 401 without a bearer challenge as a header problem', async () => {
    const answer = new McpHttpClient({ name: 'Keyed', type: 'http', url: 'http://127.0.0.1:1/mcp', headers: {} }, {
      fetch: (async () => new Response(null, { status: 401 })) as typeof fetch,
    });
    await expect(answer.start()).rejects.toThrow(/Check its headers/);
    expect(answer.signIn).toBeUndefined();
  });
});
