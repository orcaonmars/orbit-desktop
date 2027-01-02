import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FleetService } from '../src/main/fleet/service';
import { gitIn } from '../src/main/git';
import { branchFor, branchSlug, copiesKept, createWorktree, finishWorktree, putAwayWorktree, restoreWorktree } from '../src/main/fleet/worktree';
import { FleetStore } from '../src/main/fleet/store';
import { Workspace } from '../src/main/workspace';
import type { FleetTask } from '../src/fleet-types';

vi.mock('electron', () => ({ safeStorage: {} }));

let root: string;
let data: string;
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'orbit-tree-'));
  data = await mkdtemp(join(tmpdir(), 'orbit-data-'));
  await mkdir(join(root, 'app'));
  git(root, 'init', '--quiet', '--initial-branch=main');
  git(root, 'config', 'user.name', 'Orcaonmars');
  git(root, 'config', 'user.email', '338427511+orcaonmars@users.noreply.github.com');
  git(root, 'config', 'core.autocrlf', 'false');
  await writeFile(join(root, 'app', 'notes.md'), 'committed\n');
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'Start');
});

afterEach(async () => {
  try { git(root, 'worktree', 'prune'); } catch { /* the folder may already be gone */ }
  await rm(root, { recursive: true, force: true, maxRetries: 5 });
  await rm(data, { recursive: true, force: true, maxRetries: 5 });
});

it('names branches after the task', () => {
  expect(branchSlug('Fix the Parser: trim spaces!')).toBe('fix-the-parser-trim-spaces');
  expect(branchSlug('???')).toBe('task');
  expect(branchFor('Tidy docs', 'A1b2C3d4-0000')).toBe('orbit/tidy-docs-a1b2c3');
  expect(branchFor('x'.repeat(80), 'abcdef12').length).toBeLessThanOrEqual(6 + 40 + 7);
});

