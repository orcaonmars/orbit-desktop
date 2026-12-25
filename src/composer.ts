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
  /** Set for a skill folder. The owner can choose one, and in a task the model can read one with use_skill. */
  skill?: boolean;
  /** A built-in added after people could name their own commands: a custom command or skill with its name wins. */
  yields?: boolean;
}

export const commandLimits = { files: 60, bytes: 16_000, description: 120 } as const;
export const commandNamePattern = /^[a-z0-9][a-z0-9-]{0,39}$/;

export const builtInCommands: readonly SlashCommand[] = [
  { name: 'act', description: 'Accept a numbered plan and start working', source: 'built-in', task: true },
  { name: 'clear', description: 'Open a fresh conversation and keep this one', source: 'built-in' },
  { name: 'status', description: 'Show model and context usage', source: 'built-in' },
  { name: 'recap', description: 'Summarize this conversation in a side panel', source: 'built-in' },
  { name: 'side', description: 'Ask a question without adding it to this chat', source: 'built-in' },
  { name: 'resume', description: 'Find a saved chat or task. Add words to search', source: 'built-in', yields: true },
  { name: 'picture', description: 'Make a picture, with the price first', source: 'built-in', yields: true },
  { name: 'branch', description: 'Continue this path separately. Add a title if you like', source: 'built-in', yields: true },
  { name: 'undo', description: 'Review undoing the latest file change', source: 'built-in', task: true, yields: true },
  { name: 'instructions', description: 'Choose which project notes to use', source: 'built-in', task: true, yields: true },
  { name: 'fork', description: 'Make an independent copy of this chat', source: 'built-in' },
  { name: 'export', description: 'Save this conversation as Markdown', source: 'built-in' },
  { name: 'controls', description: 'Change reasoning, models and permissions', source: 'built-in' },
  { name: 'compact', description: 'Summarize older messages to free up context', source: 'built-in' },
  { name: 'init', description: 'Draft an ORBIT.md with notes about this project', source: 'built-in', task: true },
  { name: 'new', description: 'Start a new chat or task of the same kind', source: 'built-in' },
  { name: 'plan', description: 'Start a new Plan task in a folder', source: 'built-in' },
  { name: 'model', description: 'Choose the model for this chat. Add part of a name to search', source: 'built-in' },
  { name: 'files', description: 'Browse the files in this task’s folder', source: 'built-in', task: true },
  { name: 'review', description: 'Review uncommitted changes, or this branch’s commits', source: 'built-in', task: true, yields: true },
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
  const builtIn = new Set(builtInCommands.filter(command => !command.yields).map(command => command.name));
  const merged = new Map<string, SlashCommand>();
  for (const command of [...personal, ...workspace]) if (!builtIn.has(command.name)) merged.set(command.name, command);
  return [...merged.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export const skillLimits = { folders: 40, bytes: 32_000, description: 200 } as const;

/** Reads `key: value` pairs from simple YAML front matter, including quoted values and `>` or `|` blocks. */
export function frontMatter(header: string) {
  const values: Record<string, string> = {};
  const lines = header.split('\n');
  for (let index = 0; index < lines.length; index++) {
    const match = /^([A-Za-z][\w-]*):[ \t]*(.*)$/.exec(lines[index]);
    if (!match) continue;
    let value = match[2].trim();
    if (/^[>|][+-]?$/.test(value)) {
      const block: string[] = [];
      while (index + 1 < lines.length && (/^[ \t]/.test(lines[index + 1]) || !lines[index + 1].trim())) block.push(lines[++index].trim());
      value = block.filter(Boolean).join(value.startsWith('>') ? ' ' : '\n');
    } else value = value.replace(/^(["'])(.*)\1$/, '$2');
    values[match[1].toLowerCase()] = value;
  }
  return values;
}

/**
 * Reads a SKILL.md file. The folder name is the command name unless the front matter gives a valid `name`.
 * The body becomes instructions for the one turn where the skill is chosen.
 */
export function parseSkillFile(folderName: string, source: Exclude<CommandSource, 'built-in'>, text: string): SlashCommand | undefined {
  if (text.length > skillLimits.bytes) return undefined;
  let body = text.replace(/\r\n/g, '\n').trimStart();
  const front = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(body);
  const fields = front ? frontMatter(front[1]) : {};
  if (front) body = body.slice(front[0].length);
  body = body.trim();
  const declared = fields.name?.trim().toLowerCase();
  const name = declared && commandNamePattern.test(declared) ? declared : folderName.toLowerCase();
  if (!body || !commandNamePattern.test(name)) return undefined;
  const description = (fields.description?.trim() || body.split('\n')[0]).replace(/\s+/g, ' ').slice(0, skillLimits.description);
  return { name, source, skill: true, description,
    body: 'Use the "' + name + '" skill for this request. Follow its instructions:\n\n' + body };
}

/** Adds skills to the custom commands. A command or built-in with the same name keeps it; project skills win over personal ones. */
export function mergeSkills(commands: readonly SlashCommand[], personal: readonly SlashCommand[], workspace: readonly SlashCommand[]) {
  const taken = new Set([...builtInCommands.filter(command => !command.yields), ...commands].map(command => command.name));
  const skills = new Map<string, SlashCommand>();
  for (const skill of [...personal, ...workspace]) if (!taken.has(skill.name)) skills.set(skill.name, skill);
  return [...commands, ...skills.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** The built-ins in effect: one that yields steps aside for a custom command or skill with its name. */
export function activeBuiltIns(custom: readonly SlashCommand[]) {
  return builtInCommands.filter(command => !command.yields || !custom.some(item => item.name === command.name));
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

export const pastedName = 'Pasted text';
/** Text this long becomes a chip that opens, so the message box stays readable. */
export const longPaste = (text: string) => text.length > 1000 || text.trimEnd().split('\n').length > 20;
