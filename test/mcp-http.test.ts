import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { describeMcpServer, mcpUrlProblem, parseMcpConfig } from '../src/main/mcp/client';
import { McpHttpClient, createMcpClient } from '../src/main/mcp/http';
import { McpRegistry } from '../src/main/mcp/registry';
import { startFixture, type Fixture, type FixtureOptions } from './fixtures/mcp-http-server';

const fixtures: Fixture[] = [];
const clients: McpHttpClient[] = [];
const dirs: string[] = [];

afterEach(async () => {
  while (clients.length) clients.pop()?.close();
  while (fixtures.length) await fixtures.pop()?.close();
  while (dirs.length) await rm(dirs.pop()!, { recursive: true, force: true });
});

async function fixture(options: FixtureOptions) {
  const started = await startFixture(options);
  fixtures.push(started);
  return started;
}

function client(url: string, headers: Record<string, string> = {}, timeoutMs = 4000) {
  const created = new McpHttpClient({ name: 'remote', type: 'http', url, headers }, { timeoutMs });
  clients.push(created);
  return created;
}

async function until(check: () => boolean) {
  for (let i = 0; i < 100 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 20));
  expect(check()).toBe(true);
}

describe('MCP HTTP client', () => {
  for (const style of ['json', 'sse'] as const) {
    it(`completes the handshake, lists tools and calls them with ${style} responses`, async () => {
      const server = await fixture({ style });
      const mcp = client(server.url);
      await mcp.start();
      expect((await mcp.listTools()).map(tool => tool.name)).toEqual(['echo', 'shout']);
      expect(await mcp.callTool('echo', { text: 'hello from Pagoda' })).toEqual({ text: 'hello from Pagoda', isError: false });
      expect((await mcp.callTool('shout', { text: 'quiet' })).text).toBe('QUIET');
      expect((await mcp.callTool('fail', {})).isError).toBe(true);
      await expect(mcp.callTool('missing', {})).rejects.toThrow(/could not complete/);
      const posts = server.requests.filter(request => request.method === 'POST' && request.body?.method !== undefined);
      expect(posts[0].body?.method).toBe('initialize');
      expect(posts[1].body).toMatchObject({ method: 'notifications/initialized' });
      expect(posts[0].headers.accept).toContain('text/event-stream');
      expect(posts[0].headers.accept).toContain('application/json');
      expect(posts[0].headers['content-type']).toBe('application/json');
      expect(posts[2].headers['mcp-protocol-version']).toBe('2025-03-26');
    });
  }

  it('declines requests the server sends inside an event stream', async () => {
    const server = await fixture({ style: 'sse' });
    const mcp = client(server.url);
    await mcp.start();
    await mcp.listTools();
    await until(() => server.requests.some(request => request.body?.id === 'ask-1'));
    const reply = server.requests.find(request => request.body?.id === 'ask-1');
    expect(reply?.body?.error).toMatchObject({ code: -32601 });
  });

  for (const style of ['json', 'sse'] as const) {
    it(`sends the session id back and ends the session on close (${style})`, async () => {
      const server = await fixture({ style, sessions: true });
      const mcp = client(server.url);
      await mcp.start();
      expect(mcp.sessionId).toBe('session-1');
      await mcp.listTools();
      const later = server.requests.filter(request => request.body?.method !== 'initialize');
      expect(later.length).toBeGreaterThan(1);
      expect(later.every(request => request.headers['mcp-session-id'] === 'session-1')).toBe(true);
      expect(server.requests[0].headers['mcp-session-id']).toBeUndefined();
      mcp.close();
      await until(() => server.requests.some(request => request.method === 'DELETE'));
      expect(server.requests.find(request => request.method === 'DELETE')?.headers['mcp-session-id']).toBe('session-1');
    });
  }

  it('reports an error status from the server', async () => {
    const server = await fixture({ style: 'json', status: 500 });
    await expect(client(server.url).start()).rejects.toThrow('remote could not answer right now. Try again later, or check that the server is running.');
  });

  it('sends configured headers and explains a refused request', async () => {
    const server = await fixture({ style: 'json', requireHeader: ['Authorization', 'Bearer test-token'] });
    await expect(client(server.url).start()).rejects.toThrow(/remote turned down the request\. Check its headers/);
    const mcp = client(server.url, { Authorization: 'Bearer test-token' });
    await mcp.start();
    expect((await mcp.listTools()).length).toBe(2);
  });

  it('reports a session the server no longer knows', async () => {
    const server = await fixture({ style: 'json', sessions: true });
    const mcp = client(server.url);
    await mcp.start();
    server.sessions.length = 0;
    await expect(mcp.listTools()).rejects.toThrow(/ended the session/);
  });

  for (const style of ['json', 'sse'] as const) {
    it(`times out a request that never gets an answer, and stops it on close (${style})`, async () => {
      const server = await fixture({ style });
      const slow = client(server.url, {}, 300);
      await slow.start();
      await expect(slow.callTool('hang', {})).rejects.toThrow(/did not answer in time/);
      const closing = client(server.url);
      await closing.start();
      const pending = closing.callTool('hang', {});
      setTimeout(() => closing.close(), 50);
      await expect(pending).rejects.toThrow(/was closed/);
    });
  }

  it('reports a server that cannot be reached', async () => {
    const server = await fixture({ style: 'json' });
    const url = server.url;
    await fixtures.pop()?.close();
    await expect(client(url).start()).rejects.toThrow(/couldn’t reach remote\. Check your connection and its URL/);
  });

  it('refuses to follow redirects, so headers never go to another address', async () => {
    const fetched: RequestInit[] = [];
    const fake = (async (_url: unknown, init?: RequestInit) => { fetched.push(init!); throw new TypeError('redirect'); }) as typeof fetch;
    const mcp = new McpHttpClient({ name: 'remote', type: 'http', url: 'https://example.test/mcp', headers: {} }, { fetch: fake });
    await expect(mcp.start()).rejects.toThrow(/couldn’t reach remote\. Check your connection and its URL/);
    expect(fetched[0].redirect).toBe('error');
  });

  it('picks the transport from the server settings', () => {
    expect(createMcpClient({ name: 'remote', type: 'http', url: 'https://example.test/mcp', headers: {} }, 1000)).toBeInstanceOf(McpHttpClient);
    expect(createMcpClient({ name: 'local', command: 'node', args: [] }, 1000)).not.toBeInstanceOf(McpHttpClient);
  });
});

