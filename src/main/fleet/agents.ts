import { randomUUID } from 'node:crypto';
import { open } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, win32 } from 'node:path';
import type { FleetAgentChoice } from '../../fleet-types';
import { programDangers, refuseDangers } from '../danger';
import { cliSearchPath, executable, installedCli } from '../installed-cli';
import type { AgentCommand } from './acp';

/** The owner's own `claude`, which has no Agent Client Protocol of its own. `claude.ts` runs it. */
export const claudeId = 'claude-code';
/** Its documented way to run without a window. `claude.ts` adds where it asks for permission. */
export const claudeArgs = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'default',
  // A project's own settings could allow its commands without asking, so they stay out. The owner's still count.
  '--setting-sources', 'user', '--strict-mcp-config',
  // These need an answer that Orbit can't give: another way of asking, or a choice from a list.
  '--disallowedTools', 'EnterPlanMode', 'ExitPlanMode', 'AskUserQuestion'];

/** The owner's own `codex`, which asks through its App Server. `codex.ts` runs it. */
export const codexId = 'codex-app';
export const codexTerminals = 'unified_exec_tty';
/** Orbit only sees a program start. So no program gets a terminal that takes more input later, and no helpers or tools of Codex's apps act on their own. */
export const codexSwitches = [codexTerminals, 'multi_agent', 'apps', 'plugins'].flatMap(name => ['--disable', name]);
export const codexArgs = ['app-server', ...codexSwitches, '-c', 'web_search="disabled"'];
interface KnownAgent { id: string; name: string; program: string; args: readonly string[]; /** It gets one of the owner's Anthropic keys, and nothing else from Orbit. */ key?: true }
/** Agents Orbit looks for, by the start commands their makers document. Looking never runs them. */
export const knownAgents: readonly KnownAgent[] = [
  { id: claudeId, name: 'Claude Code (your install)', program: 'claude', args: claudeArgs },
  { id: 'claude-acp', name: 'Claude Code (your API key)', program: 'claude-agent-acp', args: [], key: true },
  { id: codexId, name: 'Codex (your install)', program: 'codex', args: codexArgs },
  { id: 'gemini', name: 'Gemini CLI', program: 'gemini', args: ['--acp'] },
  { id: 'opencode', name: 'OpenCode', program: 'opencode', args: ['acp'] },
  { id: 'copilot', name: 'Copilot CLI', program: 'copilot', args: ['--acp', '--stdio'] },
];

/** An agent the owner added by its command line. */
export interface SavedAgent { id: string; name: string; program: string; args: string[] }
export const agentLimits = { saved: 20, name: 40, line: 1000, args: 30 } as const;

const searchPath = () => cliSearchPath(process.env.PATH ?? process.env.Path ?? '');
/** Where the official installer puts `claude`. An app that starts from a menu often has no such entry in its PATH. */
const installedAt = (program: string) => program === 'claude' ? [join(homedir(), '.local', 'bin')] : [];

/**
 * What the small .cmd file of an npm program starts: a script for Node, or a program. Orbit starts that itself, so no text
 * passes through cmd.exe. Any other script gives nothing.
 */
export function npmShim(text: string): { target: string; node: boolean; flags: string[] } | undefined {
  const found = [...text.matchAll(/^.*?("%_prog%"\s+)?((?:--[\w.=-]+\s+)*)"%(?:dp0%|~dp0)\\(node_modules\\[^"%\r\n]+)"\s+%\*\s*$/gm)];
  const [match] = found;
  if (found.length !== 1 || match[3].split('\\').some(part => !part || part === '.' || part === '..')) return;
  const node = Boolean(match[1]);
  if (node ? !/SET "_prog=node"/i.test(text) : !/\.exe$/i.test(match[3])) return;
  return { target: match[3], node, flags: match[2].split(/\s+/).filter(Boolean) };
}

/** A launcher is a short text file, never a whole installer. Bound reads even if it grows after discovery. */
export async function readNpmShim(file: string): Promise<ReturnType<typeof npmShim>> {
  const handle = await open(file, 'r').catch(() => undefined);
  if (!handle) return;
  try {
    const limit = 32 * 1024, info = await handle.stat();
    if (!info.isFile() || info.size > limit) return;
    const bytes = Buffer.alloc(limit + 1);
    let count = 0;
    while (count < bytes.length) {
      const { bytesRead } = await handle.read(bytes, count, bytes.length - count, count);
      if (!bytesRead) break;
      count += bytesRead;
    }
    return count > limit ? undefined : npmShim(bytes.toString('utf8', 0, count));
  } catch { return; }
  finally { await handle.close(); }
}

async function fromShim(file: string): Promise<AgentCommand | undefined> {
  const shim = await readNpmShim(file);
  const target = shim && win32.join(dirname(file), shim.target);
  if (!target || !await executable(target)) return;
  if (!shim.node) return { executable: target, args: [] };
  for (const directory of [dirname(file), ...searchPath()]) {
    const node = join(directory, 'node.exe');
    if (await executable(node)) return { executable: node, args: [...shim.flags, target] };
  }
}

