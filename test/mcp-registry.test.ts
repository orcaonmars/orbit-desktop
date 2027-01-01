import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { McpSession } from '../src/main/mcp/client';
import type { McpOAuth } from '../src/main/mcp/oauth';
import { McpRegistry } from '../src/main/mcp/registry';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'orbit-mcp-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function writeSettings(servers: Record<string, unknown>) {
  await writeFile(join(dir, 'mcp.json'), JSON.stringify({ servers }), 'utf8');
}

describe('MCP registry', () => {
  it('reports configured servers and their problems without starting anything', async () => {
    await writeSettings({
      echo: { command: process.execPath, args: [resolve('test/fixtures/mcp-echo-server.mjs')] },
      broken: { args: [] },
    });
    const status = await new McpRegistry(dir).status();
    expect(status.servers).toEqual([{ name: 'echo', command: process.execPath, transport: 'stdio', revision: expect.any(String) }]);
    expect(status.problems).toHaveLength(1);
  });

  it('checks a server by listing its tools, then stops it', async () => {
    await writeSettings({ echo: { command: process.execPath, args: [resolve('test/fixtures/mcp-echo-server.mjs')] } });
    const registry = new McpRegistry(dir);
    const result = await registry.check('echo');
    expect(result.tools).toEqual(['echo', 'shout']);
    expect(result.error).toBeUndefined();
    const status = await registry.status();
    expect(status.servers[0].tools).toEqual(['echo', 'shout']);
  });

  it('keeps the failure of a server that will not start, so the owner can see why', async () => {
    await writeSettings({ ghost: { command: join(dir, 'missing-server.exe') } });
    const result = await new McpRegistry(dir).check('ghost');
    expect(result.tools).toBeUndefined();
    expect(result.error).toMatch(/ghost/);
  });

  it('refuses to check a server that is not in the settings', async () => {
    await writeSettings({});
    await expect(new McpRegistry(dir).check('nope')).rejects.toThrow(/not in the settings/);
  });

  it('expires checked tools and approvals when the server settings change', async () => {
    const echo = { command: process.execPath, args: [resolve('test/fixtures/mcp-echo-server.mjs')] };
    await writeSettings({ echo });
    const registry = new McpRegistry(dir);
    expect(await registry.discover()).toEqual([]);
    const original = (await registry.status()).servers[0];
    await registry.check('echo', original.revision);
    const [first] = await registry.discover();
    expect(first.config).toBe((await registry.status()).servers[0].config);
    await writeSettings({ echo: { ...echo, args: [...echo.args, 'changed'] } });
    expect((await registry.status()).servers[0].tools).toBeUndefined();
    await expect(registry.call('echo', 'echo', {}, first.config, { task: 'task' })).rejects.toThrow('changed');
    expect(await registry.discover()).toEqual([]);
    await expect(registry.check('echo', original.revision)).rejects.toThrow('changed');
    await registry.check('echo');
    expect((await registry.discover())[0].config).not.toBe(first.config);
  });

  it('does not start a call that was stopped while its token was refreshed', async () => {
    await writeSettings({ remote: { type: 'http', url: 'https://mcp.example.invalid/mcp' } });
    const calls: string[] = [];
    const session = { start: async () => undefined, close: () => undefined, listTools: async () => [{ name: 'send', description: '', inputSchema: {} }],
      callTool: async (name: string) => { calls.push(name); return { text: 'sent', isError: false }; } };
    let refreshing: (() => void) | undefined;
    const auth = { signedIn: async () => true, token: async () => { refreshing?.(); return 'token'; } };
    const registry = new McpRegistry(dir, () => session as unknown as McpSession, auth as unknown as McpOAuth);
    const { revision } = await registry.check('remote');
    const controller = new AbortController();
    refreshing = () => controller.abort();
    await expect(registry.call('remote', 'send', {}, revision, { task: 'task' }, controller.signal)).rejects.toThrow();
    expect(calls).toEqual([]);
  });

  it('reports no servers when there is no settings file', async () => {
    expect(await new McpRegistry(dir).status()).toEqual({ servers: [], problems: [] });
  });
});
