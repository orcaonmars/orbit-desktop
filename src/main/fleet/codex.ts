import { relative, win32 } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { codexSignIn } from '../codex-provider';
import { installedCli, runCli } from '../installed-cli';
import { acpLimits, AgentError, AgentReplyError, isObject, RpcConnection, type AgentCommand } from './acp';
import { firstMessage, permissionGate, untilStopped, type AgentEnd, type runAgent } from './agent-run';
import { programText, ProgramHandoffOutput } from './program-output';
import { fileNow, oneLine, pathIn } from './agent-request';
import { codexArgs, codexSwitches, codexTerminals } from './agents';

const checkMs = 60_000, knownItems = 50;
const options = [{ optionId: 'allow', kind: 'allow_once' }, { optionId: 'deny', kind: 'reject_once' }];
type Json = Record<string, unknown>;
const text = (value: unknown) => typeof value === 'string' && value ? value : undefined;

/** Splits a command line that Codex wrote out with POSIX quotes. Undefined when a quote stays open. */
export function shellWords(line: string): string[] | undefined {
  const words: string[] = [];
  let word: string | undefined, quote = '';
  for (let index = 0; index < line.length; index++) {
    const character = line[index], next = line[index + 1];
    if (quote === "'") { if (character === "'") quote = ''; else word += character; }
    else if (quote) {
      if (character === '"') quote = '';
      else if (character === '\\' && next !== undefined && '\\"$`'.includes(next)) { word += next; index++; }
      else word += character;
    } else if (character === "'" || character === '"') { quote = character; word ??= ''; }
    else if (/\s/.test(character)) { if (word !== undefined) words.push(word); word = undefined; }
    else if (character === '\\' && next !== undefined) { word = (word ?? '') + next; index++; }
    else word = (word ?? '') + character;
  }
  if (quote) return;
  return word === undefined ? words : [...words, word];
}

