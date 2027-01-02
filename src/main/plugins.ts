import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { commandNamePattern, parseSkillFile, skillLimits, type SlashCommand } from '../composer';
import { parseSubAgent, subAgentBytes, subAgentLimit, type SubAgent } from './subagents';
import { Workspace } from './workspace';
import type { PluginInfo, PluginReview } from '../shared';

export type { PluginInfo, PluginReview } from '../shared';

/**
 * A plugin is a folder with an orbit-plugin.json manifest that adds skills and sub-agents. Both are
 * Markdown instructions, so a plugin never runs code. Installing copies only those files into Pagoda's
 * data folder and pins a digest of them. A plugin whose files change afterwards is switched off until
 * the owner reviews it again, and its skills and sub-agents follow the same Task controls as the owner's own.
 */
export const pluginManifestFile = 'orbit-plugin.json';
export const pluginLimits = { plugins: 20, skills: 20, agents: subAgentLimit, manifestBytes: 16_000 } as const;
const pluginsFolder = 'plugins';
const indexFile = 'plugins.json';
const versionPattern = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,31}$/;

interface Bundle {
  review: PluginReview;
  skills: SlashCommand[];
  agents: SubAgent[];
  files: { path: string; data: Buffer }[];
}
interface IndexEntry { name: string; version: string; digest: string; enabled: boolean }

const plain = (value: unknown, limit: number) => typeof value === 'string' && value.trim() && value.length <= limit
  && !/[\u0000-\u001f\u007f​-‏‪-‮⁠-⁤﻿]/.test(value) ? value.trim() : undefined;

/** Reads a regular file that is not a link and not larger than the limit. */
async function realFolder(location: string) {
  try {
    const info = await lstat(location);
    return info.isDirectory() && !info.isSymbolicLink();
  } catch { return false; }
}

function parseManifest(text: string) {
  let raw: Record<string, unknown>;
  try { raw = JSON.parse(text.replace(/^﻿/, '')) as Record<string, unknown>; } catch { throw new Error('orbit-plugin.json is not valid JSON.'); }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('orbit-plugin.json must hold an object.');
  const name = typeof raw.name === 'string' ? raw.name.trim().toLowerCase() : '';
  if (!commandNamePattern.test(name)) throw new Error('A plugin name uses lowercase letters, digits and dashes, up to 40 characters.');
  const version = typeof raw.version === 'string' && versionPattern.test(raw.version.trim()) ? raw.version.trim() : undefined;
  if (!version) throw new Error('Give the plugin a version such as 1.0.0.');
  const description = plain(raw.description, 300);
  if (!description) throw new Error('Give the plugin a short description.');
  const publisher = raw.publisher === undefined ? undefined : plain(raw.publisher, 80);
  if (raw.publisher !== undefined && !publisher) throw new Error('The publisher must be a short name.');
  return { name, version, description, ...(publisher ? { publisher } : {}) };
}

/** A digest of every file a plugin installs, in a fixed order, so any change to any of them is noticed. */
export function pluginDigest(files: readonly { path: string; data: Buffer }[]) {
  const hash = createHash('sha256');
  for (const file of [...files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)) {
    hash.update(file.path).update('\0').update(String(file.data.length)).update('\0').update(file.data);
  }
  return hash.digest('hex');
}

