import { createHash } from 'node:crypto';
import { matchesGlob } from 'node:path';
import { homedir } from 'node:os';
import { lstat } from 'node:fs/promises';
import path from 'node:path';
import { commandLimits, mergeCommands, mergeSkills, parseCommandFile, type SlashCommand } from '../composer';
import { personalSkills, workspaceSkills } from './skills';
import { relativeWorkspacePath, Workspace } from './workspace';

export const workspaceCommandFolder = '.orbit/commands';
export const noteLimit = 24_000;

async function commandsIn(scope: Workspace, folder: string, source: 'personal' | 'workspace'): Promise<SlashCommand[]> {
  let entries: { path: string; kind: string }[];
  try { entries = await scope.list(folder, commandLimits.files); }
  catch { return []; }
  const found: SlashCommand[] = [];
  for (const entry of entries) {
    if (entry.kind !== 'file' || !entry.path.toLowerCase().endsWith('.md')) continue;
    try {
      const command = parseCommandFile(path.basename(entry.path), source, await scope.text(entry.path, commandLimits.bytes));
      if (command) found.push(command);
    } catch { /* Oversized, binary or blocked files are left out. */ }
  }
  return found;
}

export async function personalCommands(dataFolder: string): Promise<SlashCommand[]> {
  try { return await commandsIn(await Workspace.open(dataFolder), 'commands', 'personal'); }
  catch { return []; }
}

export function workspaceCommands(scope: Workspace) {
  return commandsIn(scope, workspaceCommandFolder, 'workspace');
}

/** Custom commands and skills for the composer menu. Project files are only read for a task with a folder. */
export async function customCommands(dataFolder: string, scope?: Workspace, plugins: readonly SlashCommand[] = []) {
  const commands = mergeCommands(await personalCommands(dataFolder), scope ? await workspaceCommands(scope) : []);
  return mergeSkills(commands, [...plugins, ...await personalSkills(dataFolder)], scope ? await workspaceSkills(scope) : []);
}

export const projectNoteFiles = ['ORBIT.md', 'AGENTS.md', 'CLAUDE.md', '.clinerules'] as const;

export function ruleText(text: string) {
  const header = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  const raw = header?.[1].match(/^paths:\s*([^\r\n]*(?:\r?\n[ \t]*-[^\r\n]*)*)/m)?.[1];
  const paths = raw?.replace(/^\[|\]$/g, '').split(/,|\r?\n/).map(item =>
    item.trim().replace(/^-\s*/, '').replace(/^['"]|['"]$/g, '')).filter(Boolean) ?? [];
  return { paths, body: text.slice(header?.[0].length ?? 0).trim() };
}

function notePaths(scope: Workspace | undefined, files: string[]) {
  if (!scope) return [];
  const paths = new Set<string>();
  for (const file of files.slice(0, 14)) {
    try {
      const local = relativeWorkspacePath(scope.directory, file);
      if (local) paths.add(local);
    } catch { /* An unsupported path does not opt in to project notes. */ }
  }
  return [...paths];
}

/** Inherit ancestor notes only when the selected folder belongs to a known repository. */
async function repositoryFolders(scope: Workspace) {
  const parents: Workspace[] = [];
  let current = scope;
  for (let depth = 0; depth < 12; depth++) {
    const dir = current.directory;
    try {
      const marker = await lstat(path.join(dir, '.git'));
      if (!marker.isSymbolicLink() && (marker.isDirectory() || marker.isFile())) return parents;
      break;
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') break; }
    const parent = path.dirname(dir);
    if (dir === homedir() || parent === homedir() || parent === path.dirname(parent)) break;
    try { current = await Workspace.open(parent); }
    catch { break; }
    if (current.directory !== parent) break;
    parents.unshift(current);
  }
  return [];
}

/** The start of a long file, up to a whole line, and a note that there is more. */
export function cutNotes(text: string, limit: number) {
  if (text.length <= limit) return text;
  const start = text.slice(0, limit), line = start.lastIndexOf('\n');
  return start.slice(0, line > limit / 2 ? line : limit).trimEnd() + '\n[The rest is left out here because it is long. Read the file itself when you need it.]';
}

export async function discoverRules(dataFolder: string, scope?: Workspace, files: string[] = []) {
  const rules: { name: string; id: string; paths: string[]; body: string; base: string }[] = [];
  const add = (name: string, base: string, text?: string) => {
    if (!text?.trim()) return;
    const parsed = ruleText(text);
    if (!parsed.body || parsed.paths.length > 24 || parsed.paths.some(pattern => pattern.length > 256)) return;
    const id = createHash('sha256').update(JSON.stringify([base, name])).digest('hex');
    rules.push({ name, base, id, paths: parsed.paths, body: cutNotes(parsed.body, noteLimit) });
  };
  try { add('Personal notes', scope?.directory ?? dataFolder, await (await Workspace.open(dataFolder)).text('ORBIT.md')); }
  catch { /* Optional. */ }
  if (!scope) return rules;
  await scope.resolve('.');
  const load = async (reader: Workspace, folder = '') => {
    const base = path.join(reader.directory, folder);
    const entries = await Promise.all(projectNoteFiles.map(async name => {
      try { return await reader.text(path.join(folder, name)); }
      catch { return undefined; }
    }));
    entries.forEach((text, index) => add(path.relative(scope.directory, path.join(base, projectNoteFiles[index])).replace(/\\/g, '/'), base, text));
  };
  for (const reader of await repositoryFolders(scope)) await load(reader);
  await load(scope);
  // Only descend along a referenced path. Never scan the project tree for instructions.
  const visited = new Set<string>();
  for (const file of notePaths(scope, files)) {
    const folders = file.split(path.sep).slice(0, -1);
    let folder = '';
    for (const part of folders) {
      folder = path.join(folder, part);
      const key = process.platform === 'win32' ? folder.toLowerCase() : folder;
      if (visited.has(key)) continue;
      if (visited.size >= 12) break;
      visited.add(key);
      await load(scope, folder);
    }
  }
  await scope.resolve('.');
  return rules;
}

export async function projectNotes(dataFolder: string, scope?: Workspace, disabled: string[] = [], files: string[] = []) {
  const rules = await discoverRules(dataFolder, scope, files);
  const paths = notePaths(scope, files);
  return rules.filter(rule => !disabled.includes(rule.id) && (!rule.paths.length || scope && paths.some(file => {
    const relative = path.relative(rule.base, path.join(scope.directory, file));
    if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) return false;
    return rule.paths.some(pattern => {
      try { return matchesGlob(relative, pattern); } catch { return false; }
    });
  }))).map(rule => (rule.name === 'Personal notes' ? 'Personal notes for every project' : 'Project notes from ' + rule.name) + ':\n' + rule.body)
    .join('\n\n').slice(0, noteLimit * 5);
}
