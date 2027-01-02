import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { McpClient, McpSession, parseMcpConfig, serverEnvironment } from '../src/main/mcp/client';
import { packageLauncher } from '../src/main/mcp/launcher';
import { qualifyMcpTools } from '../src/main/mcp/names';

const server = `let text = '';
process.stdin.setEncoding('utf8').on('data', chunk => {
  text += chunk;
  for (let at; (at = text.indexOf('\\n')) >= 0; text = text.slice(at + 1)) {
    const { id, method } = JSON.parse(text.slice(0, at));
    if (id !== undefined) console.log(JSON.stringify({ jsonrpc: '2.0', id, result: method === 'tools/list' ? { tools: [{ name: process.argv.slice(2).join('_') }] } : {} }));
  }
});`;

let directory: string;
beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'orbit-mcp-')); });
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true, maxRetries: 10 });
});

it('reads the block that servers show in their own instructions', () => {
  const block = { files: { command: 'npx', args: ['-y', '@example/files'] }, search: { url: 'https://search.example/mcp' } };
  expect(parseMcpConfig(JSON.stringify({ mcpServers: block }))).toEqual(parseMcpConfig(JSON.stringify({ servers: block })));
  expect(parseMcpConfig(JSON.stringify({ mcpServers: block })).servers.map(item => item.name)).toEqual(['files', 'search']);
  expect(parseMcpConfig('{}').problems).toHaveLength(1);
});

describe.runIf(process.platform === 'win32')('npx on Windows', () => {
  beforeEach(async () => {
    await mkdir(join(directory, 'node_modules', 'npm', 'bin'), { recursive: true });
    await writeFile(join(directory, 'npx.cmd'), '@exit /b 9');
    await writeFile(join(directory, 'node_modules', 'npm', 'bin', 'npx-cli.js'), server);
  });

  it.each(['npx', 'npx.cmd'])('starts a server given as %s, and no shell reads its arguments', async command => {
    vi.stubEnv('PATH', directory + ';' + process.env.PATH);
    const client = new McpClient({ name: 'files', command, args: ['a-b', 'c.d'] });
    try {
      await client.start();
      expect((await client.listTools()).map(tool => tool.name)).toEqual(['a-b_c.d']);
    } finally { client.close(); }
    const odd = ['-y', '@example/files', '%PATH%', 'a & b', '"quoted"'];
    expect(await packageLauncher(command, odd)).toEqual({ command: expect.stringMatching(/node\.exe$/i),
      args: [join(directory, 'node_modules', 'npm', 'bin', 'npx-cli.js'), ...odd] });
  });

  it('accepts the full path, and says when Node.js is missing', async () => {
    expect((await packageLauncher(join(directory, 'npx.cmd'), []))?.args).toEqual([join(directory, 'node_modules', 'npm', 'bin', 'npx-cli.js')]);
    vi.stubEnv('PATH', join(directory, 'empty'));
    await expect(new McpClient({ name: 'files', command: 'npx', args: [] }).start()).rejects.toThrow('its program wasn’t found');
  });
});

class Answers extends McpSession {
  name = 'files';
  alive = true;
  constructor(private readonly answer: unknown) { super(); }
  async start() {}
  close() {}
  protected async request() { return this.answer; }
}

it('offers tools with long names and names with dots', async () => {
  const long = 'get_every_comment_on_one_page_together_with_its_replies';
  const tools = await new Answers({ tools: [{ name: long }, { name: 'admin.users.list' }, { name: 'not a name' }, { name: 'a/../b' }] }).listTools();
  expect(tools.map(tool => tool.name)).toEqual([long, 'admin.users.list']);
  const names = qualifyMcpTools(tools.map(tool => ({ server: 'a-server-with-a-long-name', tool: tool.name, description: '', inputSchema: {} })));
  for (const { name } of names) expect(name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
  expect(names.map(item => item.tool)).toEqual([long, 'admin.users.list']);
});

it('passes on text inside files and links, and says what it left out', async () => {
  const content = [{ type: 'text', text: 'One' }, { type: 'resource', resource: { uri: 'file:///a.md', text: 'Two' } },
    { type: 'resource_link', uri: 'https://example.com/a' }, { type: 'image', data: 'AAAA', mimeType: 'image/png' }];
  expect((await new Answers({ content }).callTool('read', {})).text)
    .toBe('One\nTwo\nhttps://example.com/a\n[1 part of the answer isn’t text, so Pagoda left it out.]');
  expect((await new Answers({ content: content.slice(0, 1) }).callTool('read', {})).text).toBe('One');
});

it('gives servers on macOS and Linux their home folder', () => {
  vi.stubEnv('HOME', '/home/sample');
  vi.stubEnv('SECRET_KEY', 'never');
  expect(serverEnvironment()).toMatchObject({ HOME: '/home/sample' });
  expect(serverEnvironment()).not.toHaveProperty('SECRET_KEY');
});
