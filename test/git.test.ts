import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmdir, symlink } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { gitChanges, gitCommit, gitDiff, gitBranchReviewDiff, gitMessage, gitReviewDiff, branchReviewInstructions, reviewInstructions, parseStatus, reviewLimit, reviewPrompt } from '../src/main/git';
import { changesSummary, defaultChoice } from '../src/ui/changes-panel';

let root: string;
let folder: string;
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'orbit-git-'));
  folder = join(root, 'app');
  await mkdir(join(folder, 'src'), { recursive: true });
  git('init', '--quiet', '--initial-branch=main');
  git('config', 'user.name', 'Orcaonmars');
  git('config', 'user.email', '338427511+orcaonmars@users.noreply.github.com');
  git('config', 'core.autocrlf', 'false');
  await writeFile(join(folder, 'src', 'kept.ts'), 'export const kept = 1;\n');
  await writeFile(join(folder, 'old.txt'), 'old\n');
  await writeFile(join(root, 'outside.txt'), 'outside\n');
  git('add', '-A');
  git('commit', '--quiet', '-m', 'Start');
});

afterEach(async () => { await rm(root, { recursive: true, force: true, maxRetries: 5 }); });

describe('parseStatus', () => {
  it('keeps entries inside the folder, relative to it, with renames, conflicts and secrets', () => {
    const output = ['?? app/new.ts', ' M app/src/kept.ts', 'R  app/b.txt', 'app/a.txt', 'UU app/clash.ts', '?? app/.env', ' M other/x.ts', ''].join('\0');
    expect(parseStatus(output, 'app/')).toEqual([
      { path: '.env', state: 'untracked', secret: true },
      { path: 'b.txt', state: 'renamed', from: 'a.txt' },
      { path: 'clash.ts', state: 'conflicted' },
      { path: 'new.ts', state: 'untracked' },
      { path: 'src/kept.ts', state: 'modified' },
    ]);
  });
});