/** Only a shell that belongs to the system is left out of what the owner sees. The model can name any other program as its shell. */
function systemShell(program: string, windows: boolean) {
  if (!windows) return /^(?:\/usr(?:\/local)?|\/opt\/homebrew)?\/bin\/(?:ba|z|da)?sh$/.test(program) ? 'sh' : undefined;
  if (!win32.isAbsolute(program) || win32.normalize(program) !== program) return;
  const { SystemRoot = 'C:\\Windows', ProgramFiles = 'C:\\Program Files' } = process.env, path = program.toLowerCase();
  if (path === win32.join(SystemRoot, 'System32', 'cmd.exe').toLowerCase()) return 'cmd';
  if (path === win32.join(SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe').toLowerCase()) return 'powershell';
  return new RegExp('^' + ProgramFiles.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\\\powershell\\\\\\d+\\\\pwsh\\.exe$').test(path) ? 'powershell' : undefined;
}

/** What the shell is told to do. Without a known shell around it, the line stays as it was sent. */
export function codexScript(line: string, windows = process.platform === 'win32'): string {
  const words = shellWords(line), shell = words && systemShell(words[0] ?? '', windows);
  if (!words || !shell) return line;
  const script = words.at(-1)!, flags = words.slice(1, -1).join(' ');
  const known = shell === 'sh' ? /^-l?c$/ : shell === 'cmd' ? /^\/c$/i : /^(?:-NoProfile )?-Command$/i;
  return known.test(flags) ? script : line;
}

/** The old and new text of each part of a unified diff. Undefined when it isn't one. */
export function diffParts(diff: string): { before: string; after: string }[] | undefined {
  const parts: { before: string; after: string }[] = [];
  const lines = diff.split('\n');
  if (lines.at(-1) === '') lines.pop();
  for (const line of lines) {
    if (/^@@ .*@@/.test(line)) { parts.push({ before: '', after: '' }); continue; }
    if (line.startsWith('\\')) continue;
    const part = parts.at(-1), sign = line[0];
    if (!part || !' +-'.includes(sign ?? ' ')) return;
    if (sign !== '+') part.before += line.slice(1) + '\n';
    if (sign !== '-') part.after += line.slice(1) + '\n';
  }
  return parts.length ? parts : undefined;
}

/** A file change with everything it would do, or undefined when a part of it can't be shown. */
async function changeCall(directory: string, item: Json | undefined): Promise<Json | undefined> {
  if (!item || !Array.isArray(item.changes) || !item.changes.length) return;
  const content: Json[] = [], locations: Json[] = [], names: string[] = [];
  let kind = 'edit';
  for (const change of item.changes) {
    if (!isObject(change) || !isObject(change.kind) || typeof change.diff !== 'string') return;
    const path = await pathIn(directory, change.path), { type, move_path: target } = change.kind;
    names.push(path);
    locations.push({ path: change.path });
    if (type === 'add') content.push({ type: 'diff', path: change.path, oldText: await fileNow(directory, path), newText: change.diff });
    else if (type === 'delete') kind = 'delete';
    else if (type === 'update') {
      const moved = target !== undefined && target !== null, parts = diffParts(change.diff);
      if (moved) {
        names.push(await pathIn(directory, target));
        locations.push({ path: target });
        if (kind === 'edit') kind = 'move';
      }
      if (!parts && !(moved && !change.diff.trim())) return;
      content.push(...(parts ?? []).map(({ before, after }) => ({ type: 'diff', path: change.path, oldText: before, newText: after })));
    } else return;
  }
  const verb = kind === 'delete' ? 'Delete or change ' : kind === 'move' ? 'Move or change ' : 'Change ';
  return { title: verb + names.join(', '), kind, content, locations };
}

/** Turns a question of the App Server into the request that Orbit's rules know. Undefined can't be read. */
export async function codexCall(directory: string, method: string, params: Json, item?: Json): Promise<Json | undefined> {
  if (method === 'item/fileChange/requestApproval') {
    if (params.grantRoot !== undefined && params.grantRoot !== null) throw new Error('It asks for a whole folder instead of one change.');
    return changeCall(directory, item);
  }
  if (method === 'item/commandExecution/requestApproval') {
    // Other kinds send input to a program that already runs, which can't be judged by itself.
    if (params.kind !== undefined && params.kind !== null && params.kind !== 'command') return;
    const { networkApprovalContext: network } = params;
    if (network !== undefined && network !== null) {
      if (!isObject(network) || !text(network.host)) return;
      return { title: 'Connect to ' + String(network.host), kind: 'fetch', rawInput: { host: network.host, protocol: network.protocol } };
    }
    const command = text(params.command);
    if (!command) return;
    const script = codexScript(command), cwd = text(params.cwd), reason = text(params.reason);
    return { title: script, kind: 'execute', rawInput: { command: script, ...(cwd && relative(directory, cwd) ? { cwd } : {}), ...(reason ? { reason } : {}) } };
  }
  if (method === 'item/permissions/requestApproval') throw new Error('Orbit doesn’t give an agent more rights for later steps.');
  if (method === 'mcpServer/elicitation/request') throw new Error('Orbit doesn’t pass on questions from Codex’s tool servers.');
}

/** A no in the words of each question. The App Server continues with the turn. */
const no = (method: string): Json => method === 'item/permissions/requestApproval' ? { permissions: {}, scope: 'turn' }
  : method === 'mcpServer/elicitation/request' ? { action: 'decline', content: null, _meta: null } : { decision: 'decline' };

function problemOf(name: string, turn: Json): string | undefined {
  if (turn.status === 'completed') return;
  if (turn.status === 'interrupted') return `${name} stopped before it finished.`;
  const info = isObject(turn.error) ? turn.error.codexErrorInfo : undefined;
  if (info === 'usageLimitExceeded') return `${name} reached the limit of your plan. Choose Resume once it has reset.`;
  if (info === 'unauthorized') return `${name} needs you to sign in. Start codex in a terminal, sign in there, then choose Resume.`;
  if (info === 'contextWindowExceeded' || info === 'sessionBudgetExceeded') return `${name} reached its own limit before it finished.`;
  return `${name} reported an error. Start codex in a terminal to check it, then choose Resume.`;
}

const cliOf = (command: AgentCommand) => ({ executable: command.executable, prefix: command.args.slice(0, -codexArgs.length) });

/** Only an explicit missing subcommand can change a new task to the existing exec provider. Never retry a started agent. */
export async function execOnly(command: AgentCommand) {
  const cli = cliOf(command);
  let error = '';
  const code = await runCli(cli, ['app-server', '--help'], AbortSignal.timeout(10_000), {
    stderr: chunk => { error = (error + chunk).slice(-4096); },
  }).catch(() => null);
  if (code !== 2 || !/unrecogni[sz]ed subcommand ['\x60"]app-server['\x60"]/i.test(error)) return false;
  // A different shim on PATH could lead the provider to a different account.
  const provider = await installedCli('codex');
  return provider?.executable === cli.executable && provider.prefix.length === cli.prefix.length && provider.prefix.every((word, i) => word === cli.prefix[i]);
}

async function check(command: AgentCommand, name: string, signal: AbortSignal) {
  const cli = cliOf(command);
  const active = AbortSignal.any([signal, AbortSignal.timeout(checkMs)]);
  let list = '';
  try {
    const code = await runCli(cli, [...codexSwitches, 'features', 'list'], active, { stdout: chunk => { list = (list + chunk).slice(-100_000); } });
    // Without this switch, a program that was allowed once could be sent more commands without a question.
    if (code !== 0 || !new RegExp('^' + codexTerminals + '\\s.*\\bfalse\\s*$', 'm').test(list)) {
      throw new AgentError(`This version of ${name} can’t ask Orbit before each step. Update Codex, then choose Resume. Or start a new task with ChatGPT · Codex CLI as its provider.`);
    }
    if (await codexSignIn(cli, active) === 'signed-out') throw new AgentError(`${name} needs you to sign in. Start codex in a terminal, sign in there, then choose Resume.`);
  } catch (error) {
    signal.throwIfAborted();
    throw error instanceof AgentError ? error : new AgentError(`${name} could not start. Check that it is installed, then try again.`);
  }
}

/**
 * Runs the owner's own `codex` program on one task through its App Server, unmodified and signed in by the owner through the
 * program itself. Orbit never asks it for the account. Every question comes back through the same gate as for other agents.
 */
export const runCodex: typeof runAgent = async ({ task, command, signal, alive, hooks, version }): Promise<AgentEnd> => {
  const { name } = task.agent!, directory = task.workspace!;
  let thread: string | undefined, working = false, canSteer = true, said = '', live = '';
  let report = task.group?.lead ? new ProgramHandoffOutput() : undefined;
  const items = new Map<string, Json>(), ended = new Map<unknown, Json>();
  let completed: ((turn: Json) => void) | undefined, failed: ((error: Error) => void) | undefined;
  signal.throwIfAborted();
  await check(command, name, signal);
  const gate = permissionGate(task, hooks, signal, () => working);
  // A project the owner trusts in Codex could bring rules that allow its own commands without asking. This applies to this run only.
  const untrusted = [...new Set([directory, task.worktree?.root ?? directory])].map(folder => JSON.stringify(folder) + '={trust_level="untrusted"}').join(',');
  const env = { ...command.env, ...(process.env.CODEX_HOME === undefined ? {} : { CODEX_HOME: process.env.CODEX_HOME }) };
  const server = new RpcConnection({ ...command, env, args: [...command.args, '-c', `projects={${untrusted}}`] }, directory, {
    name, alive,
    ended: error => failed?.(error),
    notification(method, params) {
      if (method === 'serverRequest/resolved') return server.withdraw(params.requestId, false);
      if (!thread || params.threadId !== thread) return;
      if (method === 'turn/completed' && isObject(params.turn)) {
        ended.set(params.turn.id, params.turn);
        completed?.(params.turn);
      } else if (method === 'item/agentMessage/delta' && typeof params.delta === 'string') {
        live = (live + params.delta).slice(-300);
        hooks.latest(oneLine(live));
      } else if (method === 'item/fileChange/patchUpdated' && typeof params.itemId === 'string') {
        const item = items.get(params.itemId);
        if (item) items.set(params.itemId, { ...item, changes: params.changes });
      } else if ((method === 'item/started' || method === 'item/completed') && isObject(params.item) && typeof params.item.id === 'string') {
        const { item } = params, id = String(item.id);
        if (method === 'item/completed') {
          items.delete(id);
          if (item.type !== 'agentMessage' || typeof item.text !== 'string') return;
          live = '';
          const added = (said ? '\n\n' : '') + item.text;
          report?.append(added);
          said = programText(said + added);
          return hooks.latest(oneLine(item.text.slice(-300)));
        }
        if (item.type === 'commandExecution' && typeof item.command === 'string') hooks.latest(oneLine(codexScript(item.command)));
        if (item.type !== 'fileChange') return;
        items.set(id, item);
        if (items.size > knownItems) items.delete(items.keys().next().value!);
      }
    },
    request(method, params, gone) {
      if (!/^item\/(?:commandExecution|fileChange|permissions)\/requestApproval$|^mcpServer\/elicitation\/request$/.test(method)) return;
      if (!thread || params.threadId !== thread) return Promise.resolve(no(method));
      return gate(() => codexCall(directory, method, params, items.get(String(params.itemId))), options, gone)
        .then(({ review }) => review ? { decision: 'accept' } : no(method));
    },
  }, false);
  /** Sends one message and waits until the work on it has ended. */
  const work = async (message: string) => {
    ended.clear();
    let id: unknown;
    const end = new Promise<Json>((done, fail) => {
      completed = turn => {
        if (typeof id !== 'string' || turn.id !== id) return;
        working = false; // No more approvals while a final guidance acknowledgment is in flight.
        done(turn);
      };
      failed = fail;
    });
    end.catch(() => {});
    const started = await server.request('turn/start', { threadId: thread, input: [{ type: 'text', text: message, text_elements: [] }], approvalPolicy: 'untrusted', approvalsReviewer: 'user',
      sandboxPolicy: { type: 'workspaceWrite', writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false } }, signal, acpLimits.startMs);
    id = isObject(started) && isObject(started.turn) ? started.turn.id : undefined;
    if (typeof id !== 'string' || !id) throw new AgentError(`${name} did not start its work.`);
    // It can end before the answer about its start is read.
    if (ended.has(id)) return ended.get(id)!;
    const detach = hooks.onGuidance(async text => {
      if (!canSteer || ended.has(id)) return false;
      try {
        const reply = await server.request('turn/steer', {
          threadId: thread, expectedTurnId: id, input: [{ type: 'text', text, text_elements: [] }],
        }, signal, acpLimits.startMs);
        if (!isObject(reply) || reply.turnId !== id) throw new AgentError(name + ' did not confirm guidance for this turn. Its copy is kept.');
        return true;
      } catch (error) {
        if (signal.aborted) return false;
        if (error instanceof AgentReplyError) {
          // An older server, or a turn that just ended. Send these notes with the next message.
          if (error.code === -32601) canSteer = false;
          return false;
        }
        // An unknown outcome must not trigger a second request on its own.
        failed?.(error as Error);
        throw error;
      }
    });
    try {
      return await untilStopped(end, signal, async () => {
        server.request('turn/interrupt', { threadId: thread, turnId: id }).catch(() => {});
        await Promise.race([end.catch(() => {}), wait(acpLimits.graceMs)]);
      }) as Json;
    } finally { await detach(); }
  };
  try {
    await server.request('initialize', { clientInfo: { name: 'orbit-desktop', title: 'Orbit Desktop', version }, capabilities: { experimentalApi: false, requestAttestation: false } }, signal, acpLimits.startMs);
    server.notify('initialized', {});
    // It starts read-only, because a start with write access would mark the project as trusted in the owner's own settings.
    const opened = await server.request('thread/start', { cwd: directory, approvalPolicy: 'untrusted', approvalsReviewer: 'user', sandbox: 'read-only', ephemeral: true }, signal, acpLimits.startMs);
    if (!isObject(opened) || !isObject(opened.thread) || !text(opened.thread.id)) throw new AgentError(`${name} did not open a session.`);
    if (opened.approvalPolicy !== 'untrusted' || opened.approvalsReviewer !== 'user') throw new AgentError(`${name} did not start in the mode that asks you first, so Orbit ended it.`);
    thread = String(opened.thread.id);
    for (let message = firstMessage(task, hooks.guidance()); ;) {
      working = true;
      const turn = await work(message);
      working = false;
      const problem = problemOf(name, turn), more = problem ? undefined : hooks.guidance();
      if (!more) return { text: report?.result() ?? said.trim(), ...(problem ? { problem } : {}) };
      if (report) { said = ''; report = new ProgramHandoffOutput(); }
      message = more;
    }
  } catch (error) {
    if (error instanceof AgentReplyError) throw new AgentError(`${name} answered with error ${error.code}. Start codex in a terminal to check it, then choose Resume.`);
    throw error;
  } finally {
    working = false;
    await server.end();
  }
};
