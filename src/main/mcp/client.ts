import { programDangers, refuseDangers } from '../danger';
import { stopServer } from './stop-server';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { mcpErrorMessage } from '../../friendly-error';
import { needsLauncher, packageLauncher } from './launcher';

/**
 * A small client for the Model Context Protocol over stdio: newline-delimited JSON-RPC 2.0
 * with a server process started by Pagoda. Only the parts Pagoda needs are implemented:
 * the initialize handshake, listing tools, and calling a tool. The HTTP transport lives in http.ts.
 */

export const mcpProtocolVersion = '2024-11-05';

/** A local server Pagoda starts as a process. Stdio entries carry no type field, so their fingerprints stay stable. */
export interface McpStdioServerConfig {
  name: string;
  type?: undefined;
  command: string;
  args: string[];
  env?: Record<string, string>;
}

/** A remote server reached with the Streamable HTTP transport. Header values are secrets and never leave the main process. */
export interface McpHttpServerConfig {
  name: string;
  type: 'http';
  url: string;
  headers: Record<string, string>;
}

export type McpServerConfig = McpStdioServerConfig | McpHttpServerConfig;

export interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpToolResult {
  text: string;
  isError: boolean;
}

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };

const nameLimit = /^[a-zA-Z0-9_-]{1,40}$/;
/** What the protocol allows in the name of a tool. */
const toolName = /^(?!.*\.\.)[a-zA-Z0-9_.-]{1,128}$/;
const maxServers = 16;
const maxArgs = 40;
const maxLine = 1_000_000;
const maxTools = 200;

/** Read the user's MCP server list. Anything that does not fit the shape is dropped with a reason. */
export function parseMcpConfig(text: string): { servers: McpServerConfig[]; problems: string[] } {
  if (text.length > 256000) return { servers: [], problems: ['MCP settings exceed the size limit.'] };
  const problems: string[] = [];
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { servers: [], problems: ['The MCP settings file is not valid JSON.'] };
  }
  // Most servers show their setup under `mcpServers`, the name that other apps use.
  const file = value && typeof value === 'object' && !Array.isArray(value) ? value as { servers?: unknown; mcpServers?: unknown } : {};
  const entries = file.servers ?? file.mcpServers;
  if (!entries || typeof entries !== 'object' || Array.isArray(entries)) return { servers: [], problems: ['Add a "servers" object to the MCP settings file.'] };
  const servers: McpServerConfig[] = [];
  for (const [name, raw] of Object.entries(entries as Record<string, unknown>)) {
    if (servers.length >= maxServers) { problems.push(`Only ${maxServers} MCP servers are supported.`); break; }
    const server = raw as Partial<Record<'command' | 'args' | 'env' | 'type' | 'url' | 'headers', unknown>> | null;
    if (!nameLimit.test(name)) { problems.push(`The server name "${name.slice(0, 40)}" can use letters, numbers, dashes and underscores only.`); continue; }
    const type = server && typeof server === 'object' ? server.type : undefined;
    if (type === 'http' || type === 'streamableHttp' || type === 'streamable-http' || (type === undefined && server && typeof server === 'object' && server.url !== undefined && server.command === undefined)) {
      const parsed = parseHttpServer(name, server as Record<string, unknown>);
      if (typeof parsed === 'string') problems.push(parsed);
      else servers.push(parsed);
      continue;
    }
    if (type !== undefined && type !== 'stdio') { problems.push(`${name} uses a server type Pagoda does not support. Use "stdio" or "http".`); continue; }
    if (!server || typeof server !== 'object' || typeof server.command !== 'string' || !server.command.trim() || server.command.length > 260 || /[\0\r\n]/.test(server.command)) {
      problems.push(`${name} needs a command to start it.`);
      continue;
    }
    const args = server.args ?? [];
    if (!Array.isArray(args) || args.length > maxArgs || args.some(arg => typeof arg !== 'string' || arg.length > 1000 || arg.includes('\0'))) {
      problems.push(`${name} has invalid arguments.`);
      continue;
    }
    const env: Record<string, string> = {};
    if (server.env !== undefined) {
      if (!server.env || typeof server.env !== 'object' || Array.isArray(server.env)
        || Object.entries(server.env as Record<string, unknown>).some(([key, item]) => !/^[A-Z_][A-Z0-9_]*$/i.test(key) || typeof item !== 'string' || item.includes('\0') || item.length > 8192)) {
        problems.push(`${name} has invalid environment values.`);
        continue;
      }
      Object.assign(env, server.env);
    }
    servers.push({ name, command: server.command.trim(), args: args as string[], env });
  }
  return { servers, problems };
}

const localHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
/** Headers Pagoda sets itself for the transport. A configured header cannot replace them. */
const reservedHeaders = new Set(['accept', 'content-type', 'content-length', 'host', 'connection', 'transfer-encoding', 'mcp-session-id', 'mcp-protocol-version', 'last-event-id']);
const maxHeaders = 20;

