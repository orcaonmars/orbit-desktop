import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ safeStorage: {} }));
/** Changes the disk once, right after Pagoda has looked at a path that ends like this. */
const swap = vi.hoisted(() => ({ after: '', run: undefined as (() => Promise<void>) | undefined }));
vi.mock('node:fs/promises', async original => {
  const real = await original<typeof import('node:fs/promises')>();
  return { ...real, lstat: async (...args: Parameters<typeof real.lstat>) => {
    const found = await real.lstat(...args);
    const { run } = swap;
    if (run && String(args[0]).replaceAll('\\', '/').endsWith(swap.after)) { swap.run = undefined; await run(); }
    return found;
  } };
});
import type { FleetTask } from '../src/fleet-types';
import { gitCommit, gitDiff, gitIn, gitReviewDiff } from '../src/main/git';
import { previewWrite, applyChanges } from '../src/main/journal';
import { clearSandbox, workspaceSid } from '../src/main/sandbox';
import { Workspace } from '../src/main/workspace';
import { materializePinnedScope } from '../src/main/fleet/goal-copy';
import { changes, combineGoal } from '../src/main/fleet/goal-merge';
import { pinProject } from '../src/main/fleet/goal-review';
import { openCheckCopy, removeCheckCopy } from '../src/main/fleet/lead-check';
import { removeCopy } from '../src/main/fleet/lead-git';
import { runStep } from '../src/main/fleet/steps';
import { createWorktree, finishWorktree } from '../src/main/fleet/worktree';

// A folder link is a junction on Windows and a symbolic link elsewhere. A link to a file needs extra rights on Windows, so those tests run on the other systems.
const windows = process.platform === 'win32';
const folderLink = (target: string, place: string) => symlink(target, place, 'junction');

let directory: string, root: string, data: string, outside: string;
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
const secret = 'made-up private text';
/** Everything outside the copy is as it was. */
const untouched = async () => {
  expect((await readdir(outside)).sort()).toEqual(['notes.md', 'private.md']);
  for (const name of ['notes.md', 'private.md']) expect(await readFile(join(outside, name), 'utf8')).toBe(secret + '\n');
};
/** No object that Git stored holds the outside text. */
const unstored = () => {
  const ids = git('cat-file', '--batch-all-objects', '--batch-check=%(objecttype) %(objectname)').split('\n').filter(row => row.startsWith('blob ')).map(row => row.slice(5));
  for (const id of ids) expect(git('cat-file', 'blob', id)).not.toContain(secret);
};
/** A copy of `src`, made the way a plan or the Fleet lead makes it. */
async function copy() {
  const plan = { goal: 'Change it', folder: root, parallel: 1, turns: 1, minutes: 6, tasks: [{ name: 'One', scope: 'src', after: [] }] };
  const made = await materializePinnedScope({ plan, pin: await pinProject(plan), model: 'local', waves: [] }, 1, data, new AbortController().signal);
  return { root: made.root, scope: 'src' };
}
const separate = async (title = 'Tidy') => (await createWorktree(root, data, randomUUID(), title)).worktree;

