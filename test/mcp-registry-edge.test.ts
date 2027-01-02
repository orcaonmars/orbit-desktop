import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpClient, McpServerConfig } from '../src/main/mcp/client';
import { McpRegistry } from '../src/main/mcp/registry';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'orbit-mcp-edge-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

async function settings(servers: Record<string, unknown>) {
  await writeFile(join(dir, 'mcp.json'), JSON.stringify({ servers }), 'utf8');
}

type Behaviour = { fail?: unknown; tools?: string[]; hang?: boolean };
function fakeStarter(behaviour: Behaviour = {}) {
  const log: string[] = [];
  const clients: { closed: boolean }[] = [];
  const start = (config: McpServerConfig, timeoutMs: number) => {
    log.push('start ' + config.name + ' ' + timeoutMs);
    const state = { closed: false };
    clients.push(state);
    let release = () => {};
    const client = {
      async start() {
        if (behaviour.fail !== undefined) throw behaviour.fail;
        // A hanging server only gives up once it is closed.
        if (behaviour.hang) await new Promise<void>((_resolve, reject) => { release = () => reject(new Error('closed')); });
      },
      async listTools() { return (behaviour.tools ?? ['echo']).map(name => ({ name, description: 'Tool ' + name, inputSchema: { type: 'object' } })); },
      async callTool(tool: string, args: Record<string, unknown>) { log.push('call ' + tool + ' ' + JSON.stringify(args)); return { content: [{ type: 'text', text: 'ok' }] }; },
      close() { state.closed = true; release(); },
    };
    return client as unknown as McpClient;
  };
  return { start, log, clients };
}

const server = { command: process.execPath, args: ['server.mjs'] };

describe('MCP registry edges', () => {
  it('lists no tools until a server is checked', async () => {
    await settings({ files: server });
    const fake = fakeStarter();
    const registry = new McpRegistry(dir, fake.start);
    expect(await registry.discover()).toEqual([]);
    expect(fake.log).toEqual([]);
    const checked = await registry.check('files');
    expect(checked.tools).toEqual(['echo']);
    expect(await registry.discover()).toEqual([{ config: checked.revision, server: 'files', tool: 'echo', description: 'Tool echo', inputSchema: { type: 'object' },
      digest: createHash('sha256').update('["Tool echo",{"type":"object"}]').digest('hex') }]);
    expect(fake.clients.every(client => client.closed)).toBe(true);
  });

  it('refuses a check against an older revision', async () => {
    await settings({ files: server });
    const registry = new McpRegistry(dir, fakeStarter().start);
    await expect(registry.check('files', 'stale')).rejects.toThrow(/settings changed/);
  });

  it('shortens long failures and describes non-error failures plainly', async () => {
    await settings({ files: server });
    const long = await new McpRegistry(dir, fakeStarter({ fail: new Error('x'.repeat(500)) }).start).check('files');
    expect(long.error).toHaveLength(300);
    expect(long.tools).toBeUndefined();
    const odd = await new McpRegistry(dir, fakeStarter({ fail: 'nope' }).start).check('files');
    expect(odd.error).toBe('The check failed.');
  });

  it('forgets tools when a later check fails', async () => {
    await settings({ files: server });
    const behaviour: Behaviour = {};
    const fake = fakeStarter(behaviour);
    const registry = new McpRegistry(dir, fake.start);
    await registry.check('files');
    behaviour.fail = new Error('gone');
    await registry.check('files');
    expect(await registry.discover()).toEqual([]);
    expect((await registry.status()).servers[0]).toMatchObject({ name: 'files', error: 'gone' });
  });

  it('only calls checked tools on the same configuration', async () => {
    await settings({ files: server });
    const fake = fakeStarter({ tools: ['echo'] });
    const registry = new McpRegistry(dir, fake.start);
    await expect(registry.call('files', 'echo', {}, 'anything', { task: 'task' })).rejects.toThrow(/server changed/);
    const { revision } = await registry.check('files');
    await expect(registry.call('files', 'echo', {}, undefined, { task: 'task' })).rejects.toThrow(/server changed/);
    await expect(registry.call('files', 'other', {}, revision, { task: 'task' })).rejects.toThrow(/Check this server/);
    await expect(registry.call('missing', 'echo', {}, revision, { task: 'task' })).rejects.toThrow(/not in the settings/);
    expect(await registry.call('files', 'echo', { text: 'é' }, revision, { task: 'task' })).toEqual({ content: [{ type: 'text', text: 'ok' }] });
    expect(fake.log.at(-1)).toBe('call echo {"text":"é"}');
    expect(fake.log.filter(line => line.startsWith('start'))).toEqual(['start files 90000', 'start files 120000']);
  });

  it('does not start a server for a call that was already stopped', async () => {
    await settings({ files: server });
    const fake = fakeStarter();
    const registry = new McpRegistry(dir, fake.start);
    const { revision } = await registry.check('files');
    const controller = new AbortController();
    controller.abort();
    await expect(registry.call('files', 'echo', {}, revision, { task: 'task' }, controller.signal)).rejects.toThrow();
    expect(fake.log.filter(line => line.startsWith('start'))).toHaveLength(1);
  });

  it('closes running servers on dispose and refuses later work', async () => {
    await settings({ files: server });
    const fake = fakeStarter({ hang: true });
    const registry = new McpRegistry(dir, fake.start);
    const pending = registry.check('files');
    await vi.waitFor(() => expect(fake.clients).toHaveLength(1));
    expect(fake.clients[0].closed).toBe(false);
    registry.dispose();
    expect(fake.clients[0].closed).toBe(true);
    expect((await pending).error).toBe('closed');
    await expect(registry.check('files')).rejects.toThrow(/settings changed/);
  });

  it('keeps server status in configuration order with a revision for each', async () => {
    await settings({ zeta: server, alpha: { ...server, args: ['other.mjs'] } });
    const status = await new McpRegistry(dir, fakeStarter().start).status();
    expect(status.servers.map(item => item.name)).toEqual(['zeta', 'alpha']);
    expect(status.servers[0].revision).not.toBe(status.servers[1].revision);
    expect(status.servers.every(item => /^[a-f0-9]{64}$/.test(item.revision))).toBe(true);
  });
});
