import { randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { join as joinPath } from 'node:path';
import type { AgentAsk, FleetApproval, FleetApprovalFlag, FleetTask } from '../../fleet-types';
import type { WorkspaceChange } from '../../shared';
import { stopText, toolDangers } from '../danger';
import { linkOnTheWay, outsideLink } from '../links';
import { reviewTaskCommand, usesNetwork } from '../shell';
import { relativeWorkspacePath, requiresReview } from '../workspace';
import { isObject } from './acp';
import { criticalEditReason } from './edit-review-policy';
import { editsWithoutAsking } from './steps';

type Json = Record<string, unknown>;
/** The most text one request can show. A longer one can't be reviewed in full, so it is refused. */
const showLimit = 200_000, fileLimit = 1_000_000;
const fileKinds = ['read', 'edit', 'delete', 'move', 'search'];
/** `switch_mode` is missing on purpose: another mode can mean that the agent stops asking. */
const kinds = [...fileKinds, 'execute', 'fetch', 'think', 'other'];
const commandKeys = ['command', 'cmd', 'commandLine', 'command_line', 'script'];
/** Some edit tools call their action a command. */
const editorVerbs = ['view', 'create', 'str_replace', 'insert', 'undo_edit'];
const folderKeys = ['cwd', 'workdir', 'working_directory', 'workingDirectory', 'directory', 'dir_path', 'dir'];
/** Extra words about a command that change nothing about what it does. */
const remarks = ['description', 'explanation', 'reason', 'title', 'timeout'];

const refuse = (reason: string): never => { throw new Error(reason); };
/** Characters that hide or reorder text are spelled out, so what is shown is what was sent. */
export const visible = (text: string) => text.replace(/[\p{Cf}\p{Cs}\p{Zl}\p{Zp}\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]|\r(?!\n)/gu,
  character => '⟨U+' + character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0') + '⟩');
export const oneLine = (text: string, limit = 300) => {
  const line = visible(text.replace(/\s+/g, ' ').trim());
  return line.length > limit ? line.slice(0, limit) + '…' : line;
};

export interface AgentReview {
  /** Waits for a person. */
  approval?: FleetApproval;
  /** An edit that the task's own rules already allow. */
  allowed?: AgentAsk;
  title: string;
  /** Exactly what is chosen when a person says yes or no. */
  allow: string;
  reject?: string;
  /** Checked again when a person says yes, because the owner can block more commands while the request waits. */
  blocked(): string | undefined;
}

/** The choices the agent offers. Orbit only ever takes the one for this request, never one that covers later requests. */
export function choices(options: unknown): { allow?: string; reject?: string } {
  const list = (Array.isArray(options) ? options.slice(0, 20) : []).filter(isObject).filter(item => typeof item.optionId === 'string');
  const pick = (kind: string) => list.find(item => item.kind === kind)?.optionId as string | undefined;
  return { allow: pick('allow_once'), reject: pick('reject_once') ?? pick('reject_always') };
}

function commandOf(input: unknown): string | undefined {
  if (!isObject(input)) return;
  const values = commandKeys.map(key => input[key]).filter(value => value !== undefined && value !== null);
  if (!values.length) return;
  // Two commands in one request could show one and run the other.
  if (values.length > 1) refuse('The request names more than one command.');
  const [value] = values;
  // Arguments that come separately belong to the command, so they are shown and checked with it.
  const args = input.args ?? [];
  if (!Array.isArray(args)) return refuse('The command can’t be read.');
  if (typeof value === 'string' && value.trim()) return args.length ? join([value, ...args]) : value;
  return Array.isArray(value) && value.length ? join([...value, ...args]) : refuse('The command can’t be read.');
}
function join(words: unknown[]): string {
  if (words.some(word => typeof word !== 'string')) refuse('The command can’t be read.');
  return (words as string[]).map(word => /^[^\s"'`$;|&<>()]+$/.test(word) ? word : JSON.stringify(word)).join(' ');
}

/** Paths in the copy are written from its root. `..` could lead out of it again, so such a command counts as leaving. */
function local(command: string, directory: string) {
  const root = directory.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\\|\//g, '[\\\\/]');
  const short = command.replace(new RegExp(root + '(?=$|[\\\\/\\s\'";|&)\\]])', process.platform === 'win32' ? 'gi' : 'g'), '.');
  return short !== command && /(?:^|[\\/\s'"=])\.\.(?:[\\/\s'"]|$)/.test(command) ? refuse('The command leads out of the copy.') : short;
}

/** The rules for the commands of Orbit's own workers, and the list of blocked commands in every shell's reading. */
function checkCommand(command: string, directory: string) {
  const source = local(command, directory);
  // The shared rules know Windows paths. Elsewhere a full path that is left now leads out of the copy.
  if (process.platform !== 'win32' && /(?:^|[\s'"=(,;|&<>])\/(?!dev\/null(?:[\s'";|&)]|$))/.test(source)) refuse('Blocked. The command uses a path outside the copy.');
  const review = reviewTaskCommand(source, directory);
  if (review.blocked || review.risks?.length) refuse(review.blocked || review.risks!.join('. ') + '.');
}
/** Any text the agent might run. The title counts too: some agents name the command only there. */
function dangerText(title: string, input: unknown, runs: boolean, directory: string) {
  const dangers = [...toolDangers(runs ? 'execute' : 'tool', input, directory), ...toolDangers('execute', { text: title }, directory)];
  return stopText(dangers) ?? (dangers.length ? 'Fleet workers can’t do this.' : undefined);
}

/** A path as the agent spells it, checked by the rules for Orbit's own file tools. */
export async function pathIn(directory: string, value: unknown): Promise<string> {
  if (typeof value !== 'string') return refuse('A path can’t be read.');
  const path = relativeWorkspacePath(directory, value).replaceAll('\\', '/');
  const link = await linkOnTheWay(directory, [path]);
  if (link) refuse(outsideLink(link));
  return path;
}

/** What the file holds now, or null without one. Some programs send only the new text, so the owner sees both. */
export async function fileNow(directory: string, path: string) {
  const file = joinPath(directory, path);
  const found = await stat(file).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return undefined; throw new Error('The file can’t be read.'); });
  if (!found) return null;
  if (!found.isFile() || found.size > fileLimit) throw new Error('It is too long to review in full.');
  return readFile(file, 'utf8');
}

/**
 * Turns a permission request into something a person can judge, or throws a plain reason to refuse it. `call` is the tool
 * call with everything the agent said about it before. All of it is what the agent claims it will do.
 */
export async function reviewRequest(task: FleetTask, call: Json, options: unknown): Promise<AgentReview> {
  const directory = task.workspace!, name = task.agent!.name;
  const { allow, reject } = choices(options);
  const title = typeof call.title === 'string' ? oneLine(call.title) : '';
  if (!allow) return refuse('It offers no way to allow only this request.');
  const kind = call.kind === undefined || call.kind === null ? 'other' : call.kind;
  if (typeof kind !== 'string' || !kinds.includes(kind)) return refuse(kind === 'switch_mode' ? 'Orbit doesn’t let an agent change how it asks.' : 'Orbit doesn’t know this kind of request.');
  if (!title) return refuse('It doesn’t say what it is for.');
  // An unshortened title is checked, because the part that isn't shown could matter.
  const said = String(call.title), input = call.rawInput;
  const command = fileKinds.includes(kind) && isObject(input) && editorVerbs.includes(input.command as string) ? undefined : commandOf(input);
  if (command !== undefined && visible(command) !== command) return refuse('The command has hidden characters.');
  const runs = kind === 'execute' || command !== undefined;
  if (runs && command === undefined && title !== said.trim()) return refuse('The command can’t be shown in full.');
  const blocked = () => dangerText(said, fileKinds.includes(kind) && command === undefined ? undefined : input, runs, directory);
  const stop = blocked();
  if (stop) return refuse(stop);
  if (runs) checkCommand(command ?? said, directory);
  const rest = runs && isObject(input) ? Object.fromEntries(Object.entries(input).filter(([key]) => !commandKeys.includes(key) && (key !== 'args' || command === undefined))) : undefined;
  for (const key of folderKeys) if (typeof rest?.[key] === 'string' && rest[key]) await pathIn(directory, rest[key]);

  const content = Array.isArray(call.content) ? call.content.filter(isObject) : [];
  const changes: WorkspaceChange[] = [];
  for (const item of content.filter(item => item.type === 'diff')) {
    if (typeof item.newText !== 'string' || (typeof item.oldText !== 'string' && item.oldText !== null && item.oldText !== undefined)) return refuse('The change can’t be read.');
    changes.push({ path: await pathIn(directory, item.path), before: item.oldText as string | null ?? null, after: item.newText });
  }
  const paths = new Set(changes.map(change => change.path));
  for (const item of Array.isArray(call.locations) ? call.locations : []) paths.add(await pathIn(directory, isObject(item) ? item.path : undefined));
  // Planned workers get file tools in their assigned folder, not a shell or ambient tool access.
  if (task.group?.lead && (runs || !['read', 'search', 'edit'].includes(kind) || !paths.size ||
    (kind === 'edit' && (task.group.readOnly || !changes.length || [...paths].some(path => !changes.some(change => change.path === path)))))) {
    return refuse('Fleet workers can’t do this.');
  }
  const shown = [...paths].map(path => path || '.');
  if (fileKinds.includes(kind) && kind !== 'search' && !shown.length) return refuse('It names no file.');

  const partly = Boolean(rest && Object.keys(rest).some(key => !remarks.includes(key)));
  const ask: AgentAsk = { name, kind, ...(command !== undefined ? { command } : {}), paths: shown, ...(changes.length ? { changes } : {}), ...(partly ? { partly } : {}) };
  const project = [...paths];
  const flags = new Set<FleetApprovalFlag>(project.map(criticalEditReason).filter(flag => flag !== undefined));
  if (kind === 'fetch' || (runs && usesNetwork(command ?? said))) flags.add('network');
  if (kind === 'edit' && !runs && changes.length && editsWithoutAsking(task) && !flags.size && !project.some(requiresReview)) {
    return { allowed: ask, title, allow, reject, blocked };
  }
  const more = runs ? rest && Object.keys(rest).length ? rest : undefined : changes.length ? undefined : input;
  const raw = more === undefined ? '' : visible(JSON.stringify(more, null, 2));
  const detail = [
    command ?? '',
    title !== command ? title : '',
    shown.length ? shown.map(visible).join('\n') : '',
    ...changes.map(change => [visible(change.path), 'Before', change.before === null ? '(new file)' : visible(change.before), '', 'After', visible(change.after!)].join('\n')),
    raw,
  ].filter(Boolean).join('\n\n');
  if (detail.length > showLimit) return refuse('It is too long to review in full.');
  const summary = name + (runs ? command === undefined ? ' wants to run a command, by its own description' : ' wants to run a command'
    : kind === 'edit' ? ' wants to change files' : kind === 'delete' ? ' wants to delete files' : kind === 'move' ? ' wants to move files'
    : kind === 'read' ? ' wants to read files' : kind === 'fetch' ? ' wants to use the network' : ' asks for permission');
  return { title, allow, reject, blocked, approval: { id: randomUUID(), kind: 'agent', summary, detail, params: {}, requestedAt: Date.now(),
    ...(flags.size ? { flags: [...flags] } : {}), ask } };
}
