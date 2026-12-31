import { createHash } from 'node:crypto';
import { describeMcpServer, loadMcpConfig, type McpServerConfig, type McpSession, type McpTool, type McpToolResult } from './client';
import { createMcpClient } from './http';
import type { McpToolDescriptor } from './names';
import { toolDigest } from './allowed';
import type { McpOAuth } from './oauth';

const fingerprint = (config: McpServerConfig) => createHash('sha256').update(JSON.stringify(config)).digest('hex');

export interface McpServerStatus {
  revision: string;
  config?: string;
  name: string;
  /** The command of a local server, or the address of an HTTP server without its query. */
  command: string;
  /** How Orbit reaches the server. Missing means a local stdio server. */
  transport?: 'stdio' | 'http';
  /** Tool names from the last check, or undefined if the server has not been checked. */
  tools?: string[];
  /** Tools that were always allowed and now say something else, so Orbit asks first again. Only right after a check. */
  changed?: string[];
  error?: string;
  /** For an HTTP server that uses OAuth: whether it asked for a sign-in, or Orbit holds one. */
  signIn?: 'needed' | 'signed-in';
}

export interface McpStatus {
  servers: McpServerStatus[];
  problems: string[];
}

export const checkTimeoutMs = 15_000;
export const callTimeoutMs = 120_000;

const summary = (config: McpServerConfig) => ({
  name: config.name,
  revision: fingerprint(config),
  command: describeMcpServer(config),
  transport: config.type === 'http' ? 'http' as const : 'stdio' as const,
});

/**
 * Reads the MCP settings, checks servers on request and calls their tools. Each check or call
 * starts the server (or opens a new HTTP session), does its work and stops it again, so nothing
 * runs in the background.
 */
export class McpRegistry {
  readonly #directory: string;
  readonly #active = new Set<McpSession>();
  #disposed = false;
  readonly #checks = new Map<string, { config: string; tools?: string[]; error?: string }>();
  /** Servers whose last check asked for a sign-in, with the metadata hint they gave. */
  readonly #wantsSignIn = new Map<string, { config: string; hint?: string }>();
  readonly #auth?: McpOAuth;
  readonly #descriptors = new Map<string, McpTool[]>();
  readonly #start: (config: McpServerConfig, timeoutMs: number, token?: string) => McpSession;

  constructor(directory: string, start: (config: McpServerConfig, timeoutMs: number, token?: string) => McpSession = createMcpClient, auth?: McpOAuth) {
    this.#directory = directory;
    this.#start = start;
    this.#auth = auth;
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
    const { servers } = await loadMcpConfig(this.#directory);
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
    for (const client of this.#active) client.close();
    this.#active.clear();
  }

  async status(): Promise<McpStatus> {
    const { servers, problems } = await loadMcpConfig(this.#directory);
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
    const client = this.#start(config, checkTimeoutMs, await this.#token(config));
    this.#active.add(client);
    const timeout = setTimeout(() => client.close(), checkTimeoutMs);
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
    const { servers } = await loadMcpConfig(this.#directory);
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

  /** Call one tool on one server. The server is started for this call only. */
  async call(server: string, tool: string, args: Record<string, unknown>, expectedConfig?: string, signal?: AbortSignal): Promise<McpToolResult> {
    const { servers } = await loadMcpConfig(this.#directory);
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
    const client = this.#start(config, callTimeoutMs, token);
    this.#active.add(client);
    const abort = () => client.close();
    signal?.addEventListener('abort', abort, { once: true });
    const timeout = setTimeout(abort, callTimeoutMs);
    try {
      await client.start();
      return await client.callTool(tool, args);
    } finally {
      signal?.removeEventListener('abort', abort);
      this.#active.delete(client);
      clearTimeout(timeout);
      client.close();
    }
  }
}