describe('putting copies away', () => {
  it('commits what is left without running a hook, and brings the copy back from its branch', async () => {
    const { worktree, directory } = await createWorktree(join(root, 'app'), data, 'abcdef12', 'Write notes');
    await mkdir(join(worktree.root, 'hooks'));
    for (const hook of ['pre-commit', 'post-commit', 'post-checkout']) await writeFile(join(worktree.root, 'hooks', hook), '#!/bin/sh\necho ran >> "' + join(data, 'ran').replaceAll('\\', '/') + '"\n', { mode: 0o755 });
    git(root, 'config', 'core.hooksPath', 'hooks');
    await writeFile(join(directory, 'notes.md'), 'from the task\n');
    expect(await putAwayWorktree(worktree, 'Write notes')).toEqual({ branch: worktree.branch, committed: true });
    expect(existsSync(worktree.root)).toBe(false);
    expect(existsSync(worktree.root + '.removing')).toBe(false);
    expect(await restoreWorktree(worktree, 'app')).toBe(join(worktree.root, 'app'));
    expect(await readFile(join(directory, 'notes.md'), 'utf8')).toBe('from the task\n');
    expect(git(worktree.root, 'branch', '--show-current')).toBe(worktree.branch);
    expect(existsSync(join(data, 'ran'))).toBe(false);
    await expect(restoreWorktree(worktree, 'app')).rejects.toThrow('in this copy’s place');
  });

  it('leaves a copy that holds a file Git ignores, unless a build makes it again', async () => {
    const { worktree } = await createWorktree(root, data, 'abcdef12', 'Build');
    await writeFile(join(worktree.root, '.gitignore'), 'node_modules\n.env\n');
    await mkdir(join(worktree.root, 'node_modules'));
    await writeFile(join(worktree.root, 'node_modules', 'made.js'), '');
    await writeFile(join(worktree.root, '.env'), 'NAME=value\n');
    await expect(putAwayWorktree(worktree, 'Build')).rejects.toThrow('.env is not in Git');
    expect(await readFile(join(worktree.root, '.env'), 'utf8')).toBe('NAME=value\n');
    expect(git(root, 'log', '-1', '--format=%s', worktree.branch)).toBe('Start');
    await rm(join(worktree.root, '.env'));
    await putAwayWorktree(worktree, 'Build');
    expect(existsSync(worktree.root)).toBe(false);
  });

  it('says why a copy can’t come back', async () => {
    const { worktree } = await createWorktree(root, data, 'abcdef12', 'Gone');
    await finishWorktree(worktree, 'Gone', 'keep');
    git(root, 'switch', '--quiet', worktree.branch);
    await expect(restoreWorktree(worktree, '')).rejects.toThrow('is open in another folder');
    git(root, 'switch', '--quiet', 'main');
    await expect(restoreWorktree(worktree, 'missing')).rejects.toThrow('not on its branch');
    expect(existsSync(worktree.root)).toBe(false);
    git(root, 'branch', '-D', worktree.branch);
    await expect(restoreWorktree(worktree, '')).rejects.toThrow('is gone');
  });

  it('keeps the newest copies, skips a task that is not finished, and restores on request', async () => {
    const store = new FleetStore(join(data, 'fleet')), made: FleetTask[] = [];
    for (let number = 0; number < copiesKept + 3; number++) {
      const id = `${(number + 16).toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`;
      const { worktree, directory } = await createWorktree(join(root, 'app'), data, id, 'Task ' + number);
      const workspace = await Workspace.open(directory);
      // The oldest task is paused, so it can still go on in its copy.
      const task = { id, title: 'Task ' + number, goal: 'Edit', provider: 'any', model: 'demo', workspace: workspace.directory, workspaceId: workspace.id, worktree, autonomy: 'review',
        maxTurns: 4, status: number ? 'done' : 'paused', health: number ? 'finished' : 'healthy', healthNote: '', checkpoint: '', turns: [], interventions: 0, stalls: 0, consecutiveErrors: 0,
        createdAt: number + 1, updatedAt: number + 1, lastActivity: number + 1 } as unknown as FleetTask;
      made.push(task);
      await store.saveTask(task);
    }
    await writeFile(join(made[1].workspace!, 'notes.md'), 'unsaved\n');
    const service = new FleetService({ directory: join(data, 'fleet'), userData: data, secrets: { load: async () => undefined, save: async () => undefined, remove: async () => undefined } as never });
    await service.start();
    try {
      await service.putAwayCopies();
      const find = (number: number) => service.snapshot().tasks.find(task => task.id === made[number].id)!;
      expect(made.filter(task => !existsSync(task.worktree!.root)).map(task => task.title)).toEqual(['Task 1', 'Task 2']);
      expect(find(0).worktree).toBeDefined();
      expect(find(1)).toMatchObject({ status: 'done', keptCopy: { branch: made[1].worktree!.branch, inner: 'app' } });
      expect(git(root, 'show', made[1].worktree!.branch + ':app/notes.md')).toBe('unsaved');
      await service.restoreCopy(made[1].id);
      expect(find(1)).toMatchObject({ status: 'done', workspace: made[1].workspace, worktree: made[1].worktree });
      expect(find(1).keptCopy).toBeUndefined();
      expect(await readFile(join(made[1].workspace!, 'notes.md'), 'utf8')).toBe('unsaved\n');
      await expect(service.restoreCopy(made[1].id)).rejects.toThrow('no copy to restore');
    } finally { await service.dispose(); }
  }, 120_000);
});