describe('a task folder inside a repository', () => {
  it('does not follow links out of the folder', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'orbit-private-'));
    try {
      await writeFile(join(outside, 'private.txt'), 'do-not-send\n');
      // Windows allows folder links without extra rights. Git lists what is inside them as new files.
      await symlink(outside, join(folder, 'linked'), 'junction');
      let fileLink = true;
      try { await symlink(join(outside, 'private.txt'), join(folder, 'notes.txt'), 'file'); } catch { fileLink = false; }
      const { files } = await gitChanges(folder);
      expect(files.some(file => file.path.startsWith('linked'))).toBe(true);
      const diff = await gitReviewDiff(folder);
      expect(diff.text).not.toContain('do-not-send');
      for (const file of files) {
        const shown = await gitDiff(folder, file.path).then(change => change.after, () => null);
        expect(shown ?? '').not.toContain('do-not-send');
      }
      if (fileLink) expect((await gitDiff(folder, 'notes.txt')).after).toContain('private.txt');
    } finally {
      await unlink(join(folder, 'linked')).catch(() => rmdir(join(folder, 'linked')));
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('lists only changes in the folder, with the branch', async () => {
    await writeFile(join(folder, 'src', 'kept.ts'), 'export const kept = 2;\n');
    await writeFile(join(folder, 'added.ts'), 'export {};\n');
    await writeFile(join(root, 'outside.txt'), 'changed outside\n');
    const changes = await gitChanges(folder);
    expect(changes).toMatchObject({ repository: true, branch: 'main' });
    expect(changes.files.map(file => [file.path, file.state])).toEqual([['added.ts', 'untracked'], ['src/kept.ts', 'modified']]);
    expect(changesSummary(changes)).toBe('2 files changed on main');
  });

  it('reports a folder outside any repository without failing', async () => {
    const plain = await mkdtemp(join(tmpdir(), 'orbit-plain-'));
    try {
      expect(await gitChanges(plain)).toEqual({ repository: false, files: [] });
      expect(changesSummary({ repository: false, files: [] })).toBe('');
    } finally { await rm(plain, { recursive: true, force: true }); }
  });

  it('shows the committed and current text for edited, new and removed files', async () => {
    await writeFile(join(folder, 'src', 'kept.ts'), 'export const kept = 2;\n');
    await writeFile(join(folder, 'added.ts'), 'export {};\n');
    await unlink(join(folder, 'old.txt'));
    expect(await gitDiff(folder, 'src/kept.ts')).toEqual({ path: 'src/kept.ts', before: 'export const kept = 1;\n', after: 'export const kept = 2;\n' });
    expect(await gitDiff(folder, 'added.ts')).toEqual({ path: 'added.ts', before: null, after: 'export {};\n' });
    expect(await gitDiff(folder, 'old.txt')).toEqual({ path: 'old.txt', before: 'old\n', after: null });
    await expect(gitDiff(folder, 'src/unchanged.ts')).rejects.toThrow('no longer has changes');
  });

  it('never shows likely secrets or binary files', async () => {
    await writeFile(join(folder, '.env'), 'KEY=value\n');
    await writeFile(join(folder, 'image.bin'), Buffer.from([1, 0, 2]));
    await expect(gitDiff(folder, '.env')).rejects.toThrow('may hold secrets');
    await expect(gitDiff(folder, 'image.bin')).rejects.toThrow('not a text file');
  });

  it('commits only the chosen files, reading names literally', async () => {
    await writeFile(join(folder, 'src', 'kept.ts'), 'export const kept = 2;\n');
    await writeFile(join(folder, '[a].txt'), 'literal\n');
    await writeFile(join(folder, 'a.txt'), 'not chosen\n');
    const result = await gitCommit(folder, '  Update kept and add a literal name  ', ['src/kept.ts', '[a].txt']);
    expect(result.subject).toBe('Update kept and add a literal name');
    expect(git('show', '--name-only', '--format=', 'HEAD').trim().split('\n').sort()).toEqual(['app/[a].txt', 'app/src/kept.ts']);
    expect((await gitChanges(folder)).files.map(file => file.path)).toEqual(['a.txt']);
  });

  it('commits a removal and asks for a message and files first', async () => {
    await unlink(join(folder, 'old.txt'));
    await expect(gitCommit(folder, ' ', ['old.txt'])).rejects.toThrow('Write a commit message first.');
    await expect(gitCommit(folder, 'Remove', [])).rejects.toThrow('Choose at least one file');
    await expect(gitCommit(folder, 'Remove', ['missing.txt'])).rejects.toThrow('no longer have changes');
    await gitCommit(folder, 'Remove old', ['old.txt']);
    expect(git('show', '--name-status', '--format=', 'HEAD').trim()).toBe('D\tapp/old.txt');
  });

  it('does not run a configured fsmonitor command while reading changes', async () => {
    const marker = join(root, 'fsmonitor-ran');
    await writeFile(join(root, '.git', 'monitor.sh'), '#!/bin/sh\necho ran > "' + marker.replaceAll('\\', '/') + '"\n');
    git('config', 'core.fsmonitor', '.git/monitor.sh');
    await writeFile(join(folder, 'added.ts'), 'export {};\n');
    await gitChanges(folder);
    await gitDiff(folder, 'added.ts');
    expect(existsSync(marker)).toBe(false);
  });
});

it('chooses everything except likely secrets and conflicts', () => {
  expect([...defaultChoice([{ path: 'a.ts', state: 'modified' }, { path: '.env', state: 'untracked', secret: true },
    { path: 'b.ts', state: 'conflicted' }])]).toEqual(['a.ts']);
});

it('explains git failures an owner can fix', () => {
  expect(gitMessage('Author identity unknown\n*** Please tell me who you are.')).toMatch(/name and email/);
  expect(gitMessage("fatal: Unable to create '.git/index.lock': File exists.")).toMatch(/Another Git program/);
  expect(gitMessage('husky - pre-commit hook exited with code 1 (error)')).toMatch(/hook in this repository stopped the commit/);
  expect(gitMessage('fatal: something odd')).toBe('Git could not finish. something odd');
});

