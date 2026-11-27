import { lstat, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { commandLimits, mergeCommands, parseCommandFile, type SlashCommand } from '../composer';
import type { Workspace } from './workspace';

export const workspaceCommandFolder = '.orbit/commands';
export const noteLimit = 24_000;

/** Reads a small regular file from Orbit's own data folder. Links and large files are skipped. */
async function personalFile(location: string, limit: number) {
  const stat = await lstat(location);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > limit) return undefined;
  return readFile(location, 'utf8');
}

export async function personalCommands(dataFolder: string): Promise<SlashCommand[]> {
  const folder = path.join(dataFolder, 'commands');
  let names: string[];
  try { names = (await readdir(folder)).filter(name => name.toLowerCase().endsWith('.md')).slice(0, commandLimits.files); }
  catch { return []; }
  const found: SlashCommand[] = [];
  for (const name of names) {
    try {
      const text = await personalFile(path.join(folder, name), commandLimits.bytes);
      const command = text === undefined ? undefined : parseCommandFile(name, 'personal', text);
      if (command) found.push(command);
    } catch { /* An unreadable command file is left out of the menu. */ }
  }
  return found;
}

export async function workspaceCommands(scope: Workspace): Promise<SlashCommand[]> {
  let entries: { path: string; kind: string }[];
  try { entries = await scope.list(workspaceCommandFolder, commandLimits.files); }
  catch { return []; }
  const found: SlashCommand[] = [];
  for (const entry of entries) {
    if (entry.kind !== 'file' || !entry.path.toLowerCase().endsWith('.md')) continue;
    try {
      const command = parseCommandFile(path.basename(entry.path), 'workspace', await scope.text(entry.path, commandLimits.bytes));
      if (command) found.push(command);
    } catch { /* Oversized, binary or blocked files are left out. */ }
  }
  return found;
}

export async function customCommands(dataFolder: string, scope?: Workspace) {
  return mergeCommands(await personalCommands(dataFolder), scope ? await workspaceCommands(scope) : []);
}

export const projectNoteFiles = ['ORBIT.md', 'AGENTS.md'] as const;

/**
 * Notes the owner keeps for the agent: personal notes for every project, then the project's own file.
 * Read fresh for each reply so edits made during a task apply right away.
 */
export async function projectNotes(dataFolder: string, scope?: Workspace) {
  const parts: string[] = [];
  try {
    const personal = (await personalFile(path.join(dataFolder, 'ORBIT.md'), noteLimit))?.trim();
    if (personal) parts.push('Personal notes for every project:\n' + personal);
  } catch { /* No personal notes. */ }
  if (scope) {
    for (const name of projectNoteFiles) {
      try {
        const text = (await scope.text(name, noteLimit)).trim();
        if (text) { parts.push('Project notes from ' + name + ':\n' + text); break; }
      } catch { /* Try the next file name. */ }
    }
  }
  return parts.join('\n\n');
}
