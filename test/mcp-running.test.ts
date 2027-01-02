import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { McpServerConfig, McpSession } from '../src/main/mcp/client';
import { McpRegistry } from '../src/main/mcp/registry';
import { maxRunning, RunningServers } from '../src/main/mcp/running';

let dir: string, log: string, registry: McpRegistry | undefined;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'orbit-mcp-run-'));
  log = join(dir, 'started.txt');
  await writeFile(log, '');
});
afterEach(async () => {
  registry?.dispose();
  registry = undefined;
  await ended(await started());
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const settings = (extra: string[] = []) => writeFile(join(dir, 'mcp.json'), JSON.stringify({ servers: {
  memory: { command: process.execPath, args: [resolve('test/fixtures/mcp-memory-server.mjs'), log, ...extra] } } }));
/** Each server's own process and the helper it started, in the order they started. */
const started = async () => (await readFile(log, 'utf8')).trim().split('\n').filter(Boolean).map(line => line.split(' ').map(Number));
const runs = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const ended = (servers: number[][]) => vi.waitFor(() => expect(servers.flat().filter(runs)).toEqual([]), { timeout: 30_000, interval: 50 });

async function ready(options?: { idleMs?: number; sweepMs?: number }) {
  await settings();
  registry = new McpRegistry(dir, undefined, undefined, options);
  const { revision, error } = await registry.check('memory');
  expect(error).toBeUndefined();
  await ended(await started());
  await writeFile(log, '');
  const remember = async (text: string, task = 'one', project = 'p', config = revision) =>
    (await registry!.call('memory', 'remember', { text }, config, { task, project })).text;
  return { registry, revision, remember };
}

it('keeps a server running between the calls of one task, and apart from other tasks and projects', async () => {
  const { registry, remember } = await ready();
  expect(await remember('a')).toBe('a');
  expect(await remember('b')).toBe('a,b');
  expect(await remember('c', 'two')).toBe('c');
  expect(await remember('d', 'one', 'other project')).toBe('d');
  const servers = await started();
  expect(servers).toHaveLength(3);
  registry.endTask('one');
  await ended([servers[0], servers[2]]);
  expect(servers[1].every(runs)).toBe(true);
  expect(await remember('e', 'two')).toBe('c,e');
  // A task that goes on after its server closed gets a fresh one.
  expect(await remember('f')).toBe('f');
});

it('starts one server for calls that arrive together', async () => {
  const { remember } = await ready();
  const answers = await Promise.all(['a', 'b', 'c'].map(text => remember(text)));
  // They all reached the same server, in whatever order.
  expect(answers.sort((a, b) => b.length - a.length)[0].split(',').sort()).toEqual(['a', 'b', 'c']);
  expect(await started()).toHaveLength(1);
});

it('reports a crash once, without repeating the call, and starts again for the next one', async () => {
  const { registry, revision, remember } = await ready();
  await remember('a');
  await expect(registry.call('memory', 'crash', {}, revision, { task: 'one', project: 'p' })).rejects.toThrow(/memory/);
  expect(await started()).toHaveLength(1);
  expect(await remember('b')).toBe('b');
  expect(await started()).toHaveLength(2);
});

it('closes the server of a call that was stopped, with the helper it started', async () => {
  const { registry, revision } = await ready();
  const controller = new AbortController();
  const call = registry.call('memory', 'hang', {}, revision, { task: 'one' }, controller.signal);
  const failed = expect(call).rejects.toThrow();
  await vi.waitFor(async () => expect(await started()).toHaveLength(1), { timeout: 30_000 });
  controller.abort();
  await failed;
  await ended(await started());
});

it('closes a server soon after its settings change or it is taken out', async () => {
  const { registry, remember } = await ready({ sweepMs: 50 });
  await remember('a');
  await settings(['changed']);
  await ended(await started());
  const { revision } = await registry.check('memory');
  expect(await remember('b', 'one', 'p', revision)).toBe('b');
  await writeFile(join(dir, 'mcp.json'), '{"servers":{}}');
  await ended(await started());
});

it('closes a server that nobody used for a while, and every server when Pagoda quits', async () => {
  const { remember } = await ready({ idleMs: 100 });
  await remember('a');
  await ended(await started());
  expect(await remember('b')).toBe('b');

  const other = await ready();
  await other.remember('a');
  await other.remember('a', 'two');
  expect(await started()).toHaveLength(2);
  other.registry.dispose();
  await ended(await started());
  await expect(other.remember('b')).rejects.toThrow();
});

const config = { name: 'web', type: 'http', url: 'https://example.com/mcp', headers: {} } as McpServerConfig;
/** A server without a process. `lose` makes it forget the session, as a web server does after a while. */
function web() {
  const session = { closed: 0, calls: 0, alive: true, refused: false, lost: false, start: async () => {}, close: () => { session.closed++; session.alive = false; },
    callTool: async () => {
      if (session.lost) { session.alive = false; session.refused = true; throw new Error('Session ended'); }
      session.calls++;
      return { text: 'ok', isError: false };
    } };
  return session;
}

it('opens a new session once when a web server forgot the old one, and when the sign-in changes', async () => {
  const sessions: ReturnType<typeof web>[] = [], tokens: (string | undefined)[] = [];
  const servers = new RunningServers((_config, token) => { tokens.push(token); sessions.push(web()); return sessions.at(-1) as unknown as McpSession; });
  const call = (token?: string) => servers.call('web', { task: 'one' }, { config, revision: 'r', token }, 'look', {}, 1000);
  await call('first');
  sessions[0].lost = true;
  expect(await call('first')).toEqual({ text: 'ok', isError: false });
  expect(sessions.map(item => [item.calls, item.closed > 0])).toEqual([[1, true], [1, false]]);
  await call('second');
  expect(tokens).toEqual(['first', 'first', 'second']);
  expect(sessions[1].closed).toBeGreaterThan(0);
  servers.closeAll();
});

it('closes the server used longest ago when too many run', async () => {
  const sessions: ReturnType<typeof web>[] = [];
  const servers = new RunningServers(() => { sessions.push(web()); return sessions.at(-1) as unknown as McpSession; });
  for (let task = 0; task <= maxRunning; task++) await servers.call('web', { task: String(task) }, { config, revision: 'r' }, 'look', {}, 1000);
  expect(servers.size).toBe(maxRunning);
  expect(sessions.filter(item => item.closed).length).toBe(1);
  expect(sessions[0].closed).toBe(1);
  servers.closeAll();
});
