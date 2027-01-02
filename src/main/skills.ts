import { lstat, readFile, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { commandNamePattern, mergeSkills, parseSkillFile, skillLimits, type SlashCommand } from '../composer';
import type { ExtraTool } from './tools';
import type { Workspace } from './workspace';

/**
 * Skills are folders that hold a SKILL.md file. Pagoda only reads the Markdown. The owner can choose a
 * skill in the composer, and in a task the model can read one with the use_skill tool when its
 * description fits. Other files in the folder are never read or run.
 */
/** Where a project keeps skills. The last one wins when two hold the same name, so Pagoda's own folder comes last. */
export const workspaceSkillFolders = ['.claude/skills', '.agents/skills', '.orbit/skills'] as const;
export const skillFile = 'SKILL.md';

const inside = (root: string, location: string) => {
  const relative = path.relative(root, location);
  return Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative);
};

/** Personal skills live in the `skills` folder inside Pagoda's data folder. Links, junctions and large files are skipped. */
export async function personalSkills(dataFolder: string): Promise<SlashCommand[]> {
  const folder = path.join(dataFolder, 'skills');
  let root: string;
  let names: string[];
  try {
    const stat = await lstat(folder);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return [];
    root = await realpath(folder);
    names = (await readdir(folder, { withFileTypes: true }))
      .filter(entry => entry.isDirectory() && commandNamePattern.test(entry.name.toLowerCase()))
      .map(entry => entry.name).slice(0, skillLimits.folders);
  } catch { return []; }
  const found: SlashCommand[] = [];
  for (const name of names) {
    try {
      const directory = path.join(folder, name);
      const stat = await lstat(directory);
      if (!stat.isDirectory() || stat.isSymbolicLink() || !inside(root, await realpath(directory))) continue;
      const location = path.join(directory, skillFile);
      const file = await lstat(location);
      if (!file.isFile() || file.isSymbolicLink() || file.size > skillLimits.bytes || !inside(root, await realpath(location))) continue;
      const skill = parseSkillFile(name, 'personal', await readFile(location, 'utf8'));
      if (skill) found.push(skill);
    } catch { /* A missing or unreadable SKILL.md leaves the skill out. */ }
  }
  return found;
}

/**
 * A calm message when the personal skills folder exists but Pagoda cannot read it, so the owner
 * knows why their skills are missing from the slash menu. The raw error is kept for a tooltip.
 * A folder that does not exist is not a problem: it only means there are no personal skills yet.
 */
export async function personalSkillProblem(dataFolder: string): Promise<{ message: string; detail?: string } | undefined> {
  const folder = path.join(dataFolder, 'skills');
  try {
    const stat = await lstat(folder);
    if (!stat.isDirectory()) return { message: "Pagoda can’t use your skills folder because it isn’t a folder. Rename it, then make a folder called skills in Pagoda’s data folder." };
    if (stat.isSymbolicLink()) return { message: "Pagoda doesn’t follow links for the skills folder. Put your skill folders in a real skills folder in Pagoda’s data folder." };
    await readdir(folder);
    return undefined;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return undefined;
    const detail = error instanceof Error ? error.message.slice(0, 300) : undefined;
    return { message: "Pagoda can’t read your skills folder, so your personal skills are missing from the menu. Check the folder’s permissions in Pagoda’s data folder, then type / again.", detail };
  }
}

/** Project skills are read through the workspace, which blocks links, parent traversal and secret files. */
export async function workspaceSkills(scope: Workspace): Promise<SlashCommand[]> {
  const found = new Map<string, SlashCommand>();
  for (const folder of workspaceSkillFolders) {
    let entries: { path: string; kind: string }[];
    try { entries = await scope.list(folder, skillLimits.folders); }
    catch { continue; }
    for (const entry of entries) {
      const name = path.posix.basename(entry.path);
      if (entry.kind !== 'folder' || !commandNamePattern.test(name.toLowerCase())) continue;
      try {
        const skill = parseSkillFile(name, 'workspace', await scope.text(folder + '/' + name + '/' + skillFile, skillLimits.bytes));
        if (skill) found.set(skill.name, skill);
      } catch { /* Missing, oversized, binary or blocked files are left out. */ }
    }
  }
  return [...found.values()];
}

/**
 * Skills the model may read in a task. A personal skill replaces a plugin's skill with the same name,
 * and a project skill replaces both.
 */
export async function taskSkills(dataFolder: string, scope?: Workspace, plugins: readonly SlashCommand[] = []): Promise<SlashCommand[]> {
  return mergeSkills([], [...plugins, ...await personalSkills(dataFolder)], scope ? await workspaceSkills(scope) : [])
    .filter(skill => skill.skill && skill.body).slice(0, skillLimits.folders);
}

/** The read-only tool that returns one skill's instructions. Only offered when skills exist. */
export function skillTool(skills: readonly SlashCommand[]): ExtraTool {
  return {
    name: 'use_skill',
    description: 'Read the instructions of one skill before you start work that its description fits. It changes nothing.',
    parameters: {
      type: 'object', additionalProperties: false, required: ['name'],
      properties: { name: { type: 'string', enum: skills.map(skill => skill.name) } },
    },
  };
}

export function skillNote(skills: readonly SlashCommand[]) {
  if (!skills.length) return undefined;
  const list = skills.map(skill => `- ${skill.name}: ${skill.description}`).join('\n');
  return `Skills the owner or this project set up. When a request fits one, read it with the use_skill tool first and follow it. Skip the ones that don't fit:\n${list}`;
}

/** The text use_skill returns, or why it can't. */
export function skillText(skills: readonly SlashCommand[], name: string) {
  const skill = skills.find(item => item.name === name);
  if (!skill?.body) throw new Error('That skill is not set up.');
  return skill.body;
}
