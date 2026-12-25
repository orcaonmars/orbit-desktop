import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { builtInCommands, composerToken, expandCommand, matchCommands, mentionedPaths, mergeCommands, parseCommandFile,
  parseSlash, rankPaths, activeBuiltIns, longPaste } from '../src/composer';
import { customCommands, projectNotes } from '../src/main/commands';
import { Workspace } from '../src/main/workspace';
import { helpText } from '../src/ui/composer-menu';

const folders: string[] = [];
afterEach(async () => { await Promise.all(folders.splice(0).map(folder => rm(folder, { recursive: true, force: true }))); });
async function folder() {
  const made = await mkdtemp(path.join(tmpdir(), 'orbit-composer-'));
  folders.push(made);
  return made;
}

it('finds a command only at the start and a mention after a space', () => {
  expect(composerToken('/com')).toEqual({ kind: 'command', query: 'com', start: 0, end: 4 });
  expect(composerToken('/compact now')).toBeUndefined();
  expect(composerToken('say /com')).toBeUndefined();
  expect(composerToken('look at @src/ma')).toEqual({ kind: 'mention', query: 'src/ma', start: 8, end: 15 });
  expect(composerToken('mail me at a@b.c')).toBeUndefined();
  expect(composerToken('@read and more', 5)).toEqual({ kind: 'mention', query: 'read', start: 0, end: 5 });
});

it('parses slash commands and fills in arguments', () => {
  expect(parseSlash('/review src/app.ts please')).toEqual({ name: 'review', args: 'src/app.ts please' });
  expect(parseSlash('/compact')).toEqual({ name: 'compact', args: '' });
  expect(parseSlash('/usr/bin/env')).toBeUndefined();
  expect(parseSlash('hello /there')).toBeUndefined();
  expect(expandCommand('Review $ARGUMENTS and then $ARGUMENTS again', 'a.ts')).toBe('Review a.ts and then a.ts again');
  expect(expandCommand('Write tests.', 'for the parser')).toBe('Write tests.\n\nfor the parser');
  expect(expandCommand('Write tests.', '')).toBe('Write tests.');
});

it('hides task-only commands outside a task and orders prefix matches first', () => {
  expect(matchCommands('', builtInCommands, false).some(command => command.name === 'init')).toBe(false);
  expect(matchCommands('', builtInCommands, true).some(command => command.name === 'init')).toBe(true);
  const names = matchCommands('m', builtInCommands, true).map(command => command.name);
  expect(names[0]).toBe('model');
  expect(names).toContain('compact');
});

it('reads command files with front matter, a description line or neither', () => {
  expect(parseCommandFile('review.md', 'workspace', '---\ndescription: "Review a file"\n---\nReview $ARGUMENTS.')).toEqual(
    { name: 'review', source: 'workspace', body: 'Review $ARGUMENTS.', description: 'Review a file' });
  expect(parseCommandFile('Fix-Tests.md', 'personal', 'description: Fix failing tests\nRun the tests and fix them.')?.description).toBe('Fix failing tests');
  expect(parseCommandFile('plain.md', 'personal', '﻿First line is the summary\nMore')?.description).toBe('First line is the summary');
  expect(parseCommandFile('bad name.md', 'personal', 'x')).toBeUndefined();
  expect(parseCommandFile('notes.txt', 'personal', 'x')).toBeUndefined();
  expect(parseCommandFile('empty.md', 'personal', '---\ndescription: x\n---\n')).toBeUndefined();
});

it('lets project commands replace personal ones but never a built-in', () => {
  const merged = mergeCommands(
    [{ name: 'audit', description: 'personal', source: 'personal', body: 'a' }, { name: 'compact', description: 'x', source: 'personal', body: 'b' }],
    [{ name: 'audit', description: 'project', source: 'workspace', body: 'c' }, { name: 'review', description: 'mine', source: 'workspace', body: 'd' }]);
  expect(merged).toEqual([{ name: 'audit', description: 'project', source: 'workspace', body: 'c' }, { name: 'review', description: 'mine', source: 'workspace', body: 'd' }]);
  // A built-in added later steps aside for the owner's command with the same name; older built-ins never do.
  expect(activeBuiltIns(merged).some(command => command.name === 'review')).toBe(false);
  expect(activeBuiltIns([]).find(command => command.name === 'review')).toMatchObject({ source: 'built-in', task: true });
  expect(activeBuiltIns([{ name: 'compact', description: 'x', source: 'personal', body: 'b' }]).some(command => command.name === 'compact')).toBe(true);
});