/** Reads and checks a plugin folder. Anything that is not a valid manifest, skill or sub-agent is left behind. */
export async function readPlugin(folder: string): Promise<Bundle> {
  if (!await realFolder(folder)) throw new Error('Choose a plugin folder.');
  const scope = await Workspace.open(folder);
  let manifestData: Buffer;
  try { manifestData = await scope.bytes(pluginManifestFile, pluginLimits.manifestBytes); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('This folder has no orbit-plugin.json, so it is not a Pagoda plugin.');
    throw error;
  }
  const manifest = parseManifest(manifestData.toString('utf8'));
  const files = [{ path: pluginManifestFile, data: manifestData }];
  const skills: SlashCommand[] = [];
  const agents: SubAgent[] = [];
  let skipped = 0;
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (entry.name !== pluginManifestFile && entry.name !== 'skills' && entry.name !== 'agents') skipped++;
  }
  const skillRoot = path.join(folder, 'skills');
  if (await realFolder(skillRoot)) {
    for (const entry of await readdir(skillRoot, { withFileTypes: true })) {
      const name = entry.name.toLowerCase();
      if (!entry.isDirectory() || entry.isSymbolicLink() || !commandNamePattern.test(name) || name !== entry.name) { skipped++; continue; }
      if (skills.length >= pluginLimits.skills) throw new Error('A plugin can add up to ' + pluginLimits.skills + ' skills.');
      const relative = 'skills/' + name + '/SKILL.md';
      let data: Buffer;
      try { data = await scope.bytes(relative, skillLimits.bytes); }
      catch { throw new Error(relative + ' is missing, too large or not a regular file.'); }
      const skill = parseSkillFile(name, 'personal', data.toString('utf8'));
      if (!skill?.body) throw new Error(relative + ' is not a valid skill. It needs a description and instructions.');
      skills.push(skill);
      files.push({ path: relative, data });
      skipped += (await readdir(path.join(skillRoot, name))).length - 1;
    }
  } else if (await lstat(skillRoot).then(() => true, () => false)) skipped++;
  const agentRoot = path.join(folder, 'agents');
  if (await realFolder(agentRoot)) {
    for (const entry of await readdir(agentRoot, { withFileTypes: true })) {
      const fileName = entry.name;
      if (!entry.isFile() || !fileName.endsWith('.md') || !commandNamePattern.test(fileName.slice(0, -3))) { skipped++; continue; }
      if (agents.length >= pluginLimits.agents) throw new Error('A plugin can add up to ' + pluginLimits.agents + ' sub-agents.');
      const relative = 'agents/' + fileName;
      const data = await scope.bytes(relative, subAgentBytes);
      const agent = parseSubAgent(fileName, data.toString('utf8'), 'personal');
      if (!agent) throw new Error(relative + ' is not a valid sub-agent. It needs a name, a description and instructions.');
      agents.push(agent);
      files.push({ path: relative, data });
    }
  } else if (await lstat(agentRoot).then(() => true, () => false)) skipped++;
  if (!skills.length && !agents.length) throw new Error('This plugin adds no skills or sub-agents.');
  const item = (value: { name: string; description: string }) => ({ name: value.name, description: value.description });
  return {
    review: { ...manifest, skills: skills.map(item), agents: agents.map(item), skipped, digest: pluginDigest(files) },
    skills, agents, files,
  };
}

const root = (dataFolder: string) => path.join(dataFolder, pluginsFolder);

/** Reads the list for a change. An unreadable list must not look empty, or saving would drop every other plugin. */
async function readIndexToChange(dataFolder: string) {
  return readIndex(dataFolder, () => { throw new Error('Pagoda could not read the list of installed plugins, so nothing was changed. Try again.'); });
}

async function readIndex(dataFolder: string, unreadable = (): IndexEntry[] => []): Promise<IndexEntry[]> {
  let raw: unknown;
  try {
    if (!await realFolder(root(dataFolder))) return [];
    const scope = await Workspace.open(root(dataFolder));
    raw = JSON.parse((await scope.bytes(indexFile, 64_000)).toString('utf8'));
  } catch (error) {
    // A missing or damaged list starts again from empty. One that is only locked or blocked may still be good.
    if (error instanceof SyntaxError) return [];
    const missing = await lstat(path.join(root(dataFolder), indexFile)).then(() => false, (reason: NodeJS.ErrnoException) => reason.code === 'ENOENT');
    return missing ? [] : unreadable();
  }
  const list = (raw as { plugins?: unknown })?.plugins;
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  return list.filter((entry): entry is IndexEntry => !!entry && typeof entry === 'object'
    && typeof entry.name === 'string' && commandNamePattern.test(entry.name) && !seen.has(entry.name) && !!seen.add(entry.name)
    && typeof entry.version === 'string' && typeof entry.digest === 'string' && /^[a-f0-9]{64}$/.test(entry.digest)
    && typeof entry.enabled === 'boolean').slice(0, pluginLimits.plugins)
    .map(entry => ({ name: entry.name, version: entry.version, digest: entry.digest, enabled: entry.enabled }));
}

async function ensureStore(dataFolder: string) {
  await mkdir(root(dataFolder), { recursive: true });
  if (!await realFolder(root(dataFolder))) throw new Error('The installed plugin folder is unavailable.');
}

async function writeIndex(dataFolder: string, entries: readonly IndexEntry[]) {
  await ensureStore(dataFolder);
  const temporary = path.join(root(dataFolder), indexFile + '.' + randomUUID() + '.tmp');
  await writeFile(temporary, JSON.stringify({ plugins: entries }, null, 2), { encoding: 'utf8', flush: true });
  await rename(temporary, path.join(root(dataFolder), indexFile));
}