describe('MCP HTTP settings', () => {
  it('reads HTTP servers with headers and keeps local servers unchanged', () => {
    const { servers, problems } = parseMcpConfig(JSON.stringify({ servers: {
      remote: { type: 'http', url: 'https://example.test/mcp?team=1', headers: { Authorization: 'Bearer abc', 'X-Team': 'blue' } },
      local: { type: 'http', url: 'http://localhost:8123/mcp' },
      loopback: { url: 'http://127.0.0.1:9000/mcp' },
      stdio: { command: 'node', args: ['server.js'] },
    } }));
    expect(problems).toEqual([]);
    expect(servers[0]).toEqual({ name: 'remote', type: 'http', url: 'https://example.test/mcp?team=1', headers: { Authorization: 'Bearer abc', 'X-Team': 'blue' } });
    expect(servers[1]).toEqual({ name: 'local', type: 'http', url: 'http://localhost:8123/mcp', headers: {} });
    expect(servers[2].type).toBe('http');
    expect(servers[3]).toEqual({ name: 'stdio', command: 'node', args: ['server.js'], env: {} });
    expect(describeMcpServer(servers[0])).toBe('https://example.test/mcp');
  });

  it('requires https except on this computer', () => {
    expect(mcpUrlProblem('https://example.test/mcp')).toBeUndefined();
    expect(mcpUrlProblem('http://localhost:3000/mcp')).toBeUndefined();
    expect(mcpUrlProblem('http://127.0.0.1:3000/mcp')).toBeUndefined();
    expect(mcpUrlProblem('http://example.test/mcp')).toMatch(/https/);
    expect(mcpUrlProblem('http://localhost.example.test/mcp')).toMatch(/https/);
    expect(mcpUrlProblem('http://10.0.0.5/mcp')).toMatch(/https/);
    expect(mcpUrlProblem('ftp://example.test/mcp')).toMatch(/https/);
    expect(mcpUrlProblem('https://user:secret@example.test/mcp')).toMatch(/header/);
    expect(mcpUrlProblem('not a url')).toMatch(/valid URL/);
  });

  it('drops HTTP servers with unsafe settings, with a reason', () => {
    const { servers, problems } = parseMcpConfig(JSON.stringify({ servers: {
      plain: { type: 'http', url: 'http://example.test/mcp' },
      nourl: { type: 'http' },
      mixed: { type: 'http', url: 'https://example.test/mcp', command: 'node' },
      reserved: { type: 'http', url: 'https://example.test/mcp', headers: { 'Mcp-Session-Id': 'x' } },
      split: { type: 'http', url: 'https://example.test/mcp', headers: { Authorization: 'a\r\nHost: evil' } },
      badname: { type: 'http', url: 'https://example.test/mcp', headers: { 'Bad Name': 'x' } },
      sse: { type: 'sse', url: 'https://example.test/sse' },
    } }));
    expect(servers).toEqual([]);
    expect(problems).toHaveLength(7);
    expect(problems.join('\n')).not.toContain('a\r\nHost');
  });
});

describe('MCP registry with HTTP servers', () => {
  async function settings(servers: Record<string, unknown>) {
    const dir = await mkdtemp(join(tmpdir(), 'orbit-mcp-http-'));
    dirs.push(dir);
    await writeFile(join(dir, 'mcp.json'), JSON.stringify({ servers }), 'utf8');
    return dir;
  }

  it('checks an HTTP server in a session of its own and keeps one for the calls of a task, without showing header values', async () => {
    const server = await fixture({ style: 'sse', sessions: true, requireHeader: ['Authorization', 'Bearer test-token'] });
    const dir = await settings({ remote: { type: 'http', url: server.url + '?key=hidden', headers: { Authorization: 'Bearer test-token' } } });
    const registry = new McpRegistry(dir);
    const status = await registry.status();
    expect(status.servers[0]).toMatchObject({ name: 'remote', transport: 'http', command: server.url });
    expect(JSON.stringify(status)).not.toMatch(/test-token|hidden/);
    const checked = await registry.check('remote', status.servers[0].revision);
    expect(checked.tools).toEqual(['echo', 'shout']);
    const result = await registry.call('remote', 'echo', { text: 'over http' }, checked.revision, { task: 'task' });
    expect(result).toEqual({ text: 'over http', isError: false });
    await registry.call('remote', 'echo', { text: 'again' }, checked.revision, { task: 'task' });
    expect(server.sessions).toEqual(['session-1', 'session-2']);
    const closed = () => server.requests.filter(request => request.method === 'DELETE').length;
    await until(() => closed() === 1);
    registry.endTask('task');
    await until(() => closed() === 2);
  });

  it('keeps the failure of an HTTP server for the owner to see', async () => {
    const server = await fixture({ style: 'json', status: 503 });
    const dir = await settings({ remote: { type: 'http', url: server.url } });
    const result = await new McpRegistry(dir).check('remote');
    expect(result.tools).toBeUndefined();
    expect(result.error).toBe('remote could not answer right now. Try again later, or check that the server is running.');
  });
});
