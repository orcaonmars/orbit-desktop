import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { agentChanges } from '../src/main/fleet/agent-run';
import { projectGit } from '../src/main/fleet/goal-review';
import { projectProblem } from '../src/main/fleet/lead-ready';
import { createWorktree, finishWorktree, putAwayWorktree } from '../src/main/fleet/worktree';
import { gitChanges, gitCommit, gitIn } from '../src/main/git';

vi.mock('electron', () => ({ safeStorage: {} }));

let parent: string, root: string, data: string;
const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true }).trim();
const ran = (name: string, cwd = root) => existsSync(join(cwd, name + '.ran'));

beforeEach(async () => {
  parent = await realpath(await mkdtemp(join(tmpdir(), 'orbit-local-git-')));
  root = join(parent, 'project');
  data = join(parent, 'copies');
  await mkdir(root);
  await mkdir(data);
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Orbit Fixture');
  git('config', 'user.email', 'fixture@orbit.invalid');
  git('config', 'core.autocrlf', 'false');
  await writeFile(join(root, 'notes.md'), 'first\n');
  await writeFile(join(root, '.gitignore'), 'ignored/\n*.ran\n');
  await writeFile(join(root, '.gitattributes'), '*.md filter=example.file diff=example.file\n');
  git('add', '.');
  git('commit', '-qm', 'Start');
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(parent, { recursive: true, force: true, maxRetries: 5 });
});

it('reads, stages and commits without file monitors, attribute programs or hooks', async () => {
  git('config', 'core.fsmonitor', 'echo called > monitor.ran');
  git('config', 'filter.example.file.clean', 'echo called > clean.ran; cat');
  git('config', 'diff.external', 'echo called > external.ran');
  git('config', 'diff.example.file.textconv', 'echo called > textconv.ran; cat');
  git('config', 'hook.fixture.event', 'pre-commit');
  git('config', 'hook.fixture.command', 'echo called > configured.ran');
  const hook = join(root, '.git', 'hooks', 'pre-commit');
  await writeFile(hook, '#!/bin/sh\necho called > hook.ran\n');
  await chmod(hook, 0o755);
  await writeFile(join(root, 'notes.md'), 'changed\n');
  expect(await projectProblem(root)).toBeUndefined();
  expect((await gitChanges(root)).files.map(file => file.path)).toEqual(['notes.md']);
  for (const run of [gitIn(root), projectGit(root)]) {
    expect(await run(['diff', '--', 'notes.md'])).toContain('+changed');
  }
  expect((await gitCommit(root, 'Keep edits', ['notes.md'])).subject).toBe('Keep edits');
  for (const name of ['monitor', 'external', 'textconv', 'clean', 'hook', 'configured']) expect(ran(name), name).toBe(false);
  expect(await projectGit(root)(['cat-file', 'blob', 'HEAD:notes.md'])).toBe('changed\n');
});

it('ignores filters from included settings and checkout hooks when making a worker', async () => {
  git('config', 'include.path', 'extra');
  await writeFile(join(root, '.git', 'extra'), '[filter "example.file"]\n smudge = "echo called > smudge.ran; cat"\n');
  const hook = join(root, '.git', 'hooks', 'post-checkout');
  await writeFile(hook, '#!/bin/sh\necho called > hook.ran\n');
  await chmod(hook, 0o755);
  const { worktree } = await createWorktree(root, data, '85ed1111', 'Check files');
  expect(await readFile(join(worktree.root, 'notes.md'), 'utf8')).toBe('first\n');
  for (const cwd of [root, worktree.root]) {
    expect(ran('smudge', cwd)).toBe(false);
    expect(ran('hook', cwd)).toBe(false);
  }
});

