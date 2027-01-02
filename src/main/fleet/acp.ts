import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { Bucket } from '../bridge/policy';
import { cliEnvironment, stopped } from '../installed-cli';

/**
 * Pagoda's own client for the Agent Client Protocol, version 1: JSON-RPC 2.0 over the standard input and output of one
 * program, one message per line. It offers the agent no file and no terminal methods, so the only thing an agent can ask
 * for is a person's permission. Everything it sends is untrusted and bounded.
 */
export const acpVersion = 1;
export const acpLimits = {
  /** Characters in one message. */
  line: 2_000_000,
  /** Characters in one run. */
  total: 256_000_000,
  burst: 5000,
  perSecond: 1000,
  /** Lines that aren't messages at all, such as a banner. */
  noise: 20,
  /** Requests from the agent that wait at the same time. */
  open: 8,
  /** Permission requests in one run. */
  asks: 1000,
  startMs: 60_000,
  /** How long a cancelled agent has to finish by itself. */
  graceMs: 1500,
  /** How long to wait for a program that was ended. */
  endMs: 10_000,
} as const;

export interface AgentCommand { executable: string; args: string[]; /** Added to the clean environment for this one program. */ env?: NodeJS.ProcessEnv }
export class AgentError extends Error { override name = 'AgentError'; }
/** An error the agent answered with. Only its number is kept, because its text can hold anything. */
export class AgentReplyError extends Error { constructor(readonly code: number) { super('The agent answered with error ' + code + '.'); } }

type Json = Record<string, unknown>;
export const isObject = (value: unknown): value is Json => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

export interface ProgramOwner {
  name: string;
  /** Anything arrived, so the agent is alive. */
  alive(): void;
}
export interface AcpHandlers extends ProgramOwner {
  notification(method: string, params: Json): void;
  /** Answers a request, or gives undefined for a method Pagoda doesn't offer. `signal` ends when the answer no longer matters. */
  request(method: string, params: Json, signal: AbortSignal): Promise<Json> | undefined;
  /** The program is gone, or broke the rules. Called once. */
  ended?(error: Error): void;
}

/** Where an agent's settings and sign-in are, when the owner moved them. Pagoda passes the place on and never looks there. */
const agentFolders = ['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_GIT_BASH_PATH'];
export function agentEnvironment() {
  const { CODEX_HOME: _codex, ...env } = cliEnvironment();
  for (const name of agentFolders) if (process.env[name] !== undefined) env[name] = process.env[name];
  return env;
}

const system = (...path: string[]) => join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', ...path);
const ran = (file: string, args: string[], env?: NodeJS.ProcessEnv) => new Promise<void>(done => {
  const child = spawn(file, args, { windowsHide: true, stdio: 'ignore', timeout: 15_000, ...(env ? { env } : {}) });
  child.once('error', () => done());
  child.once('exit', () => done());
});

/**
 * When an agent crashes on Windows, the programs it started stay behind without it. They still name it as their parent.
 * Only those that began while it was alive are its own, so a later program that got the same number is left alone.
 */
const orphanScript = [
  "$ErrorActionPreference = 'SilentlyContinue'",
  '$from = [DateTimeOffset]::FromUnixTimeMilliseconds([long]$env:ORBIT_FROM).LocalDateTime',
  '$until = [DateTimeOffset]::FromUnixTimeMilliseconds([long]$env:ORBIT_UNTIL).LocalDateTime',
  'Get-CimInstance Win32_Process -Filter "ParentProcessId = $([int]$env:ORBIT_PARENT)" | Where-Object { $_.CreationDate -ge $from -and $_.CreationDate -le $until } |',
  "  ForEach-Object { & (Join-Path $env:SystemRoot 'System32\\taskkill.exe') /pid $_.ProcessId /T /F | Out-Null }",
].join('\n');
const endOrphans = (pid: number, from: number, until: number) => ran(system('WindowsPowerShell', 'v1.0', 'powershell.exe'),
  ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(orphanScript, 'utf16le').toString('base64')],
  { SystemRoot: process.env.SystemRoot, ORBIT_PARENT: String(pid), ORBIT_FROM: String(from), ORBIT_UNTIL: String(until) });