beforeEach(async () => {
  directory = await realpath(await mkdtemp(join(tmpdir(), 'orbit-links-')));
  [root, data, outside] = ['Project', 'data', 'outside'].map(name => join(directory, name));
  for (const folder of [root, data, outside]) await mkdir(folder);
  for (const name of ['notes.md', 'private.md']) await writeFile(join(outside, name), secret + '\n');
  git('init', '--quiet', '--initial-branch=main');
  git('config', 'user.name', 'Orbit Fixture');
  git('config', 'user.email', 'fixture@orbit.invalid');
  git('config', 'core.autocrlf', 'false');
  await mkdir(join(root, 'src', 'sub'), { recursive: true });
  for (const name of ['src/notes.md', 'src/sub/notes.md', 'top.md']) await writeFile(join(root, name), 'first line\n');
  await writeFile(join(root, '.gitignore'), 'node_modules/\n');
  git('add', '-A');
  git('commit', '--quiet', '-m', 'Base');
});
afterEach(async () => {
  swap.run = undefined;
  await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('a finished plan or lead copy', () => {
  const refused = (path: string) => 'Pagoda stopped at a link that leads out of this task’s copy: ' + path;

  it('refuses a new link to a folder outside and names it', async () => {
    const task = await copy();
    await folderLink(outside, join(task.root, 'src', 'far'));
    const result = await changes(task);
    unstored();
    expect(result).toBe(refused('src/far'));
  });

  it('refuses a link that took the place of a folder with the same files', async () => {
    const task = await copy();
    await rm(join(task.root, 'src', 'sub'), { recursive: true });
    await folderLink(outside, join(task.root, 'src', 'sub'));
    const result = await changes(task);
    unstored();
    expect(result).toBe(refused('src/sub'));
  });

  it('refuses links that lead outside through another link', async () => {
    const task = await copy();
    await folderLink(outside, join(directory, 'between'));
    await folderLink(join(directory, 'between'), join(task.root, 'src', 'far'));
    await folderLink(join(task.root, 'src', 'far'), join(task.root, 'src', 'a-near'));
    const result = await changes(task);
    unstored();
    expect(result).toBe(refused('src/a-near'));
  });

  it('refuses a link to a place outside that does not exist yet', async () => {
    const task = await copy();
    await folderLink(join(outside, 'later'), join(task.root, 'src', 'far'));
    expect(await changes(task)).toBe(refused('src/far'));
  });

  it('refuses a link in place of the task’s folder or the whole copy', async () => {
    const task = await copy();
    await rename(join(task.root, 'src'), join(directory, 'moved-src'));
    await folderLink(join(directory, 'moved-src'), join(task.root, 'src'));
    expect(await changes(task)).toBe(refused('src'));
    const other = await copy();
    await rename(other.root, join(directory, 'moved'));
    await folderLink(join(directory, 'moved'), other.root);
    await writeFile(join(directory, 'moved', 'src', 'notes.md'), 'elsewhere\n');
    expect(await changes(other)).toBe(refused('src'));
  });

  it.skipIf(windows)('refuses a link to a file outside', async () => {
    const task = await copy();
    await unlink(join(task.root, 'src', 'notes.md'));
    await symlink(join(outside, 'private.md'), join(task.root, 'src', 'notes.md'));
    const result = await changes(task);
    unstored();
    expect(result).toBe(refused('src/notes.md'));
  });

  it.skipIf(windows)('does not read a file that turns into a link after it was checked', async () => {
    const task = await copy(), place = join(task.root, 'src', 'notes.md');
    await writeFile(place, 'changed\n');
    Object.assign(swap, { after: 'copy/src/notes.md', run: async () => { await unlink(place); await symlink(join(outside, 'private.md'), place); } });
    const result = await changes(task);
    expect(swap.run).toBeUndefined();
    unstored();
    expect(result).toBe(refused('src/notes.md'));
  });

  it('does not read through a folder that turns into a link after it was checked', async () => {
    const task = await copy(), place = join(task.root, 'src', 'sub');
    await writeFile(join(place, 'notes.md'), 'changed\n');
    Object.assign(swap, { after: 'copy/src/sub/notes.md', run: async () => { await rm(place, { recursive: true }); await folderLink(outside, place); } });
    const result = await changes(task);
    expect(swap.run).toBeUndefined();
    unstored();
    expect(result).toBe(refused('src/sub/notes.md'));
  });

  it('leaves the other tasks of a plan alone when it refuses one', async () => {
    const first = await copy(), second = await copy();
    await folderLink(outside, join(first.root, 'src', 'far'));
    await writeFile(join(second.root, 'src', 'new.md'), 'fine\n');
    const commit = git('rev-parse', 'HEAD');
    const result = await combineGoal({ id: randomUUID(), folder: root, commit, tasks: [first, second].map((task, index) => ({ ...task, number: index + 1, name: 'Part', after: [], done: true })) });
    expect(result.parts).toMatchObject([{ state: 'refused', note: refused('src/far') }, { state: 'combined', paths: ['src/new.md'] }]);
    await untouched();
  });

  it('does not bring a link from the project into the copy', async () => {
    const target = join(directory, 'target');
    await writeFile(target, outside);
    git('update-index', '--add', '--cacheinfo', '120000,' + git('hash-object', '-w', target) + ',src/far');
    git('commit', '--quiet', '-m', 'Link');
    const task = await copy();
    await expect(lstat(join(task.root, 'src', 'far'))).rejects.toThrow('ENOENT');
    await writeFile(join(task.root, 'src', 'notes.md'), 'changed\n');
    expect(await changes(task)).toMatchObject([{ path: 'src/notes.md' }]);
  });

  it('deletes its links and never what they lead to', async () => {
    const task = await copy();
    await folderLink(outside, join(task.root, 'src', 'far'));
    await removeCopy(root, task.root);
    expect(existsSync(task.root)).toBe(false);
    expect(git('worktree', 'list').split('\n')).toHaveLength(1);
    await untouched();
  });

  it('deletes only the link when the whole copy was replaced by one', async () => {
    const task = await copy(), moved = join(directory, 'moved');
    await rename(task.root, moved);
    await folderLink(moved, task.root);
    await removeCopy(root, task.root);
    expect(existsSync(task.root)).toBe(false);
    expect(await readFile(join(moved, 'src', 'notes.md'), 'utf8')).toBe('first line\n');
  });
});

describe('a separate copy', () => {
  it.each(['keep', 'discard'] as const)('leaves what an ignored link leads to alone (%s)', async mode => {
    const worktree = await separate();
    await mkdir(join(worktree.root, 'node_modules'));
    await folderLink(outside, join(worktree.root, 'node_modules', 'shared'));
    await writeFile(join(worktree.root, 'src', 'new.md'), 'new\n');
    await finishWorktree(worktree, 'Tidy', mode);
    expect(existsSync(worktree.root)).toBe(false);
    if (mode === 'keep') expect(git('show', '--name-only', '--format=', worktree.branch)).toBe('src/new.md');
    else expect(git('branch', '--list', worktree.branch)).toBe('');
    await untouched();
  });

  it('refuses to keep a link that leads outside, and keeps the rest once it is gone', async () => {
    const worktree = await separate(), far = join(worktree.root, 'src', 'far');
    await folderLink(outside, far);
    await writeFile(join(worktree.root, 'src', 'new.md'), 'new\n');
    await expect(finishWorktree(worktree, 'Tidy', 'keep')).rejects.toThrow('Pagoda stopped at a link that leads out of this task’s copy: src/far');
    expect(git('rev-parse', worktree.branch)).toBe(git('rev-parse', 'main'));
    unstored();
    await rm(far);
    expect(await finishWorktree(worktree, 'Tidy', 'keep')).toMatchObject({ committed: true });
    expect(git('show', '--name-only', '--format=', worktree.branch)).toBe('src/new.md');
    await untouched();
  });

  it('can still be discarded after a link was refused', async () => {
    const worktree = await separate();
    await folderLink(outside, join(worktree.root, 'src', 'far'));
    await expect(finishWorktree(worktree, 'Tidy', 'keep')).rejects.toThrow('src/far');
    await finishWorktree(worktree, 'Tidy', 'discard');
    expect(existsSync(worktree.root)).toBe(false);
    await untouched();
  });

  it('does not commit a link that appears while Git collects the files', async () => {
    const worktree = await separate(), far = join(worktree.root, 'src', 'far');
    await writeFile(join(worktree.root, 'src', 'new.md'), 'new\n');
    const late: typeof gitIn = cwd => async (args, options) => {
      if (args[0] === 'add') await folderLink(outside, far);
      return gitIn(cwd)(args, options);
    };
    await expect(finishWorktree(worktree, 'Tidy', 'keep', late)).rejects.toThrow('src/far');
    expect(git('rev-parse', worktree.branch)).toBe(git('rev-parse', 'main'));
    expect(existsSync(join(worktree.root, 'src', 'new.md'))).toBe(true);
    await rm(far);
    expect(await finishWorktree(worktree, 'Tidy', 'keep')).toMatchObject({ committed: true });
    expect(git('show', '--name-only', '--format=', worktree.branch)).toBe('src/new.md');
    await untouched();
  });

  it.each(['keep', 'discard'] as const)('never works in a folder that a link in place of the copy leads to (%s)', async mode => {
    const worktree = await separate(), moved = join(directory, 'moved');
    await rename(worktree.root, moved);
    await writeFile(join(moved, 'src', 'new.md'), 'new\n');
    await folderLink(moved, worktree.root);
    if (mode === 'keep') await expect(finishWorktree(worktree, 'Tidy', mode)).rejects.toThrow('nothing was removed');
    else await finishWorktree(worktree, 'Tidy', mode);
    expect(await readFile(join(moved, 'src', 'new.md'), 'utf8')).toBe('new\n');
    expect(await readFile(join(moved, 'src', 'notes.md'), 'utf8')).toBe('first line\n');
    if (mode === 'keep') expect(git('rev-parse', worktree.branch)).toBe(git('rev-parse', 'main'));
    else expect(existsSync(worktree.root)).toBe(false);
  });

  it('still leaves a copy with a project of its own inside to the owner', async () => {
    const worktree = await separate(), nested = join(worktree.root, 'nested');
    execFileSync('git', ['init', '--quiet', nested]);
    execFileSync('git', ['-c', 'user.name=Orbit Fixture', '-c', 'user.email=fixture@orbit.invalid', 'commit', '--quiet', '--allow-empty', '-m', 'Only here'], { cwd: nested });
    await expect(finishWorktree(worktree, 'Tidy', 'keep')).rejects.toThrow('submodules');
    expect(existsSync(join(nested, '.git'))).toBe(true);
  });

  it('keeps links that stay inside the copy, as package tools make them', async () => {
    const worktree = await separate(), store = join(worktree.root, 'node_modules', '.pnpm', 'tool@1.0.0', 'node_modules', 'tool');
    await mkdir(store, { recursive: true });
    await writeFile(join(store, 'index.js'), 'tool\n');
    await folderLink(store, join(worktree.root, 'node_modules', 'tool'));
    // Windows Git would add the files behind a junction a second time, so only the others add a link of their own.
    if (!windows) await symlink('notes.md', join(worktree.root, 'src', 'same.md'));
    await writeFile(join(worktree.root, 'src', 'new.md'), 'new\n');
    expect(await finishWorktree(worktree, 'Tidy', 'keep')).toMatchObject({ committed: true });
    expect(git('show', '--name-only', '--format=', worktree.branch).split('\n')).toEqual(windows ? ['src/new.md'] : ['src/new.md', 'src/same.md']);
    expect(existsSync(worktree.root)).toBe(false);
  });

  it.skipIf(windows)('is not stopped by a link that was already committed in the project', async () => {
    await symlink(outside, join(root, 'src', 'shared'));
    git('add', '-A');
    git('commit', '--quiet', '-m', 'Link');
    const worktree = await separate();
    await writeFile(join(worktree.root, 'src', 'new.md'), 'new\n');
    expect(await finishWorktree(worktree, 'Tidy', 'keep')).toMatchObject({ committed: true });
    expect(git('show', '--name-only', '--format=', worktree.branch)).toBe('src/new.md');
    await untouched();
  });

  it('does not start in a folder that the last commit has as a link to another place', async () => {
    const target = join(directory, 'target');
    await writeFile(target, outside);
    const hash = git('hash-object', '-w', target);
    git('rm', '-r', '--quiet', '--cached', 'src');
    git('update-index', '--add', '--cacheinfo', '120000,' + hash + ',src');
    git('commit', '--quiet', '-m', 'Link');
    // The owner has a real folder there now, but has not committed it.
    const start = createWorktree(join(root, 'src'), data, randomUUID(), 'Tidy').then(({ directory: folder }) => Workspace.open(folder));
    await expect(start).rejects.toThrow();
    if (!windows) {
      await expect(start).rejects.toThrow('Pagoda stopped at a link that leads out of this task’s copy: src');
      expect(git('worktree', 'list').split('\n')).toHaveLength(1);
    }
    await untouched();
  });
});

describe('a worker’s tools', () => {
  const block = (name: string, args: Record<string, unknown>) => '```orbit-tool\n' + JSON.stringify({ name, arguments: args }) + '\n```';
  const taskIn = async (worktree: FleetTask['worktree']): Promise<FleetTask> => {
    const workspace = await Workspace.open(worktree!.root);
    return { id: randomUUID(), title: 't', goal: 'g', provider: 'openai', model: 'm', workspace: workspace.directory, workspaceId: workspace.id, worktree, autonomy: 'auto',
      maxTurns: 10, status: 'running', health: 'healthy', healthNote: '', checkpoint: '', turns: [], interventions: 0,
      stalls: 0, consecutiveErrors: 0, pendingNudge: '', createdAt: 1, updatedAt: 1, lastActivity: 1 };
  };
  const step = (task: FleetTask, name: string, args: Record<string, unknown>) => runStep({ task, text: block(name, args), userData: data, signal: new AbortController().signal });

  it('do not list, read, search or write through a link', async () => {
    const worktree = await separate(), task = await taskIn(worktree);
    await folderLink(outside, join(worktree.root, 'src', 'far'));
    expect((await step(task, 'list_files', {})).toolResult).not.toContain('far');
    expect((await step(task, 'search_files', { pattern: 'private' })).toolResult).not.toContain(secret);
    for (const [name, args] of [['list_files', { path: 'src/far' }], ['read_file', { path: 'src/far/notes.md' }], ['search_files', { path: 'src/far', pattern: 'private' }],
      ['write_file', { path: 'src/far/notes.md', text: 'x\n' }], ['write_file', { path: 'src/far/new.md', text: 'x\n' }], ['edit_file', { path: 'src/far/notes.md', find: 'made', replace: 'x' }]] as const) {
      expect((await step(task, name, args)).toolResult).toContain('links and junctions are blocked');
    }
    await untouched();
  });

  it('stop when the copy itself was moved out and linked back', async () => {
    const worktree = await separate(), task = await taskIn(worktree), moved = join(directory, 'moved');
    await rename(worktree.root, moved);
    await folderLink(moved, worktree.root);
    expect((await step(task, 'read_file', { path: 'src/notes.md' })).toolResult).toContain('The workspace folder changed');
    expect((await step(task, 'write_file', { path: 'src/notes.md', text: 'x\n' })).toolResult).toContain('The workspace folder changed');
    expect(await readFile(join(moved, 'src', 'notes.md'), 'utf8')).toBe('first line\n');
  });

  it('leave nothing outside when a folder turns into a link during a write', async () => {
    const worktree = await separate(), workspace = await Workspace.open(worktree.root), place = join(worktree.root, 'src', 'sub');
    const change = await previewWrite(workspace, 'src/sub/notes.md', 'x\n');
    const { resolve } = workspace;
    workspace.resolve = async (...args) => {
      const found = await resolve.apply(workspace, args);
      if (args[0].includes('.orbit-part-')) { await rm(place, { recursive: true }); await folderLink(outside, place); }
      return found;
    };
    await expect(applyChanges(workspace, data, randomUUID(), randomUUID(), [change])).rejects.toThrow('links and junctions are blocked');
    await untouched();
  });
});

describe('checks and scratch folders', () => {
  it('are removed without following links', async () => {
    const place = join(data, 'fleet-check-1');
    await openCheckCopy(root, git('rev-parse', 'HEAD'), place);
    await folderLink(outside, join(place, 'src', 'far'));
    await removeCheckCopy(root, place);
    expect(existsSync(place)).toBe(false);
    const temp = join(data, 'sandbox', 'temp', workspaceSid('1:20'));
    await mkdir(join(temp, 'npm-cache'), { recursive: true });
    await folderLink(outside, join(temp, 'npm-cache', 'far'));
    await clearSandbox(data, '1:20');
    expect(existsSync(temp)).toBe(false);
    expect(existsSync(dirname(temp))).toBe(true);
    await untouched();
  });
});

describe('changes in a task folder', () => {
  it('does not send, show or commit files behind a folder that became a link', async () => {
    await rm(join(root, 'src', 'sub'), { recursive: true });
    await folderLink(outside, join(root, 'src', 'sub'));
    await writeFile(join(root, 'top.md'), 'second line\n');
    const review = await gitReviewDiff(root);
    expect(review.text).toContain('second line');
    expect(review.text).not.toContain(secret);
    if (windows) {
      expect(review.skipped).toContain('src/sub/notes.md');
      await expect(gitDiff(root, 'src/sub/notes.md')).rejects.toThrow('inside a linked folder');
      await expect(gitCommit(root, 'All', ['src/sub/notes.md'])).rejects.toThrow('inside a linked folder');
    }
    unstored();
    await gitCommit(root, 'Top', ['top.md']);
    await untouched();
  });

  it.skipIf(windows)('does not send a new file that turns into a link after it was checked', async () => {
    const place = join(root, 'src', 'new.md');
    await writeFile(place, 'new\n');
    const later = () => Object.assign(swap, { after: 'src/new.md', run: async () => { await unlink(place); await symlink(join(outside, 'private.md'), place); } });
    later();
    expect((await gitReviewDiff(root)).text).not.toContain(secret);
    expect(swap.run).toBeUndefined();
    await unlink(place);
    await writeFile(place, 'new\n');
    later();
    await expect(gitDiff(root, 'src/new.md')).rejects.toThrow('changed while Pagoda was opening it');
  });

  it('does not send what Git read while a folder turned into a link', async () => {
    const place = join(root, 'src', 'sub');
    await writeFile(join(place, 'notes.md'), 'second line\n');
    const late = async (args: string[], options?: { timeout?: number }) => {
      if (args[0] === 'diff') { await rm(place, { recursive: true }); await folderLink(outside, place); }
      return gitIn(root)(args, options);
    };
    const text = await gitReviewDiff(root, late).then(review => review.text, (error: Error) => error.message);
    expect(text).not.toContain(secret);
    expect(text).toContain('changed while Pagoda was reading them');
  });
});
