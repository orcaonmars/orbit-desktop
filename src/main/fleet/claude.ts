import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli } from '../installed-cli';
import { AgentError, agentEnvironment, AgentProgram, isObject, type AgentCommand, type ProgramOwner } from './acp';
import { firstMessage, permissionGate, untilStopped, type AgentEnd, type runAgent } from './agent-run';
import { oneLine, pathIn } from './agent-request';
import { claudeArgs } from './agents';
import { promptServer, startPromptServer } from './prompt-server';

/** The first version that takes Orbit's answers and waits for its server before it starts. */
const oldest = [2, 1, 207];
const fileLimit = 1_000_000, textLimit = 20_000, checkMs = 60_000;
const options = [{ optionId: 'allow', kind: 'allow_once' }, { optionId: 'deny', kind: 'reject_once' }];
type Json = Record<string, unknown>;

const text = (value: unknown) => typeof value === 'string' ? value : undefined;
export function recentEnough(version: string) {
  const found = /^(\d+)\.(\d+)\.(\d+)/.exec(version.trim())?.slice(1).map(Number);
  if (!found) return false;
  const index = oldest.findIndex((part, place) => found[place] !== part);
  return index === -1 || found[index] > oldest[index];
}

/** What the file holds now. The program sends only the new text, so the owner sees both. */
async function current(directory: string, path: string) {
  const file = join(directory, path);
  const found = await stat(file).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return undefined; throw new Error('The file can’t be read.'); });
  if (!found) return null;
  if (!found.isFile() || found.size > fileLimit) throw new Error('It is too long to review in full.');
  return readFile(file, 'utf8');
}

/** Turns a tool of the program into the request that Orbit's rules know. Undefined can't be read. */
export async function claudeCall(directory: string, request: Json): Promise<Json | undefined> {
  const name = text(request.tool_name), { input } = request;
  if (!name || !isObject(input)) return;
  if (name.startsWith(`mcp__${promptServer.name}__`)) return;
  const at = (path: unknown) => path === undefined ? {} : { locations: [{ path }] };
  if (name === 'Bash' || name === 'PowerShell') return text(input.command) === undefined ? undefined : { title: input.command, kind: 'execute', rawInput: input };
  if (name === 'Write' || name === 'Edit') {
    const [before, after] = name === 'Write' ? [undefined, input.content] : [input.old_string, input.new_string];
    if (typeof after !== 'string' || (name === 'Edit' && typeof before !== 'string')) return;
    const path = await pathIn(directory, input.file_path);
    const old = name === 'Write' ? await current(directory, path) : before;
    return { title: name === 'Write' ? 'Write ' + path : (input.replace_all === true ? 'Edit every match in ' : 'Edit ') + path, kind: 'edit', rawInput: input,
      content: [{ type: 'diff', path: input.file_path, oldText: old, newText: after }] };
  }
  if (name === 'NotebookEdit') return { title: 'Edit a notebook', kind: 'edit', rawInput: input, ...at(input.notebook_path) };
  if (name === 'Read') return { title: 'Read a file', kind: 'read', rawInput: input, ...at(input.file_path) };
  if (name === 'Glob' || name === 'Grep') return { title: 'Search files', kind: 'search', rawInput: input, ...at(input.path) };
  if (name === 'WebFetch') return { title: 'Open ' + (text(input.url) ?? 'a page'), kind: 'fetch', rawInput: input };
  if (name === 'WebSearch') return { title: 'Search the web', kind: 'fetch', rawInput: input };
  if (name === 'ExitPlanMode' || name === 'EnterPlanMode') return { title: name, kind: 'switch_mode' };
  return { title: 'Use ' + name, kind: 'other', rawInput: input };
}

/** What a tool call looks like in the one line about what the program is doing. */
function doing(name: string, input: unknown) {
  const detail = isObject(input) ? text(input.command) ?? text(input.file_path) ?? text(input.pattern) ?? text(input.url) ?? text(input.query) : undefined;
  return oneLine(detail ? name + ': ' + detail : name);
}

class ClaudeProgram extends AgentProgram {
  readonly #message: (value: Json) => void;
  #turn?: { done: (value: Json) => void; fail: (error: Error) => void };
  constructor(command: AgentCommand, directory: string, owner: ProgramOwner & { message(value: Json): void }) {
    super(command, directory, owner);
    this.#message = value => owner.message(value);
  }
  protected lost(error: Error) { this.#turn?.fail(error); this.#turn = undefined; }
  protected receive(value: Json, unreadable: () => Error) {
    if (typeof value.type !== 'string') throw unreadable();
    this.#message(value);
    if (value.type === 'result') { this.#turn?.done(value); this.#turn = undefined; }
  }
  /** Sends one message and waits for the result of the work on it. */
  turn(message: string): Promise<Json> {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((done, fail) => {
      this.#turn = { done, fail };
      this.write({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: message }] }, parent_tool_use_id: null });
    });
  }
}

