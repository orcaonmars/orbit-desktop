import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { McpRegistry } from '../src/main/mcp/registry';
import { isMcpToolName, parseMcpArguments, qualifyMcpTools, usableSchema } from '../src/main/mcp/names';
import { toolDefinitions, validateTool } from '../src/main/tools';

const fixture = resolve('test/fixtures/mcp-echo-server.mjs');
const folders: string[] = [];

async function settings(servers: Record<string, unknown>) {
  const folder = await mkdtemp(join(tmpdir(), 'orbit-mcp-'));
  folders.push(folder);
  await writeFile(join(folder, 'mcp.json'), JSON.stringify({ servers }));
  return folder;
}

afterEach(async () => {
  while (folders.length) await rm(folders.pop()!, { recursive: true, force: true });
});

describe('MCP tool names for chat', () => {
  it('gives each tool a provider-safe, unique name under 64 characters', () => {
    const tools = qualifyMcpTools([
      { server: 'notes app', tool: 'search.docs', description: 'Search', inputSchema: { type: 'object' } },
      { server: 'notes_app', tool: 'search_docs', description: 'Same name', inputSchema: {} },
      { server: 'x'.repeat(80), tool: 'y', description: 'Long', inputSchema: {} },
    ]);
    expect(tools[0].name).toBe('mcp__notes_app__search_docs');
    expect(tools[1].name).toBe('mcp__notes_app__search_docs_2');
    for (const tool of tools) {
      expect(tool.name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
      expect(isMcpToolName(tool.name)).toBe(true);
    }
  });

  it('keeps at most 60 tools and shortens long descriptions', () => {
    const many = Array.from({ length: 80 }, (_, index) => ({ server: 's', tool: 't' + index, description: 'd'.repeat(1500), inputSchema: {} }));
    const tools = qualifyMcpTools(many);
    expect(tools).toHaveLength(60);
    expect(tools[0].description).toHaveLength(1000);
  });

  it('replaces a schema that is not an object schema', () => {
    expect(usableSchema('nope')).toEqual({ type: 'object', properties: {} });
    expect(usableSchema({ type: 'object', properties: { q: { type: 'string' } } })).toEqual({ type: 'object', properties: { q: { type: 'string' } } });
  });

  it('reads tool arguments as an object and falls back to an empty object', () => {
    expect(parseMcpArguments('{"text":"hi"}')).toEqual({ text: 'hi' });
    expect(parseMcpArguments('[1,2]')).toEqual({});
    expect(parseMcpArguments('not json')).toEqual({});
    expect(parseMcpArguments(undefined)).toEqual({});
  });
});

describe('MCP tools in the agent tool gate', () => {
  it('accepts an MCP call only when it is offered, and keeps the arguments as text', () => {
    const name = 'mcp__echo__echo';
    expect(validateTool(name, { text: 'hi' }, [name])).toEqual({ name, params: { arguments: '{"text":"hi"}' } });
    expect(() => validateTool(name, { text: 'hi' }, ['read_file'])).toThrow('Unknown or unavailable tool');
    expect(() => validateTool(name, [], [name])).toThrow('Tool arguments must be a JSON object.');
  });

  it('adds external tools to the provider tool list next to the built-in ones', () => {
    const names = toolDefinitions('act', 4, [{ name: 'mcp__echo__echo', description: 'Echo', parameters: { type: 'object', properties: {} } }])
      .map(tool => tool.function.name);
    expect(names).toContain('run_command');
    expect(names.at(-1)).toBe('mcp__echo__echo');
  });
});

describe('McpRegistry discovery and calls', () => {
  it('lists the tools of a configured server and calls one', async () => {
    const folder = await settings({ echo: { command: process.execPath, args: [fixture] } });
    const registry = new McpRegistry(folder);
    expect(await registry.discover()).toEqual([]);
    await registry.check('echo');
    const tools = await registry.discover();
    expect(tools.map(tool => tool.tool)).toEqual(['echo', 'shout']);
    expect(tools[0]).toMatchObject({ server: 'echo', tool: 'echo' });
    const result = await registry.call('echo', 'echo', { text: 'hello' }, tools[0].config, { task: 'task' });
    expect(result).toEqual({ text: 'hello', isError: false });
  });

  it('refuses a server that is not in the settings file', async () => {
    const registry = new McpRegistry(await settings({}));
    await expect(registry.call('missing', 'x', {}, undefined, { task: 'task' })).rejects.toThrow('not in the settings file');
  });

  it('offers no tools from a server that fails its check', async () => {
    const folder = await settings({ broken: { command: process.execPath, args: [join(folders[0] ?? '.', 'missing-server.mjs')] } });
    const registry = new McpRegistry(folder);
    expect(await registry.discover()).toEqual([]);
    await registry.check('broken');
    expect((await registry.status()).servers[0].error).toBeTruthy();
  });
});
