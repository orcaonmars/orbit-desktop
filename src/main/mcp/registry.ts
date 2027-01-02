import { createHash } from 'node:crypto';
import { describeMcpServer, loadMcpConfig, type McpServerConfig, type McpSession, type McpTool, type McpToolResult } from './client';
import { createMcpClient } from './http';
import type { McpToolDescriptor } from './names';
import { toolDigest } from './allowed';
import type { McpOAuth } from './oauth';
import { RunningServers, serverIdleMs, type ServerOwner } from './running';

const fingerprint = (config: McpServerConfig) => createHash('sha256').update(JSON.stringify(config)).digest('hex');

export interface McpServerStatus {
  revision: string;
  config?: string;
  name: string;
  /** The command of a local server, or the address of an HTTP server without its query. */
  command: string;
  /** How Pagoda reaches the server. Missing means a local stdio server. */
  transport?: 'stdio' | 'http';
  /** Tool names from the last check, or undefined if the server has not been checked. */
  tools?: string[];
  /** Tools that were always allowed and now say something else, so Pagoda asks first again. Only right after a check. */
  changed?: string[];
  error?: string;
  /** For an HTTP server that uses OAuth: whether it asked for a sign-in, or Pagoda holds one. */
  signIn?: 'needed' | 'signed-in';
}

export interface McpStatus {
  servers: McpServerStatus[];
  problems: string[];
}

export const checkTimeoutMs = 15_000;
/** The first start of a local server can download it. */
export const localCheckTimeoutMs = 90_000;
export const callTimeoutMs = 120_000;

const summary = (config: McpServerConfig) => ({
  name: config.name,
  revision: fingerprint(config),
  command: describeMcpServer(config),
  transport: config.type === 'http' ? 'http' as const : 'stdio' as const,
});

/**
 * Reads the MCP settings, checks servers on request and calls their tools. A check starts the server (or opens a new
 * HTTP session) and stops it again. A call keeps it open for the same task, so the next call can build on it. It closes
 * when the task ends, its settings change, nobody used it for a while, or Pagoda quits.
 */
export class McpRegistry {
  readonly #directory: string;
  readonly #active = new Set<McpSession>();
  readonly #running: RunningServers;
  readonly #sweepMs: number;
  #sweep?: ReturnType<typeof setInterval>;
  #disposed = false;
  readonly #checks = new Map<string, { config: string; tools?: string[]; error?: string }>();
  /** Servers whose last check asked for a sign-in, with the metadata hint they gave. */
  readonly #wantsSignIn = new Map<string, { config: string; hint?: string }>();
  readonly #auth?: McpOAuth;
  readonly #descriptors = new Map<string, McpTool[]>();
  readonly #start: (config: McpServerConfig, timeoutMs: number, token?: string) => McpSession;

  constructor(directory: string, start: (config: McpServerConfig, timeoutMs: number, token?: string) => McpSession = createMcpClient, auth?: McpOAuth,
    { idleMs = serverIdleMs, sweepMs = 5000 } = {}) {
    this.#directory = directory;
    this.#start = start;
    this.#auth = auth;
    this.#sweepMs = sweepMs;
    this.#running = new RunningServers((config, token) => this.#start(config, callTimeoutMs, token), idleMs);
  }

