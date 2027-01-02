import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { commandLimits } from '../src/composer';
import { discoverRules, noteLimit, personalCommands, projectNotes, ruleText, workspaceCommands } from '../src/main/commands';
import { Workspace } from '../src/main/workspace';

let root: string | undefined;
async function folder() {
  root = await mkdtemp(path.join(tmpdir(), 'orbit-commands-edge-'));
  return root;
}
afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }); root = undefined; });

it('reads inline, bracketed and listed path patterns from a rule header', () => {
  expect(ruleText('---\npaths: [src/**, "test/*.ts"]\n---\nBody')).toEqual({ paths: ['src/**', 'test/*.ts'], body: 'Body' });
  expect(ruleText('---\r\npaths:\r\n  - docs/**\r\n  - \'*.md\'\r\n---\r\nText\r\n')).toEqual({ paths: ['docs/**', '*.md'], body: 'Text' });
  expect(ruleText('No header at all')).toEqual({ paths: [], body: 'No header at all' });
  expect(ruleText('---\ntitle: x\n---\n')).toEqual({ paths: [], body: '' });
  expect(ruleText('---\npaths: a\nunterminated')).toEqual({ paths: [], body: '---\npaths: a\nunterminated' });
});

it('returns no personal commands when the folder is missing and skips bad files', async () => {
  const data = await folder();
  expect(await personalCommands(data)).toEqual([]);
  const commands = path.join(data, 'commands');
  await mkdir(commands);
  await writeFile(path.join(commands, 'ok.md'), 'description: Fine\nDo the thing');
  await writeFile(path.join(commands, 'notes.txt'), 'not markdown');
  await writeFile(path.join(commands, 'Bad Name.md'), 'spaces are not allowed');
  await writeFile(path.join(commands, 'huge.md'), 'x'.repeat(commandLimits.bytes + 1));
  await mkdir(path.join(commands, 'folder.md'));
  await writeFile(path.join(commands, 'binary.md'), Buffer.from([65, 0, 66]));
  const found = await personalCommands(data);
  expect(found.map(command => command.name)).toEqual(['ok']);
});

it('lists workspace commands only from markdown files in the command folder', async () => {
  const base = await folder();
  const directory = path.join(base, 'project');
  await mkdir(path.join(directory, '.orbit', 'commands'), { recursive: true });
  await writeFile(path.join(directory, '.git'), '');
  await writeFile(path.join(directory, '.orbit', 'commands', 'ship.md'), 'Ship it');
  await writeFile(path.join(directory, '.orbit', 'commands', 'skip.json'), '{}');
  const scope = await Workspace.open(directory);
  expect((await workspaceCommands(scope)).map(command => command.name)).toEqual(['ship']);
  const empty = path.join(base, 'empty');
  await mkdir(empty);
  expect(await workspaceCommands(await Workspace.open(empty))).toEqual([]);
});

it('ignores blank personal notes, shortens long ones and stops at the repository root', async () => {
  const base = await folder();
  const data = path.join(base, 'data');
  const repo = path.join(base, 'repo');
  const inner = path.join(repo, 'pkg');
  await mkdir(data); await mkdir(inner, { recursive: true });
  await mkdir(path.join(repo, '.git'));
  await writeFile(path.join(data, 'ORBIT.md'), '   \n');
  await writeFile(path.join(base, 'AGENTS.md'), 'outside the repository');
  await writeFile(path.join(repo, 'AGENTS.md'), 'repository notes');
  await writeFile(path.join(inner, 'CLAUDE.md'), 'package notes');
  await writeFile(path.join(inner, 'ORBIT.md'), 'y'.repeat(noteLimit + 1));
  const rules = await discoverRules(data, await Workspace.open(inner));
  expect(rules.map(rule => [rule.name, rule.body])).toEqual([['../AGENTS.md', 'repository notes'],
    ['ORBIT.md', 'y'.repeat(noteLimit) + '\n[The rest is left out here because it is long. Read the file itself when you need it.]'], ['CLAUDE.md', 'package notes']]);
  expect(new Set(rules.map(rule => rule.id)).size).toBe(3);
  expect(await discoverRules(data)).toEqual([]);
});