/** Check an MCP server URL. Remote servers need https; plain http is allowed only on this computer. */
export function mcpUrlProblem(text: string): string | undefined {
  if (text.length > 2048 || /[\0\s]/.test(text)) return 'needs a valid URL.';
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return 'needs a valid URL.';
  }
  if (url.username || url.password) return 'cannot carry a user name or password in its URL. Use a header instead.';
  if (url.protocol === 'https:') return undefined;
  if (url.protocol === 'http:' && localHosts.has(url.hostname.toLowerCase())) return undefined;
  return 'needs an https URL. Plain http is allowed only for localhost and 127.0.0.1.';
}

/** What the owner sees for a server: the command for a local one, the address without its query for a remote one. */
export function describeMcpServer(config: McpServerConfig): string {
  if (config.type !== 'http') return config.command;
  const url = new URL(config.url);
  return url.origin + url.pathname;
}

function parseHttpServer(name: string, server: Record<string, unknown>): McpHttpServerConfig | string {
  if (typeof server.url !== 'string' || !server.url.trim()) return `${name} needs a URL.`;
  const url = server.url.trim();
  const problem = mcpUrlProblem(url);
  if (problem) return `${name} ${problem}`;
  if (server.command !== undefined || server.args !== undefined || server.env !== undefined) return `${name} is an HTTP server, so it cannot have a command, arguments or environment.`;
  const headers: Record<string, string> = {};
  if (server.headers !== undefined) {
    const entries = server.headers && typeof server.headers === 'object' && !Array.isArray(server.headers) ? Object.entries(server.headers as Record<string, unknown>) : undefined;
    if (!entries || entries.length > maxHeaders || entries.some(([key, item]) => !/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/.test(key)
      || reservedHeaders.has(key.toLowerCase()) || typeof item !== 'string' || item.length > 8192 || /[\0\r\n]/.test(item))) {
      return `${name} has invalid headers.`;
    }
    for (const [key, item] of entries) headers[key] = item as string;
  }
  return { name, type: 'http', url, headers };
}