it('ranks paths by file name, then path, then letters in order', () => {
  const items = [{ path: 'docs/readme.md' }, { path: 'src/main/index.ts' }, { path: 'src/ui/index.tsx' }, { path: 'src/main/indexer.ts' }, { path: 'test/main.test.ts' }];
  expect(rankPaths('index', items).map(item => item.path)).toEqual(['src/ui/index.tsx', 'src/main/index.ts', 'src/main/indexer.ts']);
  expect(rankPaths('main/', items)[0].path).toBe('src/main/index.ts');
  expect(rankPaths('smi', items).map(item => item.path)).toContain('src/main/index.ts');
  expect(rankPaths('', items, 2)).toHaveLength(2);
});

it('collects @paths from a message without email addresses or repeats', () => {
  expect(mentionedPaths('Fix @src/app.ts and @src/app.ts, see @docs/ and mail orcaonmars@users.noreply.github.com (@test/x.ts)')).toEqual(['src/app.ts', 'docs/', 'test/x.ts']);
  expect(mentionedPaths('Ends with a dot @README.md.')).toEqual(['README.md']);
  expect(mentionedPaths(Array.from({ length: 12 }, (_, index) => '@f' + index).join(' '))).toHaveLength(8);
});

it('loads personal and project commands from disk and skips oversized files', async () => {
  const data = await folder();
  const project = await folder();
  await mkdir(path.join(data, 'commands'));
  await writeFile(path.join(data, 'commands', 'standup.md'), 'description: Daily notes\nSummarize what changed today.');
  await writeFile(path.join(data, 'commands', 'huge.md'), 'x'.repeat(20_000));
  await mkdir(path.join(project, '.orbit', 'commands'), { recursive: true });
  await writeFile(path.join(project, '.orbit', 'commands', 'audit.md'), 'Review $ARGUMENTS for bugs.');
  const commands = await customCommands(data, await Workspace.open(project));
  expect(commands.map(command => command.name + ':' + command.source)).toEqual(['audit:workspace', 'standup:personal']);
  expect(await customCommands(path.join(data, 'missing'))).toEqual([]);
});

it('reads personal notes and every project instruction file', async () => {
  const data = await folder();
  const project = await folder();
  const scope = await Workspace.open(project);
  expect(await projectNotes(data, scope)).toBe('');
  await writeFile(path.join(project, 'AGENTS.md'), 'Use pnpm.');
  expect(await projectNotes(data, scope)).toBe('Project notes from AGENTS.md:\nUse pnpm.');
  await writeFile(path.join(project, 'ORBIT.md'), 'Run npm test before finishing.');
  await writeFile(path.join(data, 'ORBIT.md'), 'Write short commit messages.');
  const notes = await projectNotes(data, scope);
  expect(notes).toBe('Personal notes for every project:\nWrite short commit messages.\n\nProject notes from ORBIT.md:\nRun npm test before finishing.\n\nProject notes from AGENTS.md:\nUse pnpm.');
  await writeFile(path.join(project, 'CLAUDE.md'), 'Keep diffs small.');
  await writeFile(path.join(project, '.clinerules'), 'Ask before deleting files.');
  expect(await projectNotes(data, scope)).toContain('Project notes from CLAUDE.md:\nKeep diffs small.');
  expect(await projectNotes(data, scope)).toContain('Project notes from .clinerules:\nAsk before deleting files.');
});

it('explains commands and mentions in the help text', () => {
  const text = helpText([{ name: 'review', description: 'Review a file', source: 'workspace', body: 'x' }], true);
  expect(text).toContain('/init');
  expect(text).toContain('/review  Review a file (project)');
  expect(text).toContain('.orbit/commands');
  expect(helpText([], false)).not.toContain('/init  ');
});

it('makes a chip of text over 1,000 characters or 20 lines', () => {
  expect(longPaste('x'.repeat(1000))).toBe(false);
  expect(longPaste('x'.repeat(1001))).toBe(true);
  expect(longPaste('line\n'.repeat(20))).toBe(false);
  expect(longPaste('line\n'.repeat(21))).toBe(true);
});