it('applies path-scoped notes only to matching files and honours disabled ids', async () => {
  const base = await folder();
  const data = path.join(base, 'data');
  const directory = path.join(base, 'work');
  await mkdir(data); await mkdir(directory);
  await mkdir(path.join(directory, '.git'));
  await writeFile(path.join(data, 'ORBIT.md'), 'Personal rule');
  await writeFile(path.join(directory, 'AGENTS.md'), '---\npaths: [src/**]\n---\nSource rule');
  const scope = await Workspace.open(directory);
  const rules = await discoverRules(data, scope);
  expect(await projectNotes(data, scope, [], ['README.md'])).toBe('Personal notes for every project:\nPersonal rule');
  const scoped = await projectNotes(data, scope, [], [path.join('src', 'index.ts')]);
  expect(scoped).toContain('Project notes from AGENTS.md:\nSource rule');
  const personal = rules.find(rule => rule.name === 'Personal notes')!;
  expect(await projectNotes(data, scope, [personal.id], ['README.md'])).toBe('');
  expect(await projectNotes(data, undefined, [], [])).toBe('Personal notes for every project:\nPersonal rule');
});

it('does not inherit unrelated parent notes outside a repository', async () => {
  const base = await folder();
  const child = path.join(base, 'one');
  await mkdir(child);
  await writeFile(path.join(base, 'AGENTS.md'), 'Outside');
  await writeFile(path.join(child, 'ORBIT.md'), 'Inside');
  const scope = await Workspace.open(child);
  expect(await projectNotes(path.join(base, 'profile'), scope)).toBe('Project notes from ORBIT.md:\nInside');
});

it('loads only the mentioned subtree, matches paths from its own folder and rechecks disabled notes', async () => {
  const base = await folder();
  const data = path.join(base, 'data');
  const directory = path.join(base, 'project');
  const notes = path.join(directory, 'pkg', 'src', 'AGENTS.md');
  await mkdir(path.join(directory, 'pkg', 'src'), { recursive: true });
  await mkdir(path.join(directory, '.git'));
  await writeFile(path.join(directory, 'ORBIT.md'), 'Whole project');
  await writeFile(path.join(directory, 'pkg', 'ORBIT.md'), 'Package');
  await writeFile(notes, '---\npaths: [*.ts]\n---\nSource');
  const scope = await Workspace.open(directory);
  expect(await projectNotes(data, scope, [], ['README.md'])).not.toContain('Package');
  const files = ['pkg/src/a.ts', 'pkg/src/b.ts'];
  const rules = await discoverRules(data, scope, files);
  expect(rules.map(rule => rule.name)).toEqual(['ORBIT.md', 'pkg/ORBIT.md', 'pkg/src/AGENTS.md']);
  expect(await projectNotes(data, scope, [], files)).toContain('Source');
  expect(await projectNotes(data, scope, [], ['pkg/src/index.md', 'other.ts'])).not.toContain('Source');
  expect(await projectNotes(data, scope, [rules[1].id], files)).not.toContain('Package');
  await writeFile(notes, 'Updated');
  expect(await projectNotes(data, scope, [], files)).toContain('Updated');
  expect(await projectNotes(data, scope, [rules[2].id], files)).not.toContain('Updated');
});

it('skips overlong scoped rules and never activates a folder rule from an invalid mention', async () => {
  const base = await folder();
  const directory = path.join(base, 'repo');
  await mkdir(path.join(directory, 'pkg'), { recursive: true });
  await mkdir(path.join(directory, '.git'));
  await writeFile(path.join(directory, 'ORBIT.md'), '---\npaths: [' + 'z'.repeat(257) + ']\n---\nIgnored');
  await writeFile(path.join(directory, 'pkg', 'AGENTS.md'), 'Out of scope');
  const scope = await Workspace.open(directory);
  const files = ['pkg/../readme', path.join(base, 'pkg', 'code'), 'pkg/.env'];
  expect(await projectNotes(path.join(base, 'data'), scope, [], files)).toBe('');
});

it('keeps the start of a long file, up to a whole line, and counts characters rather than bytes', async () => {
  const base = await folder();
  const data = path.join(base, 'data');
  const repo = path.join(base, 'repo');
  await mkdir(data); await mkdir(repo);
  const line = '使用 pnpm，不要用 npm。\n';
  // Three bytes a character, so this is well over the old limit in bytes.
  await writeFile(path.join(repo, 'AGENTS.md'), line.repeat(1000));
  const whole = await projectNotes(data, await Workspace.open(repo));
  expect(whole).toBe('Project notes from AGENTS.md:\n' + line.repeat(1000).trim());
  await writeFile(path.join(repo, 'AGENTS.md'), line.repeat(4000));
  const cut = await projectNotes(data, await Workspace.open(repo));
  expect(cut.length).toBeLessThan(noteLimit + 200);
  expect(cut).toContain('npm。\n[The rest is left out here');
});