export async function loadMcpConfig(directory: string) {
  try {
    return parseMcpConfig(await readFile(join(directory, 'mcp.json'), 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { servers: [], problems: [] };
    throw error;
  }
}

/** Only these variables reach a server. Pagoda's own secrets are never passed along. */
const inheritedEnv = ['PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'COMSPEC', 'HOMEDRIVE', 'HOMEPATH',
  // macOS and Linux.
  'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'TMPDIR', 'XDG_CACHE_HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME'];

export function serverEnvironment(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of inheritedEnv) {
    const value = process.env[key];
    if (value) env[key] = value;
  }
  return { ...env, ...extra };
}

/** The calls Pagoda makes on any MCP server, whatever the transport. */
export abstract class McpSession {
  abstract readonly name: string;
  /** False once the server stopped or forgot this session. The next call then needs a new one. */
  abstract readonly alive: boolean;
  /** True when the server answered that it no longer knows this session, so it did nothing with the last request. */
  get refused() { return false; }
  abstract start(): Promise<void>;
  /** `now` leaves the server no time of its own to finish, because Pagoda is closing. */
  abstract close(now?: boolean): void;
  protected abstract request(method: string, params: unknown): Promise<unknown>;

  async listTools(): Promise<McpTool[]> {
    const tools: McpTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const result = await this.request('tools/list', cursor ? { cursor } : {}) as { tools?: unknown; nextCursor?: unknown };
      if (!Array.isArray(result?.tools)) throw new Error(mcpErrorMessage(this.name, 'unreadable'));
      for (const item of result.tools) {
        const tool = item as Partial<McpTool>;
        if (typeof tool?.name !== 'string' || !toolName.test(tool.name)) continue;
        tools.push({
          name: tool.name,
          description: typeof tool.description === 'string' ? tool.description.slice(0, 1000) : '',
          inputSchema: tool.inputSchema && typeof tool.inputSchema === 'object' ? tool.inputSchema as Record<string, unknown> : { type: 'object' },
        });
        if (tools.length >= maxTools) return tools;
      }
      cursor = typeof result.nextCursor === 'string' ? result.nextCursor : undefined;
      if (!cursor) break;
    }
    return tools;
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<McpToolResult> {
    if (!toolName.test(name)) throw new Error('That tool name is not valid.');
    const result = await this.request('tools/call', { name, arguments: args }) as { content?: unknown; isError?: unknown };
    const parts = Array.isArray(result?.content) ? result.content : [];
    let unread = 0;
    const text = parts.flatMap((item: { type?: unknown; text?: unknown; uri?: unknown; resource?: { text?: unknown } } | null) => {
      const value = item?.type === 'text' ? item.text : item?.type === 'resource' ? item.resource?.text : item?.type === 'resource_link' ? item.uri : undefined;
      if (typeof value === 'string') return [value];
      unread++;
      return [];
    }).join('\n').slice(0, 200_000);
    const note = unread && `[${unread} ${unread === 1 ? 'part of the answer isn’t' : 'parts of the answer aren’t'} text, so Pagoda left ${unread === 1 ? 'it' : 'them'} out.]`;
    return { text: [text, note].filter(Boolean).join('\n'), isError: result?.isError === true };
  }
}

export interface McpClientOptions {
  timeoutMs?: number;
  spawn?: typeof spawn;
}

export class McpClient extends McpSession {
  readonly #config: McpStdioServerConfig;
  readonly #timeoutMs: number;
  readonly #spawn: typeof spawn;
  readonly #pending = new Map<number, Pending>();
  #child?: ChildProcessWithoutNullStreams;
  #nextId = 1;
  #buffer = '';
  #closed = false;
  #failed = false;
  /** Set when the server printed a line that was not JSON, so a later failure can say why. */
  #unreadable = false;

  constructor(config: McpStdioServerConfig, options: McpClientOptions = {}) {
    super();
    this.#config = config;
    this.#timeoutMs = options.timeoutMs ?? 30_000;
    this.#spawn = options.spawn ?? spawn;
  }

  get name() {
    return this.#config.name;
  }

  get alive() {
    return !this.#closed && !this.#failed && this.#child !== undefined;
  }

  async start(): Promise<void> {
    if (this.#closed) throw new Error('The MCP session is closed.');
    if (this.#child) return;
    refuseDangers(programDangers(this.#config.command, this.#config.args, undefined), 'Pagoda didn’t start ' + this.#config.name + '.');
    let { command, args } = this.#config;
    if (needsLauncher(command)) {
      const found = await packageLauncher(command, args);
      if (!found) throw new Error(mcpErrorMessage(this.#config.name, 'missing'));
      if (this.#closed) throw new Error(`${this.#config.name} was closed.`);
      ({ command, args } = found);
    }
    const child = this.#spawn(command, args, {
      env: serverEnvironment(this.#config.env),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      shell: false,
      // Its own group outside Windows, so what a launcher such as npx started ends with it.
      detached: process.platform !== 'win32',
    }) as ChildProcessWithoutNullStreams;
    this.#child = child;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => this.#receive(chunk));
    child.stderr.resume();
    const name = this.#config.name;
    child.stdin.on('error', () => { this.#failed = true; this.#failAll(new Error(mcpErrorMessage(name, 'input'))); });
    child.on('error', error => {
      this.#failed = true;
      const code = (error as NodeJS.ErrnoException).code;
      this.#failAll(new Error(mcpErrorMessage(name, code === 'ENOENT' ? 'missing' : code === 'EACCES' || code === 'EPERM' ? 'denied' : 'start')));
    });
    child.on('exit', () => {
      this.#failed = true;
      this.#failAll(new Error(mcpErrorMessage(name, this.#unreadable ? 'unreadable' : 'stopped')));
    });
    await this.request('initialize', {
      protocolVersion: mcpProtocolVersion,
      capabilities: {},
      clientInfo: { name: 'Pagoda', version: '0' },
    });
    this.#notify('notifications/initialized');
  }

  close(now = false) {
    if (this.#closed) return;
    this.#closed = true;
    this.#failAll(new Error(`${this.#config.name} was closed.`));
    const child = this.#child;
    if (child) {
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
      stopServer(child, now);
    }
  }

  protected request(method: string, params: unknown): Promise<unknown> {
    const child = this.#child;
    if (!child || this.#closed) return Promise.reject(new Error(`${this.#config.name} is not running.`));
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(mcpErrorMessage(this.#config.name, this.#unreadable ? 'unreadable' : 'timeout')));
      }, this.#timeoutMs);
      this.#pending.set(id, { resolve, reject, timer });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }

  #notify(method: string) {
    this.#child?.stdin.write(JSON.stringify({ jsonrpc: '2.0', method }) + '\n');
  }

  #receive(chunk: string) {
    this.#buffer += chunk;
    if (this.#buffer.length > maxLine) {
      this.#failAll(new Error(mcpErrorMessage(this.#config.name, 'too-much')));
      this.close();
      return;
    }
    let index = this.#buffer.indexOf('\n');
    while (index >= 0) {
      const line = this.#buffer.slice(0, index).trim();
      this.#buffer = this.#buffer.slice(index + 1);
      if (line) this.#handle(line);
      index = this.#buffer.indexOf('\n');
    }
  }

  #handle(line: string) {
    let message: { id?: unknown; method?: unknown; result?: unknown; error?: { message?: unknown } };
    try {
      message = JSON.parse(line);
    } catch {
      this.#unreadable = true;
      return;
    }
    if (!message || typeof message !== 'object' || Array.isArray(message)) return;
    if (typeof message.method === 'string' && (Number.isSafeInteger(message.id) || typeof message.id === 'string')) {
      // The server asked us something. Pagoda offers no client features, so decline politely.
      this.#child?.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Not supported by Pagoda.' } }) + '\n');
      return;
    }
    if (typeof message.id !== 'number') return;
    const pending = this.#pending.get(message.id);
    if (!pending) return;
    this.#pending.delete(message.id);
    clearTimeout(pending.timer);
    if (message.error) {
      pending.reject(new Error(mcpErrorMessage(this.#config.name, 'tool')));
    } else {
      pending.resolve(message.result);
    }
  }

  #failAll(error: Error) {
    for (const [id, pending] of this.#pending) {
      clearTimeout(pending.timer);
      this.#pending.delete(id);
      pending.reject(error);
    }
  }
}