it('blocks repository SSH and credential programs, inherited overrides and external transport', async () => {
  git('config', 'core.sshCommand', 'echo called > ssh.ran; exit 1');
  git('config', 'credential.helper', '!echo called > helper.ran');
  git('config', 'protocol.ext.allow', 'always');
  vi.stubEnv('GIT_DIR', join(parent, 'not-the-project'));
  vi.stubEnv('GIT_CONFIG_COUNT', '1');
  vi.stubEnv('GIT_CONFIG_KEY_0', 'core.fsmonitor');
  vi.stubEnv('GIT_CONFIG_VALUE_0', 'echo called > monitor.ran');
  for (const run of [gitIn(root), projectGit(root)]) {
    expect((await run(['rev-parse', '--show-toplevel'])).trim().replaceAll('\\', '/')).toBe(root.replaceAll('\\', '/'));
    expect((await run(['config', '--get', 'protocol.ext.allow'])).trim()).toBe('never');
    expect((await run(['config', '--get', 'credential.helper'])).trim()).toBe('');
    expect((await run(['config', '--get', 'core.sshCommand'])).trim()).toBe('');
    await expect(run(['ls-remote', '--', 'ssh://invalid.invalid/local'])).rejects.toThrow();
  }
  expect(ran('ssh')).toBe(false);
  expect(ran('helper')).toBe(false);
  expect(ran('monitor')).toBe(false);
});

it('checks filter names again after checkout and never starts a process filter', async () => {
  const { worktree } = await createWorktree(root, data, '85ed3333', 'Read files');
  const copy = projectGit(worktree.root, true);
  await copy(['status', '--porcelain']);
  git('config', 'filter.example.file.process', 'echo called > process.ran; exit 1');
  await writeFile(join(worktree.root, 'notes.md'), 'second\n');
  expect(await copy(['status', '--porcelain'])).toContain('notes.md');
  expect(await gitIn(worktree.root)(['diff'])).toContain('+second');
  expect(ran('process', worktree.root)).toBe(false);
  expect(ran('process')).toBe(false);
});

it('refuses conditional programs selected only for a new worker checkout', async () => {
  git('config', 'includeIf.gitdir:**/worktrees/**.path', 'worker-config');
  await writeFile(join(root, '.git', 'worker-config'), '[filter "example.file"]\n smudge = "echo called > smudge.ran; cat"\n');
  await expect(createWorktree(root, data, '85ed6666', 'New copy')).rejects.toThrow(/Conditional Git settings/);
  expect(existsSync(join(data, 'worktrees', '85ed6666'))).toBe(false);
  expect(ran('smudge')).toBe(false);
});

it('refuses a substituted administrative link even when it points at a real sibling copy', async () => {
  const first = (await createWorktree(root, data, '85ed4444', 'First')).worktree.root;
  const second = (await createWorktree(root, data, '85ed5555', 'Second')).worktree.root;
  // Git for Windows makes its pointer hidden. Replace it as a file, rather than opening it for truncation.
  await rm(join(first, '.git'));
  await writeFile(join(first, '.git'), await readFile(join(second, '.git')), { flag: 'wx' });
  await expect(gitIn(first)(['status'])).rejects.toThrow(/link to the main project/);
  await expect(projectGit(first, true)(['status'])).rejects.toThrow(/link to the main project/);
  await rm(join(first, '.git'));
  await expect(projectGit(first, true)(['status'])).rejects.toThrow(/no longer linked/);
});

it('cannot finish a worker against a different project', async () => {
  const { worktree } = await createWorktree(root, data, '85ed7777', 'Another project');
  const source = join(parent, 'other');
  git('init', '-q', source);
  await expect(finishWorktree({ ...worktree, source }, 'Another project', 'keep')).rejects.toThrow(/nothing was removed/);
  expect(await readFile(join(worktree.root, 'notes.md'), 'utf8')).toBe('first\n');
});

it.each(['bare', 'normal', 'gitfile'])('leaves an ignored nested %s repository alone', async kind => {
  const { worktree } = await createWorktree(root, data, '85ed2222', 'Review edits');
  const nested = join(worktree.root, 'ignored', 'other');
  await mkdir(nested, { recursive: true });
  if (kind === 'gitfile') await writeFile(join(nested, '.git'), 'gitdir: elsewhere\n');
  else git('init', '-q', ...(kind === 'bare' ? ['--bare'] : []), nested);
  await writeFile(join(nested, 'keep'), 'unsaved');
  const commit = git('rev-parse', 'HEAD');
  await expect(agentChanges(worktree.root, commit)).rejects.toThrow(/another Git repository/);
  await expect(putAwayWorktree(worktree, 'Review edits')).rejects.toThrow(/another Git repository.*without nested repositories or submodules/);
  await expect(finishWorktree(worktree, 'Review edits', 'keep')).rejects.toThrow(/another Git repository/);
  expect(await readFile(join(nested, 'keep'), 'utf8')).toBe('unsaved');
  expect(git('rev-parse', worktree.branch)).toBe(commit);
});