describe('reviewing uncommitted changes', () => {
  it('sends edits and new files as one diff and leaves out secrets, binaries and the rest of the repository', async () => {
    await writeFile(join(folder, 'src', 'kept.ts'), 'export const kept = 2;\n');
    await writeFile(join(folder, 'added.ts'), 'export const added = true;\n');
    await writeFile(join(folder, '.env'), 'TOKEN=do-not-send\n');
    await writeFile(join(folder, 'logo.bin'), Buffer.from([1, 0, 2]));
    await writeFile(join(root, 'outside.txt'), 'changed outside\n');
    await unlink(join(folder, 'old.txt'));
    const diff = await gitReviewDiff(folder);
    expect(diff.text).toContain('-export const kept = 1;');
    expect(diff.text).toContain('+export const kept = 2;');
    expect(diff.text).toContain('+++ b/added.ts');
    expect(diff.text).toContain('+export const added = true;');
    expect(diff.text).toContain('-old');
    expect(diff.text).not.toContain('do-not-send');
    expect(diff.text).not.toContain('outside');
    expect(diff).toMatchObject({ files: 3, skipped: ['.env', 'logo.bin'], truncated: false });
    const prompt = reviewPrompt(diff, 'error handling');
    expect(prompt).toMatch(/^Focus on: error handling\n/);
    expect(prompt).toContain('Left out (secrets, binary or conflicted): .env, logo.bin');
  });

  it('cuts very long diffs and keeps code fences from closing early', async () => {
    await writeFile(join(folder, 'big.md'), '```\n' + 'x'.repeat(reviewLimit + 10) + '\n');
    const diff = await gitReviewDiff(folder);
    expect(diff.truncated).toBe(true);
    expect(diff.text.length).toBe(reviewLimit);
    const prompt = reviewPrompt(diff);
    expect(prompt).toContain('cut short');
    expect(prompt.match(/```/g)).toHaveLength(2);
  });

  it('reviews a repository with no commits yet', async () => {
    const fresh = await mkdtemp(join(tmpdir(), 'orbit-fresh-'));
    try {
      execFileSync('git', ['init', '--quiet'], { cwd: fresh });
      await writeFile(join(fresh, 'first.ts'), 'export {};\n');
      expect((await gitReviewDiff(fresh)).text).toContain('+export {};');
    } finally { await rm(fresh, { recursive: true, force: true }); }
  });

  it('returns an empty diff when nothing changed', async () => {
    expect(await gitReviewDiff(folder)).toEqual({ text: '', files: 0, skipped: [], truncated: false });
  });
});

describe('reviewing a branch', () => {
  it('reviews the commits a branch adds to main, inside this folder only, without secrets', async () => {
    git('switch', '--quiet', '-c', 'feature/retries');
    await writeFile(join(folder, 'src', 'kept.ts'), 'export const kept = 3;\n');
    await writeFile(join(folder, '.env'), 'TOKEN=do-not-send\n');
    await writeFile(join(root, 'outside.txt'), 'changed outside\n');
    git('add', '-A');
    git('commit', '--quiet', '-m', 'Change kept');
    await writeFile(join(folder, 'retry.ts'), 'export const retries = 3;\n');
    git('add', '-A');
    git('commit', '--quiet', '-m', 'Add retries');
    const diff = await gitBranchReviewDiff(folder);
    expect(diff).toMatchObject({ branch: 'feature/retries', base: 'main', commits: 2, files: 2, skipped: ['.env'], truncated: false });
    expect(diff!.text).toContain('+export const kept = 3;');
    expect(diff!.text).toContain('+++ b/retry.ts');
    expect(diff!.text).not.toContain('do-not-send');
    expect(diff!.text).not.toContain('outside');
  });

  it('has nothing to review on main itself or on a branch with no commits of its own', async () => {
    expect(await gitBranchReviewDiff(folder)).toBeUndefined();
    git('switch', '--quiet', '-c', 'empty');
    expect(await gitBranchReviewDiff(folder)).toBeUndefined();
  });

  it('asks for a merge review instead of a pre-commit review', () => {
    expect(branchReviewInstructions).toContain('the commits on a branch before it is merged');
    expect(branchReviewInstructions).not.toBe(reviewInstructions);
  });
});