/** Checks a folder for the review dialog and says which installed version it would replace. */
export async function reviewPlugin(dataFolder: string, folder: string): Promise<PluginReview> {
  const { review } = await readPlugin(folder);
  const installed = (await readIndex(dataFolder)).find(entry => entry.name === review.name);
  if (!installed && (await readIndex(dataFolder)).length >= pluginLimits.plugins) throw new Error('Pagoda holds up to ' + pluginLimits.plugins + ' plugins. Remove one first.');
  return installed ? { ...review, replaces: installed.version } : review;
}

/** Installs exactly what the owner reviewed. If the folder changed since then, nothing is installed. */
export async function installPlugin(dataFolder: string, folder: string, digest: string): Promise<PluginReview> {
  const bundle = await readPlugin(folder);
  if (bundle.review.digest !== digest) throw new Error('The plugin changed after you reviewed it. Review it again before installing.');
  const entries = await readIndexToChange(dataFolder);
  const others = entries.filter(entry => entry.name !== bundle.review.name);
  if (others.length >= pluginLimits.plugins) throw new Error('Pagoda holds up to ' + pluginLimits.plugins + ' plugins. Remove one first.');
  await ensureStore(dataFolder);
  const target = path.join(root(dataFolder), bundle.review.name);
  const staging = path.join(root(dataFolder), '.staging-' + randomUUID());
  const previous = path.join(root(dataFolder), '.previous-' + randomUUID());
  try {
    for (const file of bundle.files) {
      await mkdir(path.dirname(path.join(staging, file.path)), { recursive: true });
      await writeFile(path.join(staging, file.path), file.data);
    }
    // Keep the working version until the new one is in place.
    const replaced = await rename(target, previous).then(() => true, (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return false;
      throw error;
    });
    try { await rename(staging, target); } catch (error) {
      if (replaced) await rename(previous, target);
      throw error;
    }
    await rm(previous, { recursive: true, force: true }).catch(() => undefined);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
  await writeIndex(dataFolder, [...others, { name: bundle.review.name, version: bundle.review.version, digest, enabled: true }]);
  return bundle.review;
}

/** Every installed plugin, checked against the digest pinned when it was installed. */
export async function listPlugins(dataFolder: string): Promise<PluginInfo[]> {
  const found: PluginInfo[] = [];
  for (const entry of await readIndex(dataFolder)) {
    try {
      const { review } = await readPlugin(path.join(root(dataFolder), entry.name));
      const status = review.digest === entry.digest && review.name === entry.name ? 'ready' : 'changed';
      found.push({ name: entry.name, version: entry.version, description: review.description, publisher: review.publisher,
        skills: review.skills, agents: review.agents, digest: entry.digest, enabled: entry.enabled, status });
    } catch {
      found.push({ name: entry.name, version: entry.version, description: '', skills: [], agents: [], digest: entry.digest, enabled: entry.enabled, status: 'missing' });
    }
  }
  return found;
}

/** Skills and sub-agents from plugins that are on and unchanged since they were installed. */
export async function pluginContent(dataFolder: string): Promise<{ skills: SlashCommand[]; agents: SubAgent[] }> {
  const skills: SlashCommand[] = [];
  const agents: SubAgent[] = [];
  for (const entry of await readIndex(dataFolder)) {
    if (!entry.enabled) continue;
    try {
      const bundle = await readPlugin(path.join(root(dataFolder), entry.name));
      if (bundle.review.digest !== entry.digest || bundle.review.name !== entry.name) continue;
      skills.push(...bundle.skills);
      agents.push(...bundle.agents);
    } catch { /* A missing or unreadable plugin adds nothing. */ }
  }
  return { skills, agents };
}

export async function setPluginEnabled(dataFolder: string, name: string, enabled: boolean) {
  const entries = await readIndexToChange(dataFolder);
  const entry = entries.find(item => item.name === name);
  if (!entry) throw new Error('That plugin is not installed.');
  if (enabled) {
    // A plugin that changed on disk stays off until it is installed again from a reviewed folder.
    const plugin = (await listPlugins(dataFolder)).find(item => item.name === name);
    if (plugin?.status !== 'ready') throw new Error('This plugin changed since you installed it. Install it again to review it.');
  }
  entry.enabled = enabled;
  await writeIndex(dataFolder, entries);
}

export async function removePlugin(dataFolder: string, name: string) {
  const entries = await readIndexToChange(dataFolder);
  if (!entries.some(entry => entry.name === name)) throw new Error('That plugin is not installed.');
  await writeIndex(dataFolder, entries.filter(entry => entry.name !== name));
  await rm(path.join(root(dataFolder), name), { recursive: true, force: true });
}