  /** The settings file can change at any time. While a server is open, look whether it should still be. */
  #watch() {
    if (this.#sweep || this.#disposed) return;
    this.#sweep = setInterval(() => {
      if (this.#running.size) void this.#load().catch(() => undefined);
      else { clearInterval(this.#sweep); this.#sweep = undefined; }
    }, this.#sweepMs);
    this.#sweep.unref();
  }

  async #load() {
    const loaded = await loadMcpConfig(this.#directory);
    this.#running.keep(new Set(loaded.servers.map(fingerprint)));
    return loaded;
  }

  /** The task ended or was stopped, so the servers it used close. */
  endTask(task: string) {
    this.#running.endTask(task);
  }

  async #token(config: McpServerConfig) {
    return config.type === 'http' && this.#auth ? this.#auth.token(config) : undefined;
  }

  async #signInState(config: McpServerConfig): Promise<Pick<McpServerStatus, 'signIn'>> {
    if (config.type !== 'http' || !this.#auth) return {};
    if (await this.#auth.signedIn(config)) return { signIn: 'signed-in' };
    return this.#wantsSignIn.get(config.name)?.config === fingerprint(config) ? { signIn: 'needed' } : {};
  }

  async #find(name: string, revision?: string) {
    const { servers } = await this.#load();
    const config = servers.find(server => server.name === name);
    if (!config) throw new Error('That MCP server is not in the settings file.');
    if (this.#disposed || (revision !== undefined && revision !== fingerprint(config))) {
      throw new Error('The MCP settings changed. Reopen Fleet to review the command.');
    }
    return config;
  }

  /** Sign in to an HTTP server through the browser, then check it again. */
  async signIn(name: string, revision: string): Promise<McpServerStatus> {
    const config = await this.#find(name, revision);
    if (config.type !== 'http' || !this.#auth) throw new Error('Only HTTP servers can be signed in to.');
    await this.#auth.signIn(config, this.#wantsSignIn.get(name)?.hint);
    this.#wantsSignIn.delete(name);
    return this.check(name, revision);
  }

  async cancelSignIn(name: string) {
    const config = await this.#find(name);
    if (config.type === 'http') this.#auth?.cancel(config);
  }

  async signOut(name: string): Promise<McpServerStatus> {
    const config = await this.#find(name);
    if (config.type !== 'http' || !this.#auth) throw new Error('Only HTTP servers can be signed in to.');
    await this.#auth.signOut(config);
    this.#checks.delete(name);
    this.#descriptors.delete(name);
    return { ...summary(config), ...await this.#signInState(config) };
  }

  dispose() {
    this.#disposed = true;
    clearInterval(this.#sweep);
    for (const client of this.#active) client.close(true);
    this.#active.clear();
    this.#running.closeAll(true);
  }

  async status(): Promise<McpStatus> {
    const { servers, problems } = await this.#load();
    return {
      problems,
      servers: await Promise.all(servers.map(async server => {
        const checked = this.#checks.get(server.name);
        return { ...summary(server), ...(checked?.config === fingerprint(server) ? checked : {}), ...await this.#signInState(server) };
      })),
    };
  }

  /** Start one configured server, list its tools, and stop it. The result is kept for the status view and for chat. */
  async check(name: string, revision?: string): Promise<McpServerStatus> {
    const config = await this.#find(name, revision);
    const limit = config.type === 'http' ? checkTimeoutMs : localCheckTimeoutMs;
    const client = this.#start(config, limit, await this.#token(config));
    this.#active.add(client);
    const timeout = setTimeout(() => client.close(), limit);
    try {
      await client.start();
      const tools = await client.listTools();
      this.#descriptors.set(name, tools);
      this.#checks.set(name, { config: fingerprint(config), tools: tools.map(tool => tool.name) });
      this.#wantsSignIn.delete(name);
    } catch (error) {
      this.#descriptors.delete(name);
      const asked = (client as { signIn?: { hint?: string } }).signIn;
      if (asked) this.#wantsSignIn.set(name, { config: fingerprint(config), hint: asked.hint });
      this.#checks.set(name, { config: fingerprint(config), error: error instanceof Error ? error.message.slice(0, 300) : 'The check failed.' });
    } finally {
      this.#active.delete(client);
      clearTimeout(timeout);
      client.close();
    }
    return { ...summary(config), ...this.#checks.get(name), ...await this.#signInState(config) };
  }

  /** Listing tools must never start an executable. Only explicitly checked servers participate. */
  async discover(): Promise<McpToolDescriptor[]> {
    const { servers } = await this.#load();
    return servers.flatMap(server => (this.#checks.get(server.name)?.config === fingerprint(server)
      ? this.#descriptors.get(server.name) ?? [] : []).map(tool => ({
      config: fingerprint(server),
      server: server.name,
      tool: tool.name,
      description: tool.description ?? '',
      inputSchema: tool.inputSchema,
      digest: toolDigest({ description: tool.description ?? '', inputSchema: tool.inputSchema }),
    })));
  }

  /** Call one tool on the server this task uses. It starts with the first call and stays open for the next one. */
  async call(server: string, tool: string, args: Record<string, unknown>, expectedConfig: string | undefined, owner: ServerOwner, signal?: AbortSignal): Promise<McpToolResult> {
    const { servers } = await this.#load();
    const config = servers.find(item => item.name === server);
    if (!config) throw new Error('That MCP server is not in the settings file.');
    if (!expectedConfig || expectedConfig !== fingerprint(config)) {
      throw new Error('The MCP server changed. Check it again before calling this tool.');
    }
    const checked = this.#checks.get(server);
    if (this.#disposed || checked?.config !== expectedConfig || !checked.tools?.includes(tool)) {
      throw new Error('Check this server in Settings before using its tools.');
    }
    const token = await this.#token(config);
    // Refreshing the token can take a while. Nothing starts if the owner pressed Stop meanwhile.
    signal?.throwIfAborted();
    if (this.#disposed) throw new Error('Pagoda is closing.');
    this.#watch();
    return this.#running.call(server, owner, { config, revision: expectedConfig, token }, tool, args, callTimeoutMs, signal);
  }
}