/** One agent program that writes one JSON message per line. Every message is bounded, and the program ends with all it started. */
export abstract class AgentProgram {
  readonly #child: ChildProcessWithoutNullStreams;
  readonly #owner: ProgramOwner;
  readonly #rate = new Bucket(acpLimits.burst, acpLimits.perSecond);
  readonly #started = Date.now();
  /** Resolves once the program, and on Windows what it left behind, is gone. */
  readonly #gone: Promise<void>;
  #pending = '';
  #total = 0;
  #noise = 0;
  #failure?: Error;
  #ending?: Promise<void>;

  constructor(command: AgentCommand, directory: string, owner: ProgramOwner) {
    this.#owner = owner;
    const child = this.#child = spawn(command.executable, command.args, { cwd: directory, env: { ...agentEnvironment(), ...command.env }, shell: false,
      windowsHide: true, detached: process.platform !== 'win32', stdio: 'pipe' });
    const lost = () => this.#fail(new AgentError(`${owner.name} stopped unexpectedly. Its copy is kept.`));
    this.#gone = new Promise(done => {
      child.once('error', () => {
        this.#fail(new AgentError(`${owner.name} could not start. Check that it is installed, then try again.`));
        if (child.pid === undefined) done();
      });
      let cleaned: Promise<void> | undefined;
      child.once('exit', () => {
        // Its helpers can outlive it. On Linux and macOS the group they share still has its number.
        if (process.platform === 'win32') cleaned = endOrphans(child.pid!, this.#started - 1000, Date.now());
        else this.#killGroup();
        // Its last words may still be on the way. A helper that holds the output open must not hold up the task.
        setTimeout(() => { child.stdout.destroy(); child.stderr.destroy(); }, 500);
      });
      child.once('close', () => { lost(); void Promise.resolve(cleaned).then(done); });
    });
    child.stdin.on('error', () => {});
    // What it writes for people can hold anything, so Pagoda neither shows nor keeps it.
    child.stderr.on('error', () => {}).resume();
    child.stdout.setEncoding('utf8').on('error', () => {}).on('data', (chunk: string) => {
      if (this.#failure) return;
      try { this.#read(chunk); } catch (error) { this.#fail(error as Error); void this.end(); }
    });
  }

  #killGroup() { try { process.kill(-this.#child.pid!, 'SIGKILL'); } catch { /* It is already gone. */ } }

  /** Why the conversation is over, if it is. */
  protected get failure() { return this.#failure; }
  /** One message. `unreadable` makes the error for one that breaks the rules. */
  protected abstract receive(value: Json, unreadable: () => Error): void;
  /** The conversation is over. Called once. */
  protected abstract lost(error: Error): void;

  #fail(error: Error) {
    if (this.#failure) return;
    this.#failure = error;
    this.lost(error);
  }

  #read(chunk: string) {
    const { name } = this.#owner;
    const tooMuch = () => new AgentError(`${name} sent more than Pagoda accepts, so Pagoda ended it. Its copy is kept.`);
    this.#total += chunk.length;
    if (this.#total > acpLimits.total) throw tooMuch();
    this.#pending += chunk;
    for (let end: number; !this.#failure && (end = this.#pending.indexOf('\n')) !== -1;) {
      const line = this.#pending.slice(0, end).trim();
      this.#pending = this.#pending.slice(end + 1);
      if (line.length > acpLimits.line || !this.#rate.take()) throw tooMuch();
      if (line) this.#message(line);
    }
    if (this.#pending.length > acpLimits.line) throw tooMuch();
  }

  #message(line: string) {
    const unreadable = () => new AgentError(`${this.#owner.name} sent a message Pagoda can’t read, so Pagoda ended it. Its copy is kept.`);
    if (!line.startsWith('{')) {
      if (++this.#noise > acpLimits.noise) throw unreadable();
      return;
    }
    let value: unknown;
    try { value = JSON.parse(line); } catch { throw unreadable(); }
    if (!isObject(value)) throw unreadable();
    this.receive(value, unreadable);
    this.#owner.alive();
  }

  protected write(message: Json) {
    if (!this.#failure && this.#child.stdin.writable) this.#child.stdin.write(JSON.stringify(message) + '\n');
  }

  /** Ends the program with everything it started, and waits until it is gone. */
  end(): Promise<void> {
    return this.#ending ??= (async () => {
      const child = this.#child;
      if (child.pid !== undefined && child.exitCode === null && child.signalCode === null) {
        if (process.platform === 'win32') {
          await ran(system('taskkill.exe'), ['/pid', String(child.pid), '/T', '/F']);
          if (child.exitCode === null) child.kill();
        } else this.#killGroup();
      }
      await Promise.race([this.#gone, wait(acpLimits.endMs, undefined, { ref: false })]);
      this.#fail(new AgentError(`${this.#owner.name} has ended.`));
    })();
  }
}

/** The conversation with one agent in JSON-RPC 2.0: the Agent Client Protocol, or Codex's App Server, which leaves out the version. */
export class RpcConnection extends AgentProgram {
  readonly #handlers: AcpHandlers;
  readonly #waiting = new Map<number, { done: (value: unknown) => void; fail: (error: Error) => void }>();
  readonly #open = new Map<string, AbortController>();
  #next = 0;

  constructor(command: AgentCommand, directory: string, handlers: AcpHandlers, readonly versioned = true) {
    super(command, directory, handlers);
    this.#handlers = handlers;
  }

  protected lost(error: Error) {
    for (const { fail } of this.#waiting.values()) fail(error);
    this.#waiting.clear();
    for (const open of this.#open.values()) open.abort(error);
    this.#open.clear();
    this.#handlers.ended?.(error);
  }

  protected receive(value: Json, unreadable: () => Error) {
    if (this.versioned && value.jsonrpc !== '2.0') throw unreadable();
    const { id, method } = value, params = isObject(value.params) ? value.params : {};
    if (typeof method !== 'string') {
      const call = typeof id === 'number' ? this.#waiting.get(id) : undefined;
      // An answer nobody waits for, or a second one, changes nothing.
      if (!call) return;
      this.#waiting.delete(id as number);
      if (isObject(value.error)) call.fail(new AgentReplyError(Number.isSafeInteger(value.error.code) ? value.error.code as number : 0));
      else call.done(value.result);
      return;
    }
    if (id === undefined) {
      if (method === '$/cancel_request') this.withdraw(params.requestId);
      else this.#handlers.notification(method, params);
      return;
    }
    if (typeof id !== 'string' && !Number.isSafeInteger(id)) throw unreadable();
    this.#answer(id as string | number, method, params, unreadable);
  }

  /** The agent no longer wants an answer. A person's later yes goes nowhere. */
  withdraw(id: unknown, reply = true) {
    const key = JSON.stringify(id), open = this.#open.get(key);
    if (!open) return;
    this.#open.delete(key);
    if (reply) this.#send({ id, error: { code: -32800, message: 'Request cancelled.' } });
    open.abort();
  }

  #answer(id: string | number, method: string, params: Json, unreadable: () => Error) {
    const key = JSON.stringify(id);
    // Two open requests with one number can't be told apart, so an answer to one could count for the other.
    if (this.#open.has(key) || key.length > 200) throw unreadable();
    const refuse = (code: number, message: string) => this.#send({ id, error: { code, message } });
    if (this.#open.size >= acpLimits.open) return refuse(-32603, 'Too many open requests.');
    const controller = new AbortController();
    const reply = this.#handlers.request(method, params, controller.signal);
    if (!reply) return refuse(-32601, 'Method not found.');
    this.#open.set(key, controller);
    const close = (send: () => void) => {
      if (this.#open.get(key) !== controller) return;
      this.#open.delete(key);
      send();
    };
    reply.then(result => close(() => this.#send({ id, result })),
      () => close(() => refuse(-32603, 'The request ended.')));
  }

  #send(message: Json) {
    this.write(this.versioned ? { jsonrpc: '2.0', ...message } : message);
  }

  notify(method: string, params: Json) { this.#send({ method, params }); }

  request(method: string, params: Json, signal?: AbortSignal, timeoutMs?: number): Promise<unknown> {
    if (this.failure) return Promise.reject(this.failure);
    if (signal?.aborted) return Promise.reject(stopped(signal));
    const id = this.#next++;
    return new Promise((done, fail) => {
      const finish = <T>(act: (value: T) => void) => (value: T) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        this.#waiting.delete(id);
        act(value);
      };
      const abort = () => failed(stopped(signal!));
      const failed = finish(fail);
      const timer = timeoutMs === undefined ? undefined : setTimeout(() => failed(new AgentError(`${this.#handlers.name} did not answer in time. Its copy is kept.`)), timeoutMs);
      signal?.addEventListener('abort', abort, { once: true });
      this.#waiting.set(id, { done: finish(done), fail: failed });
      this.#send({ id, method, params });
    });
  }
}
