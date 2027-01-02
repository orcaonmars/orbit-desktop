import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { McpClient, parseMcpConfig, serverEnvironment } from '../src/main/mcp/client';

const fixture = resolve('test/fixtures/mcp-echo-server.mjs');
const server = { name: 'echo', command: process.execPath, args: [fixture] };
const clients: McpClient[] = [];

function client(timeoutMs = 4000) {
  const created = new McpClient(server, { timeoutMs });
  clients.push(created);
  return created;
}

afterEach(() => {
  while (clients.length) clients.pop()?.close();
});

describe('MCP stdio client', () => {
  it('completes the handshake and lists tools across pages, dropping invalid names', async () => {
    const mcp = client();
    await mcp.start();
    const tools = await mcp.listTools();
    expect(tools.map(tool => tool.name)).toEqual(['echo', 'shout']);
    expect(tools[0].description).toBe('Echo text back');
  });

  it('calls a tool and returns its text', async () => {
    const mcp = client();
    await mcp.start();
    const result = await mcp.callTool('echo', { text: 'hello from Pagoda' });
    expect(result).toEqual({ text: 'hello from Pagoda', isError: false });
    expect((await mcp.callTool('shout', { text: 'quiet' })).text).toBe('QUIET');
  });

  it('reports a tool that failed on the server as an error result', async () => {
    const mcp = client();
    await mcp.start();
    const result = await mcp.callTool('fail', {});
    expect(result.isError).toBe(true);
    expect(result.text).toBe('Disk full');
  });

  it('surfaces a JSON-RPC error from the server', async () => {
    const mcp = client();
    await mcp.start();
    await expect(mcp.callTool('nope', {})).rejects.toThrow(/could not complete/);
  });

  it('times out a server that never answers and stays usable afterwards', async () => {
    const mcp = client(2500);
    await mcp.start();
    await expect(mcp.callTool('hang', {})).rejects.toThrow(/did not answer in time/);
    expect((await mcp.callTool('echo', { text: 'still here' })).text).toBe('still here');
  });

  it('refuses tool names that could be used to smuggle other methods', async () => {
    const mcp = client();
    await mcp.start();
    await expect(mcp.callTool('../admin', {})).rejects.toThrow(/not valid/);
  });

  it('fails cleanly when the executable does not exist', async () => {
    const mcp = new McpClient({ name: 'ghost', command: join(process.cwd(), 'no-such-server.exe'), args: [] }, { timeoutMs: 1000 });
    clients.push(mcp);
    await expect(mcp.start()).rejects.toThrow(/ghost/);
  });
});

describe('MCP settings and environment', () => {
  it('keeps each configured argument and environment value literal at the process boundary', async () => {
    const command = 'C:\\Program Files\\Notes\\reader.exe';
    const intercepted = new Error('Launch recorded');
    const spawn = vi.fn((): never => { throw intercepted; });
    const fragments = ['', 'two words', 'A & B', '"draft"', '100%', 'folder\\', 'a=b', '一行\n二行'];
    for (const first of fragments) for (const second of fragments) {
      const args = ['--title', first, second, '--format', 'text'];
      const env = { NOTES_TITLE: first, NOTES_LABEL: second };
      const { servers, problems } = parseMcpConfig(JSON.stringify({ servers: { notes: { command, args, env } } }));
      expect(problems).toEqual([]);
      const config = servers[0];
      if (config.type === 'http') throw new Error('Expected a local server');
      await expect(new McpClient(config, { spawn }).start()).rejects.toBe(intercepted);
      expect(spawn).toHaveBeenCalledExactlyOnceWith(command, args, expect.objectContaining({
        shell: false, env: expect.objectContaining(env), stdio: ['pipe', 'pipe', 'pipe'],
      }));
      spawn.mockClear();
    }
  });

  it('rejects malformed arguments and environment entries without repeating their values', () => {
    const marker = 'private-notes';
    for (const fields of [
      { args: marker }, { args: [marker, null] }, { args: [marker + '\0'] }, { args: Array(41).fill(marker) },
      { args: [marker.repeat(100)] }, { env: [marker] }, { env: { 'BAD=KEY': marker } },
      { env: { TITLE: marker + '\0' } }, { env: { TITLE: [marker] } }, { env: { TITLE: marker.repeat(700) } },
    ]) {
      const parsed = parseMcpConfig(JSON.stringify({ servers: { notes: { command: 'reader', ...fields } } }));
      expect(parsed.servers).toEqual([]);
      expect(parsed.problems).toHaveLength(1);
      expect(parsed.problems[0]).not.toContain(marker);
    }
  });

  it('accepts a well-formed server list and explains what it drops', () => {
    const parsed = parseMcpConfig(JSON.stringify({
      servers: {
        notes: { command: 'C:\\Tools\\notes.exe', args: ['--read-only'], env: { NOTES_DIR: 'C:\\Notes' } },
        'bad name': { command: 'x' },
        broken: { args: [] },
        badargs: { command: 'y', args: [1] },
      },
    }));
    expect(parsed.servers).toEqual([{ name: 'notes', command: 'C:\\Tools\\notes.exe', args: ['--read-only'], env: { NOTES_DIR: 'C:\\Notes' } }]);
    expect(parsed.problems).toHaveLength(3);
  });

  it('rejects a file that is not JSON or has no servers object', () => {
    expect(parseMcpConfig('{ nope').problems[0]).toMatch(/not valid JSON/);
    expect(parseMcpConfig('{}').servers).toEqual([]);
  });

  it('never passes Pagoda secrets or unrelated variables to a server', () => {
    const previous = process.env.ORBIT_TEST_SECRET;
    process.env.ORBIT_TEST_SECRET = 'sk-should-not-leak';
    try {
      const env = serverEnvironment({ NOTES_DIR: 'C:\\Notes' });
      expect(env).not.toHaveProperty('ORBIT_TEST_SECRET');
      expect(env.NOTES_DIR).toBe('C:\\Notes');
    } finally {
      if (previous === undefined) delete process.env.ORBIT_TEST_SECRET;
      else process.env.ORBIT_TEST_SECRET = previous;
    }
  });
});