/** Finds a program by name or full path without starting it. */
export async function findProgram(program: string): Promise<AgentCommand | undefined> {
  const windows = process.platform === 'win32';
  if (!isAbsolute(program) && basename(program) !== program) return;
  const extension = windows ? win32.extname(program).toLowerCase() : '';
  const places = isAbsolute(program) ? [program] : [...searchPath(), ...installedAt(program)].map(directory => join(directory, program));
  for (const place of places) {
    for (const file of !windows || ['.exe', '.cmd'].includes(extension) ? [place] : [place + '.exe', place + '.cmd']) {
      if (!await executable(file)) continue;
      const command = windows && file.toLowerCase().endsWith('.cmd') ? await fromShim(file) : { executable: file, args: [] };
      if (command) return command;
    }
  }
  // The Codex app for Windows brings the same program, but not on the PATH.
  const cli = windows && program === 'codex' ? await installedCli('codex') : undefined;
  if (cli) return { executable: cli.executable, args: cli.prefix };
}

/** Splits a command line into a program and its arguments. Quotes group words. Nothing is expanded and no shell reads it. */
export function splitCommand(line: string): string[] {
  const words: string[] = [];
  let word: string | undefined, quote = '';
  for (const character of line) {
    if (quote ? character === quote : character === '"' || character === "'") { quote = quote ? '' : character; word ??= ''; }
    else if (!quote && /\s/.test(character)) { if (word !== undefined) words.push(word); word = undefined; }
    else word = (word ?? '') + character;
  }
  if (quote) throw new Error('Close the quotes in this command.');
  return word === undefined ? words : [...words, word];
}

/** Checks what the owner typed. The program has to exist now, and is found again before each start. */
export async function readAgent(input: { name?: unknown; command?: unknown }): Promise<SavedAgent> {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > agentLimits.name || /[\p{Cc}\p{Cf}]/u.test(name)) throw new Error(`Name the agent in up to ${agentLimits.name} characters.`);
  if (typeof input.command !== 'string' || input.command.length > agentLimits.line || /[\p{Cc}\p{Cf}]/u.test(input.command)) throw new Error('Enter the command that starts the agent on one line.');
  const [program, ...args] = splitCommand(input.command);
  if (!program || args.length > agentLimits.args) throw new Error('Enter the command that starts the agent on one line.');
  refuseDangers(programDangers(program, args, undefined), 'Orbit can’t start this agent.');
  if (!await findProgram(program)) throw new Error('Orbit can’t find that program, or it starts through a script. Enter its full path, or a name on your PATH.');
  return { id: 'own-' + randomUUID(), name, program, args };
}

/** Reads a saved agent back. A damaged one is left out rather than repaired. */
export function savedAgent(value: unknown): SavedAgent | undefined {
  const agent = value as Partial<SavedAgent> | null;
  if (!agent || typeof agent !== 'object' || typeof agent.id !== 'string' || !/^own-[0-9a-f-]{36}$/.test(agent.id)) return;
  if (typeof agent.name !== 'string' || !agent.name || agent.name.length > agentLimits.name || typeof agent.program !== 'string' || !agent.program) return;
  if (!Array.isArray(agent.args) || agent.args.length > agentLimits.args || agent.args.some(arg => typeof arg !== 'string')) return;
  return { id: agent.id, name: agent.name, program: agent.program, args: agent.args };
}

const quoted = (word: string) => /^[^\s"']+$/.test(word) ? word : word.includes('"') ? `'${word}'` : `"${word}"`;
export const commandLine = ({ program, args }: { program: string; args: readonly string[] }) => [program, ...args].map(quoted).join(' ');

/** Every agent the owner can choose, and whether its program is there. */
export const listAgents = (saved: SavedAgent[]): Promise<FleetAgentChoice[]> => Promise.all([...knownAgents, ...saved].map(async (agent: KnownAgent) => ({
  id: agent.id, name: agent.name, command: commandLine(agent), found: Boolean(await findProgram(agent.program)), ...(agent.id.startsWith('own-') ? { own: true as const } : {}), ...(agent.key ? { key: true as const } : {}) })));

/** The exact program and arguments for one start. */
export async function agentCommand(id: string, saved: SavedAgent[]): Promise<AgentCommand> {
  const agent = [...knownAgents, ...saved].find(item => item.id === id);
  if (!agent) throw new Error('This agent is no longer in Orbit. Choose another one.');
  refuseDangers(programDangers(agent.program, agent.args, undefined), 'Orbit can’t start this agent.');
  const found = await findProgram(agent.program);
  if (!found) throw new Error(`Orbit can’t find ${agent.name}. Install it, or check your PATH.`);
  return { executable: found.executable, args: [...found.args, ...agent.args] };
}
