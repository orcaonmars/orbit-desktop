import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { expandCommand, frontMatter, matchCommands, mergeSkills, parseSkillFile, skillLimits, type SlashCommand } from '../src/composer';
import { customCommands } from '../src/main/commands';
import { personalSkills, workspaceSkills } from '../src/main/skills';
import { Workspace } from '../src/main/workspace';
import { commandOptions, helpText } from '../src/ui/composer-menu';

const folders: string[] = [];
afterEach(async () => { await Promise.all(folders.splice(0).map(folder => rm(folder, { recursive: true, force: true }))); });
async function folder() {
  const made = await mkdtemp(path.join(tmpdir(), 'orbit-skills-'));
  folders.push(made);
  return made;
}
async function skill(root: string, name: string, text: string) {
  await mkdir(path.join(root, name), { recursive: true });
  await writeFile(path.join(root, name, 'SKILL.md'), text);
}

it('reads simple front matter with quotes and folded blocks', () => {
  expect(frontMatter('name: "pdf-tools"\ndescription: >\n  Fill in forms\n  and merge files\nlicense: MIT')).toEqual({
    name: 'pdf-tools', description: 'Fill in forms and merge files', license: 'MIT' });
});

it('parses a SKILL.md into an explicit command for one turn', () => {
  const parsed = parseSkillFile('Release-Notes', 'workspace', '﻿---\r\nname: release-notes\r\ndescription: Draft release notes\r\n---\r\n# Steps\r\nRead the changelog.\r\n');
  expect(parsed).toMatchObject({ name: 'release-notes', source: 'workspace', skill: true, description: 'Draft release notes' });
  expect(parsed?.body).toBe('Use the "release-notes" skill for this request. Follow its instructions:\n\n# Steps\nRead the changelog.');
  expect(expandCommand(parsed!.body!, 'for 1.2')).toMatch(/Read the changelog\.\n\nfor 1\.2$/);
  // An invalid declared name falls back to the folder name; the first line is the fallback description.
  expect(parseSkillFile('lint', 'personal', '---\nname: ../escape\n---\nRun the linter.')).toMatchObject({ name: 'lint', description: 'Run the linter.' });
  expect(parseSkillFile('..', 'personal', 'Body')).toBeUndefined();
  expect(parseSkillFile('empty', 'personal', '---\nname: empty\n---\n')).toBeUndefined();
  expect(parseSkillFile('big', 'personal', 'x'.repeat(skillLimits.bytes + 1))).toBeUndefined();
});

it('lets commands and built-ins keep their names and project skills replace personal ones', () => {
  const make = (name: string, source: SlashCommand['source'], skill = true): SlashCommand => ({ name, source, skill: skill || undefined, description: source, body: name });
  const merged = mergeSkills([make('review', 'workspace', false)], [make('review', 'personal'), make('compact', 'personal'), make('deploy', 'personal')], [make('deploy', 'workspace')]);
  expect(merged.map(item => item.name + ':' + item.source + (item.skill ? ':skill' : ''))).toEqual(['deploy:workspace:skill', 'review:workspace']);
  expect(matchCommands('dep', merged, false).map(item => item.name)).toEqual(['deploy']);
});

it('loads personal and project skills and skips other files, oversized files and bad names', async () => {
  const data = await folder();
  const project = await folder();
  await skill(path.join(data, 'skills'), 'standup', '---\nname: standup\ndescription: Daily notes\n---\nSummarize today.');
  await skill(path.join(data, 'skills'), 'huge', 'x'.repeat(skillLimits.bytes + 10));
  await mkdir(path.join(data, 'skills', 'no-file'));
  await writeFile(path.join(data, 'skills', 'loose.md'), 'Not a folder.');
  const projectSkills = path.join(project, '.orbit', 'skills');
  await skill(projectSkills, 'review', '---\ndescription: Review carefully\n---\nCheck $ARGUMENTS for bugs.');
  await skill(projectSkills, 'Bad Name', 'Ignored.');
  await writeFile(path.join(projectSkills, 'review', 'run.ps1'), 'Write-Output never');
  await mkdir(path.join(project, '.orbit', 'commands'), { recursive: true });
  await writeFile(path.join(project, '.orbit', 'commands', 'fix.md'), 'Fix it.');
  const scope = await Workspace.open(project);
  expect((await personalSkills(data)).map(item => item.name)).toEqual(['standup']);
  expect((await workspaceSkills(scope)).map(item => item.name)).toEqual(['review']);
  const all = await customCommands(data, scope);
  expect(all.map(item => item.name + ':' + item.source + (item.skill ? ':skill' : ''))).toEqual(['fix:workspace', 'review:workspace:skill', 'standup:personal:skill']);
  // Without a task folder only personal entries are listed.
  expect((await customCommands(data)).map(item => item.name)).toEqual(['standup']);
  expect(await personalSkills(path.join(data, 'missing'))).toEqual([]);
});

it('reads project skills that other tools use, and prefers the ones in .orbit', async () => {
  const project = await folder();
  for (const [place, name, words] of [['.claude', 'review', 'From claude.'], ['.agents', 'review', 'From agents.'], ['.claude', 'notes', 'Notes.'],
    ['.agents', 'deploy', 'Deploy from agents.'], ['.claude', 'deploy', 'Deploy from claude.'], ['.orbit', 'review', 'From orbit.']]) await skill(path.join(project, place, 'skills'), name, words);
  const found = await workspaceSkills(await Workspace.open(project));
  expect(Object.fromEntries(found.map(item => [item.name, item.body?.split('\n').at(-1)]))).toEqual({ review: 'From orbit.', notes: 'Notes.', deploy: 'Deploy from agents.' });
  expect(found.every(item => item.source === 'workspace')).toBe(true);
});

it('skips skill folders that are links or junctions out of the skills folder', async () => {
  const data = await folder();
  const project = await folder();
  const outside = await folder();
  await skill(outside, 'secret', 'Outside the skills folder.');
  await mkdir(path.join(data, 'skills'), { recursive: true });
  await mkdir(path.join(project, '.orbit', 'skills'), { recursive: true });
  try {
    await symlink(path.join(outside, 'secret'), path.join(data, 'skills', 'secret'), 'junction');
    await symlink(path.join(outside, 'secret'), path.join(project, '.orbit', 'skills', 'secret'), 'junction');
  } catch { return; /* Links are unavailable on this system. */ }
  expect(await personalSkills(data)).toEqual([]);
  expect(await workspaceSkills(await Workspace.open(project))).toEqual([]);
});

it('labels skills in the menu and help text', () => {
  const items: SlashCommand[] = [
    { name: 'deploy', description: 'Ship it', source: 'workspace', skill: true, body: 'x' },
    { name: 'notes', description: 'Take notes', source: 'personal', body: 'y' },
  ];
  expect(commandOptions(items).map(option => option.note)).toEqual(['Project skill', 'Personal']);
  const text = helpText(items, true);
  expect(text).toContain('## Your skills\n\n/deploy  Ship it (project)');
  expect(text).toContain('## Your commands\n\n/notes  Take notes (personal)');
  expect(text).toContain('.orbit/skills');
});