describe('a separate copy', () => {
  it('starts from the last commit in the same subfolder and keeps edits away from the owner\'s folder', async () => {
    await writeFile(join(root, 'app', 'notes.md'), 'uncommitted in the original\n');
    const { worktree, directory } = await createWorktree(join(root, 'app'), data, 'abcdef12-3456', 'Write notes');
    expect(worktree).toMatchObject({ branch: 'orbit/write-notes-abcdef', source: join(root, 'app') });
    expect(directory).toBe(join(worktree.root, 'app'));
    expect(worktree.root.startsWith(join(data, 'worktrees'))).toBe(true);
    expect(await readFile(join(directory, 'notes.md'), 'utf8')).toBe('committed\n');
    await writeFile(join(directory, 'notes.md'), 'from the task\n');
    await writeFile(join(directory, 'new.md'), 'new\n');
    expect(await readFile(join(root, 'app', 'notes.md'), 'utf8')).toBe('uncommitted in the original\n');

    expect(await finishWorktree(worktree, 'Write "notes"', 'keep')).toEqual({ branch: 'orbit/write-notes-abcdef', committed: true });
    expect(existsSync(worktree.root)).toBe(false);
    expect(git(root, 'log', '-1', '--format=%s', worktree.branch)).toBe('Work from the Pagoda task "Write notes"');
    expect(git(root, 'show', worktree.branch + ':app/notes.md')).toBe('from the task');
    expect(git(root, 'show', worktree.branch + ':app/new.md')).toBe('new');
    expect(git(root, 'branch', '--show-current')).toBe('main');
    expect(await readFile(join(root, 'app', 'notes.md'), 'utf8')).toBe('uncommitted in the original\n');
  });

  it('keeps a branch without an empty commit when the task committed everything', async () => {
    const { worktree, directory } = await createWorktree(root, data, '11112222', 'Clean');
    await writeFile(join(directory, 'done.md'), 'done\n');
    git(directory, 'add', '-A');
    git(directory, 'commit', '--quiet', '-m', 'Task commit');
    expect(await finishWorktree(worktree, 'Clean', 'keep')).toEqual({ branch: worktree.branch, committed: false });
    expect(git(root, 'log', '-1', '--format=%s', worktree.branch)).toBe('Task commit');
  });

  it('discards the copy and its branch', async () => {
    const { worktree, directory } = await createWorktree(root, data, '33334444', 'Throwaway');
    await writeFile(join(directory, 'scratch.md'), 'scratch\n');
    await finishWorktree(worktree, 'Throwaway', 'discard');
    expect(existsSync(worktree.root)).toBe(false);
    expect(git(root, 'branch', '--list', worktree.branch)).toBe('');
  });

  it('cleans up when the copy\'s folder was already deleted', async () => {
    const { worktree } = await createWorktree(root, data, '55556666', 'Gone');
    await rm(worktree.root, { recursive: true, force: true });
    await finishWorktree(worktree, 'Gone', 'keep');
    expect(git(root, 'worktree', 'list')).not.toContain('55556666');
    expect(git(root, 'branch', '--list', worktree.branch)).toContain(worktree.branch);
  });

  it.each(['keep', 'discard'] as const)('removes nothing when Git cannot read a copy that still exists (%s)', async mode => {
    const { worktree } = await createWorktree(root, data, '99990000', 'Unreadable');
    await writeFile(join(worktree.root, 'unsaved.md'), 'only copy\n');
    const failing: typeof gitIn = cwd => {
      const run = gitIn(cwd);
      return (args, options) => cwd === worktree.root && args[0] === 'rev-parse' ? Promise.reject(new Error('Git timed out')) : run(args, options);
    };
    await expect(finishWorktree(worktree, 'Unreadable', mode, failing)).rejects.toThrow('nothing was removed');
    expect(await readFile(join(worktree.root, 'unsaved.md'), 'utf8')).toBe('only copy\n');
    expect(git(root, 'branch', '--list', worktree.branch)).toContain(worktree.branch);
    // Once Git can read it again, the same action still saves the work.
    if (mode === 'keep') expect(await finishWorktree(worktree, 'Unreadable', mode)).toMatchObject({ committed: true });
  });

  it('finishes when Git drops its record but leaves the folder behind', async () => {
    const { worktree } = await createWorktree(root, data, '12121212', 'Leftover');
    await writeFile(join(worktree.root, 'work.md'), 'work\n');
    const partial: typeof gitIn = cwd => {
      const run = gitIn(cwd);
      return async (args, options) => {
        const result = await run(args, options);
        if (args[0] !== 'worktree' || args[1] !== 'prune') return result;
        await writeFile(join(worktree.root, 'locked.md'), 'left behind\n');
        return result;
      };
    };
    expect(await finishWorktree(worktree, 'Leftover', 'keep', partial)).toMatchObject({ committed: true });
    expect(existsSync(worktree.root)).toBe(false);
    expect(git(root, 'show', worktree.branch + ':work.md')).toBe('work');

    // A leftover folder from an earlier attempt can be discarded, but is never treated as saved work.
    await mkdir(worktree.root);
    await expect(finishWorktree(worktree, 'Leftover', 'keep')).rejects.toThrow('nothing was removed');
    await finishWorktree(worktree, 'Leftover', 'discard');
    expect(existsSync(worktree.root)).toBe(false);
  });

  it('explains folders that cannot have a copy', async () => {
    const plain = await mkdtemp(join(tmpdir(), 'orbit-plain-'));
    const fresh = await mkdtemp(join(tmpdir(), 'orbit-fresh-'));
    try {
      await expect(createWorktree(plain, data, '77778888', 'Plain')).rejects.toThrow('needs a folder inside a Git repository');
      git(fresh, 'init', '--quiet');
      await expect(createWorktree(fresh, data, '77778888', 'Fresh')).rejects.toThrow('Make a first commit');
    } finally {
      await rm(plain, { recursive: true, force: true });
      await rm(fresh, { recursive: true, force: true });
    }
  });
});

