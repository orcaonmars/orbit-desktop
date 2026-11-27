/** Slash commands and @-mentions typed in the composer. Shared by the window and the main process. */

export type CommandSource = 'built-in' | 'workspace' | 'personal';
export interface SlashCommand {
  name: string;
  description: string;
  source: CommandSource;
  /** Prompt text for a custom command. `$ARGUMENTS` is replaced by whatever follows the command name. */
  body?: string;
  /** Built-in commands that only make sense in a task with a folder. */
  task?: boolean;
  hint?: string;
}

export const commandLimits = { files: 60, bytes: 16_000, description: 120 } as const;
export const commandNamePattern = /^[a-z0-9][a-z0-9-]{0,39}$/;

export const builtInCommands: readonly SlashCommand[] = [
  { name: 'compact', description: 'Summarize older messages to free up context', source: 'built-in' },
  { name: 'init', description: 'Draft an ORBIT.md with notes about this project', source: 'built-in', task: true },
  { name: 'new', description: 'Start a new chat or task of the same kind', source: 'built-in' },
  { name: 'plan', description: 'Start a new Plan task in a folder', source: 'built-in' },
  { name: 'model', description: 'Choose the model for this chat', source: 'built-in' },
  { name: 'files', description: 'Browse the files in this task\'s folder', source: 'built-in', task: true },
  { name: 'prompts', description: 'Open your saved prompts', source: 'built-in' },
  { name: 'help', description: 'Show what you can type in the message box', source: 'built-in' },
];

export const initPrompt = [
  'Look around this project and draft an ORBIT.md file at the top of the folder for future tasks.',
  'Read the README, the package or build files and a few key source files first.',
  'Keep it short and specific: what the project is, how to build, test and run it, the folder layout, code style rules you can see, and anything easy to get wrong.',
  'If ORBIT.md already exists, propose improvements to it instead of replacing what the owner wrote.',
  'Propose the file with write_file or edit_file so I can review it. If this mode cannot write files, show the full proposed file in your reply instead.',
].join(' ');

export interface ComposerToken { kind: 'command' | 'mention'; query: string; start: number; end: number }

/** Finds a slash command at the very start, or an @-mention, at the text cursor. */
export function composerToken(text: string, cursor = text.length): ComposerToken | undefined {
  const before = text.slice(0, cursor);
  const command = /^\/([a-z0-9-]*)$/i.exec(before);
  if (command) return { kind: 'command', query: command[1].toLowerCase(), start: 0, end: cursor };
  const mention = /(^|\s)@([^\s@]*)$/.exec(before);
  if (mention) return { kind: 'mention', query: mention[2], start: cursor - mention[2].length - 1, end: cursor };
  return undefined;
}

export function parseSlash(text: string) {
  const match = /^\/([a-z0-9][a-z0-9-]*)(?:\s+([\s\S]*))?$/i.exec(text.trim());
  return match ? { name: match[1].toLowerCase(), args: (match[2] ?? '').trim() } : undefined;
}

export function expandCommand(body: string, args: string) {
  if (body.includes('$ARGUMENTS')) return body.split('$ARGUMENTS').join(args);
  return args ? body.trimEnd() + '\n\n' + args : body;
}

export function matchCommands(query: string, commands: readonly SlashCommand[], inTask: boolean) {
  const usable = commands.filter(command => inTask || !command.task);
  const starts = usable.filter(command => command.name.startsWith(query));
  const contains = usable.filter(command => !command.name.startsWith(query) && (command.name.includes(query) || command.description.toLowerCase().includes(query)));
  return [...starts, ...contains];
}

/** Reads a command file: an optional `description:` line or front matter, then the prompt. */
export function parseCommandFile(fileName: string, source: Exclude<CommandSource, 'built-in'>, text: string): SlashCommand | undefined {
  const name = fileName.replace(/\.md$/i, '').toLowerCase();
  if (!/\.md$/i.test(fileName) || !commandNamePattern.test(name) || text.length > commandLimits.bytes) return undefined;
  // trimStart also drops a byte order mark.
  let body = text.replace(/\r\n/g, '\n').trimStart();
  let description = '';
  const front = /^---\n([\s\S]*?)\n---\n?/.exec(body);
  if (front) {
    description = /^description:\s*(.+)$/m.exec(front[1])?.[1] ?? '';
    body = body.slice(front[0].length);
  } else {
    const line = /^description:\s*(.+)\n/i.exec(body);
    if (line) { description = line[1]; body = body.slice(line[0].length); }
  }
  body = body.trim();
  if (!body) return undefined;
  description = description.trim().replace(/^["']|["']$/g, '') || body.split('\n')[0];
  return { name, source, body, description: description.slice(0, commandLimits.description) };
}

/** Workspace commands win over personal ones with the same name, and neither can replace a built-in. */
export function mergeCommands(personal: readonly SlashCommand[], workspace: readonly SlashCommand[]) {
  const builtIn = new Set(builtInCommands.map(command => command.name));
  const merged = new Map<string, SlashCommand>();
  for (const command of [...personal, ...workspace]) if (!builtIn.has(command.name)) merged.set(command.name, command);
  return [...merged.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Orders file paths for the @ picker: name starts with the query, then path contains it, then letters in order. */
export function rankPaths<T extends { path: string }>(query: string, items: readonly T[], max = 8) {
  const needle = query.toLowerCase().replace(/\\/g, '/');
  const scored: { item: T; score: number }[] = [];
  for (const item of items) {
    const local = item.path.replace(/\\/g, '/').toLowerCase();
    const name = local.split('/').pop() ?? local;
    let score = -1;
    if (!needle) score = 3 - Math.min(2, local.split('/').length - 1);
    else if (name.startsWith(needle)) score = 30 - Math.min(9, local.length / 20);
    else if (local.startsWith(needle)) score = 25;
    else if (local.includes(needle)) score = 20 - Math.min(9, local.indexOf(needle) / 10);
    else {
      let at = 0;
      for (const char of local) if (char === needle[at]) at++;
      if (at === needle.length) score = 5 - Math.min(4, local.length / 40);
    }
    if (score >= 0) scored.push({ item, score });
  }
  return scored.sort((a, b) => b.score - a.score || a.item.path.length - b.item.path.length).slice(0, max).map(entry => entry.item);
}

export const mentionLimit = 8;

/** Paths written as @path in a message, in order and without repeats. Email addresses are ignored. */
export function mentionedPaths(text: string) {
  const found: string[] = [];
  for (const match of text.matchAll(/(^|[\s(])@([\w./\\-]*[\w/\\-])/g)) {
    const value = match[2];
    if (!found.includes(value)) found.push(value);
    if (found.length === mentionLimit) break;
  }
  return found;
}