async function check(command: AgentCommand, name: string, signal: AbortSignal) {
  const cli = { executable: command.executable, prefix: command.args.slice(0, command.args.length - claudeArgs.length) }, env = agentEnvironment();
  const run = async (args: string[], stdout?: (chunk: string) => void) => {
    try { return await runCli(cli, args, AbortSignal.any([signal, AbortSignal.timeout(checkMs)]), { env, stdout }); }
    catch { signal.throwIfAborted(); throw new AgentError(`${name} could not start. Check that it is installed, then try again.`); }
  };
  let version = '';
  if (await run(['--version'], chunk => { version = (version + chunk).slice(0, 200); }) !== 0 || !recentEnough(version)) throw new AgentError(`${name} is too old for Orbit. Update it, then choose Resume.`);
  // Its output names the account, so only the exit code counts.
  if (await run(['auth', 'status']) !== 0) throw new AgentError(`${name} needs you to sign in. Start ${name} in a terminal, sign in there, then choose Resume.`);
}

/**
 * Runs the owner's own `claude` program on one task, unmodified and in its documented non-interactive mode. The owner signs in
 * with the program itself. Orbit never opens its settings folder. It only asks the program whether it is signed in, and reads
 * the exit code. Every permission request comes back through `prompt-server.ts` and the same gate as for other agents.
 */
export const runClaude: typeof runAgent = async ({ task, command, signal, alive, hooks }): Promise<AgentEnd> => {
  const { name } = task.agent!, directory = task.workspace!;
  let working = false, said = '', unsafe: Error | undefined;
  signal.throwIfAborted();
  await check(command, name, signal);
  const gate = permissionGate(task, hooks, signal, () => working && !unsafe);
  const server = await startPromptServer(async (request, gone) => {
    const { review, reason } = await gate(() => claudeCall(directory, request), options, gone);
    return review ? { allow: true } : { allow: false, message: reason ? 'Orbit refused this: ' + reason : 'The owner declined this. Don’t try it in another way.' };
  });
  let folder: string | undefined, program: ClaudeProgram | undefined;
  try {
    // The token is only in this private folder, never on a command line that other programs can read.
    folder = await mkdtemp(join(tmpdir(), 'orbit-claude-'));
    const config = join(folder, 'mcp.json');
    await writeFile(config, JSON.stringify({ mcpServers: { [promptServer.name]: { type: 'http', url: server.url, headers: { Authorization: 'Bearer ' + server.token }, timeout: 86_400_000 } } }), { mode: 0o600 });
    signal.throwIfAborted();
    program = new ClaudeProgram({ ...command, args: [...command.args, '--mcp-config', config, '--permission-prompt-tool', `mcp__${promptServer.name}__${promptServer.tool}`] }, directory, {
      name, alive,
      message(value) {
        if (value.type === 'system' && value.subtype === 'init') {
          const servers = Array.isArray(value.mcp_servers) ? value.mcp_servers.filter(isObject) : [];
          // Without these two, it would not ask the owner.
          if (value.permissionMode !== 'default' || !servers.some(item => item.name === promptServer.name && (item.status === 'connected' || item.status === 'pending'))) {
            unsafe = new AgentError(`${name} did not start in the mode that asks you first, so Orbit ended it.`);
            throw unsafe;
          }
        }
        if (value.type !== 'assistant' || !working || !isObject(value.message) || !Array.isArray(value.message.content)) return;
        for (const part of value.message.content.filter(isObject)) {
          if (part.type === 'text' && typeof part.text === 'string' && !value.parent_tool_use_id) {
            said = (said + (said && !said.endsWith('\n') ? '\n\n' : '') + part.text).slice(-textLimit);
            hooks.latest(oneLine(said.slice(-300)));
          } else if (part.type === 'tool_use' && typeof part.name === 'string') hooks.latest(doing(part.name, part.input));
        }
      },
    });
    for (let message = firstMessage(task, hooks.guidance()); ;) {
      working = true;
      const result = await untilStopped(program.turn(message), signal, async () => { await program!.end(); }) as Json;
      working = false;
      const problem = result.subtype === 'error_max_turns' ? `${name} reached its own limit before it finished.`
        : result.is_error === true || result.subtype !== 'success' ? `${name} reported an error. Start ${name} in a terminal to check it, then choose Resume.` : undefined;
      const more = problem ? undefined : hooks.guidance();
      if (!more) return { text: said.trim(), ...(problem ? { problem } : {}) };
      message = more;
    }
  } finally {
    working = false;
    await program?.end();
    await server.close();
    if (folder) await rm(folder, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
  }
};