describe('fleet tasks with a separate copy', () => {
  const secrets = { store: async () => undefined, read: async () => '', forget: async () => undefined };

  it('works in the copy, survives a restart, and keeps the branch when the copy ends', async () => {
    const service = new FleetService({ directory: join(data, 'fleet'), userData: data, secrets });
    await service.start();
    let id = '';
    try {
      const task = await service.createTask({ title: 'Edit notes', goal: 'Edit the notes', provider: 'any', model: 'demo', workspace: join(root, 'app'), separate: true });
      id = task.id;
      expect(task.worktree?.branch).toMatch(/^orbit\/edit-notes-[a-z0-9]{6}$/);
      expect(task.workspace).toBe(realpathSync.native(join(task.worktree!.root, 'app')));
      await expect(service.finishCopy(id, 'keep')).rejects.toThrow('Pause or stop the task first.');
    } finally { await service.dispose(); }

    const again = new FleetService({ directory: join(data, 'fleet'), userData: data, secrets });
    await again.start();
    try {
      const saved = again.snapshot().tasks[0];
      expect(saved.worktree?.source).toBe(realpathSync.native(join(root, 'app')));
      await writeFile(join(saved.workspace!, 'notes.md'), 'edited by the task\n');
      again.control(id, 'stop');
      const result = await again.finishCopy(id, 'keep');
      expect(result.committed).toBe(true);
      const after = again.snapshot().tasks[0];
      expect(after.worktree).toBeUndefined();
      expect(after.workspace).toBeUndefined();
      expect(after).toMatchObject({ status: 'done', health: 'finished' });
      expect(() => again.control(id, 'resume')).toThrow('already running or finished');
      expect(after.healthNote).toContain('Work kept on branch ' + result.branch);
      expect(git(root, 'show', result.branch + ':app/notes.md')).toBe('edited by the task');
      await expect(again.finishCopy(id, 'keep')).rejects.toThrow('not a separate copy');
    } finally { await again.dispose(); }
  }, 20000);

  it('keeps the work on its branch when the task is removed', async () => {
    const service = new FleetService({ directory: join(data, 'fleet'), userData: data, secrets });
    await service.start();
    try {
      const task = await service.createTask({ goal: 'Remove me', provider: 'any', model: 'demo', workspace: root, separate: true });
      await writeFile(join(task.workspace!, 'kept.md'), 'kept\n');
      await service.control(task.id, 'remove');
      expect(service.snapshot().tasks).toHaveLength(0);
      expect(existsSync(task.worktree!.root)).toBe(false);
      expect(git(root, 'show', task.worktree!.branch + ':kept.md')).toBe('kept');
    } finally { await service.dispose(); }
  }, 20000);

  it('can remove one worktree while an unrelated provider call is still pending', async () => {
    const service = new FleetService({ directory: data, userData: data, secrets });
    let peer: AbortSignal | undefined;
    vi.stubGlobal('fetch', (_: string, init: RequestInit) => new Promise((_resolve, reject) => {
      peer = init.signal!;
      peer.addEventListener('abort', () => reject(new Error('Stopped')), { once: true });
    }));
    try {
      await service.start();
      const waiting = await service.createTask({ goal: 'Wait', provider: 'ollama', model: 'demo' });
      const copy = await service.createTask({ goal: 'Notes', provider: 'any', model: 'demo', workspace: root, separate: true });
      await vi.waitFor(() => expect(peer).toBeDefined(), { timeout: 5000 });
      const closing = service.control(copy.id, 'remove');
      expect(() => service.control(copy.id, 'resume')).toThrow('closing');
      expect(() => service.control(copy.id, 'remove')).toThrow('closing');
      await closing;
      expect(service.snapshot().tasks.map(item => item.id)).toEqual([waiting.id]);
      expect(peer?.aborted).toBe(false);
      service.control(waiting.id, 'stop');
    } finally {
      await service.dispose();
      vi.unstubAllGlobals();
    }
  }, 20000);

  it('refuses a separate copy outside Git without creating a task', async () => {
    const plain = await mkdtemp(join(tmpdir(), 'orbit-plain-'));
    const service = new FleetService({ directory: join(data, 'fleet'), userData: data, secrets });
    await service.start();
    try {
      await expect(service.createTask({ goal: 'Nope', provider: 'any', model: 'demo', workspace: plain, separate: true }))
        .rejects.toThrow('needs a folder inside a Git repository');
      expect(service.snapshot().tasks).toHaveLength(0);
    } finally {
      await service.dispose();
      await rm(plain, { recursive: true, force: true });
    }
  });
});
