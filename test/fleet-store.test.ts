import { mkdtemp, readdir, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FleetTask } from '../src/fleet-types';
import { FleetStore } from '../src/main/fleet/store';
import { KeyPool, fingerprintOf } from '../src/main/fleet/keys';
import { Fleet } from '../src/main/fleet/fleet';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'orbit-fleet-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function task(overrides: Partial<FleetTask> = {}): FleetTask {
  return {
    id: 'task-1', title: 'Audit', goal: 'Audit the billing service', provider: 'openai', model: 'model-a', autonomy: 'review' as const,
    maxTurns: 40, status: 'queued', health: 'healthy', healthNote: '', checkpoint: 'Done: parsed logs.',
    turns: [{ index: 1, at: 10, keyLabel: 'OpenAI 1', nudge: 'Begin', status: 'done', text: 'Reply', tokens: 12 }],
    interventions: 0, stalls: 0, consecutiveErrors: 0, pendingNudge: 'Continue', createdAt: 1, updatedAt: 2, lastActivity: 3,
    ...overrides,
  };
}

describe('fleet store', () => {
  it('round-trips tasks and the key pool without any secret text', async () => {
    const store = new FleetStore(dir);
    await store.saveTask(task());
    await store.savePool({
      concurrency: 12,
      keys: [{
        id: 'key-1', provider: 'openai', label: 'OpenAI 1', mask: '••••1234', fingerprint: fingerprintOf('sk-secret-value-1234'),
        enabled: true, requests: 4, tokens: 900, rateLimits: 1, failures: 0,
      }],
    });

    const loaded = await new FleetStore(dir).loadTasks();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].turns[0].text).toBe('Reply');
    expect(loaded[0].checkpoint).toBe('Done: parsed logs.');

    const pool = await store.loadPool();
    expect(pool?.concurrency).toBe(12);
    expect(pool?.keys[0].requests).toBe(4);

    const raw = await readFile(join(dir, 'fleet', 'pool.json'), 'utf8');
    expect(raw).not.toContain('sk-secret-value');
  });

  it('resumes tasks that were running when Pagoda closed, but keeps queued ones paused', async () => {
    const store = new FleetStore(dir);
    await store.saveTask(task({ status: 'running', health: 'stalled' }));
    const [loaded] = await new FleetStore(dir).loadTasks();
    expect(loaded.status).toBe('queued');
    expect(loaded.healthNote).toMatch(/continuing/i);
    await new FleetStore(dir).saveTask(task({ status: 'queued' }));
    const [kept] = await new FleetStore(dir).loadTasks();
    expect(kept.status).toBe('paused');
  });

  it('restores the actual on-disk checkpoint taken before execution without replaying the approval', async () => {
    const store = new FleetStore(dir);
    const waiting = task({ status: 'needs-attention', workspace: dir, workspaceId: '12:34', autonomy: 'auto', browse: 'allow',
      approval: { kind: 'edit_file', id: 'review', detail: 'preview', summary: 'Edit', params: {}, requestedAt: 1 } });
    await store.saveTask(waiting);
    let writes = Promise.resolve();
    let count = 0;
    const options = { pool: new KeyPool(), persist: (record: FleetTask) => writes = writes.then(() => store.saveTask(record)),
      runTurn: async () => { count++; return { text: 'Done', tokens: 1 }; } };
    const fleet = new Fleet(options);
    fleet.load([waiting]);
    let loaded: FleetTask[] = [];
    fleet.runApprovedStep(waiting.id, async () => {
      // A second store sees the precise disk state at the action boundary, with no shutdown flush.
      loaded = await new FleetStore(dir).loadTasks();
      return 'Complete';
    });
    await fleet.drain();
    await writes;
    expect(loaded[0]).toMatchObject({ status: 'needs-attention', autonomy: 'review', browse: 'ask', checkpoint: waiting.checkpoint });
    expect(loaded[0].approval).toBeUndefined();
    const restarted = new Fleet(options);
    restarted.load(loaded);
    restarted.tick();
    await restarted.drain();
    expect(count).toBe(0);
    expect(restarted.task(waiting.id)?.healthNote).toContain('interrupted');
    expect((await store.loadTasks())[0].pendingNudge).toContain('Complete');
  });

  it('does not repeat a step across an actual process exit without cleanup', async () => {
    const store = new FleetStore(dir);
    await store.saveTask(task({ status: 'needs-attention', approval: {
      kind: 'edit_file', id: 'review', detail: 'preview', summary: 'Edit', params: {}, requestedAt: 1,
    } }));
    await store.saveTask(task({ id: 'unrelated', provider: 'ollama', status: 'running' }));
    const runner = join(__dirname, 'fixtures', 'run-ts.mjs');
    const exit = spawnSync(process.execPath, [runner, join(__dirname, 'fixtures', 'fleet-quit.ts'), dir],
      { windowsHide: true, timeout: 15_000, stdio: 'ignore' });
    expect(exit.status).toBe(42);
    const calls: string[] = [];
    const restarted = new Fleet({ pool: new KeyPool(), runTurn: async ({ task }) => {
      calls.push(task.id);
      return { text: 'STATUS: DONE', tokens: 1 };
    } });
    restarted.load(await new FleetStore(dir).loadTasks());
    restarted.tick();
    await restarted.drain();
    expect(calls).toEqual(['unrelated']);
    expect(restarted.task('task-1')?.status).toBe('needs-attention');
    expect(restarted.task('task-1')?.approval).toBeUndefined();
    expect(await readFile(join(dir, 'receipt.txt'), 'utf8')).toBe('once');
  }, 20_000);

  it('handles older automatic tasks conservatively while fresh provider-only checkpoints can restart', async () => {
    const store = new FleetStore(dir);
    const automatic = task({ status: 'running', workspace: dir, workspaceId: '12:34', autonomy: 'auto' });
    await store.saveTask(automatic);
    expect((await store.loadTasks())[0]).toMatchObject({ status: 'needs-attention', autonomy: 'review' });
    await store.saveTask({ ...automatic, effectInFlight: false });
    expect((await store.loadTasks())[0]).toMatchObject({ status: 'queued', autonomy: 'auto' });
    // The second text is in tasks that an earlier version saved.
    for (const healthNote of ['Running the step you allowed.', 'Running the approved step.']) {
      await store.saveTask(task({ status: 'running', healthNote }));
      expect((await store.loadTasks())[0].status).toBe('needs-attention');
    }
  });

  it('skips damaged files and keeps the rest of the fleet', async () => {
    const store = new FleetStore(dir);
    await store.saveTask(task({ id: 'good-1' }));
    await mkdir(join(dir, 'fleet', 'tasks'), { recursive: true });
    await writeFile(join(dir, 'fleet', 'tasks', 'broken.json'), '{ not json', 'utf8');
    await writeFile(join(dir, 'fleet', 'tasks', 'notes.txt'), 'ignore me', 'utf8');
    const loaded = await new FleetStore(dir).loadTasks();
    expect(loaded.map(item => item.id)).toEqual(['good-1']);
  });

  it('distinguishes first run and an empty task folder from unavailable history', async () => {
    const store = new FleetStore(dir);
    expect(await store.loadTaskHistory()).toEqual({ tasks: [] });
    const folder = join(dir, 'fleet', 'tasks');
    await mkdir(join(dir, 'fleet'), { recursive: true });
    // A regular file at this location makes the folder unreadable on every OS.
    await writeFile(folder, 'not a directory', 'utf8');
    expect(await store.loadTaskHistory()).toEqual({ tasks: [], warning: { kind: 'unavailable' } });
    expect(await readFile(folder, 'utf8')).toBe('not a directory');
    await rm(folder);
    await mkdir(folder);
    expect(await store.loadTaskHistory()).toEqual({ tasks: [] });
  });

  it('counts failed records without leaking their paths or changing their bytes', async () => {
    const store = new FleetStore(dir);
    await store.saveTask(task({ id: 'good-1', status: 'done' }));
    const folder = join(dir, 'fleet', 'tasks');
    const truncated = join(folder, 'damaged-sample.json');
    const invalid = join(folder, 'incomplete-sample.json');
    await writeFile(truncated, '{', 'utf8');
    await writeFile(invalid, '{}', 'utf8');
    await writeFile(join(folder, 'ignore.txt'), 'ignored', 'utf8');
    const history = await store.loadTaskHistory();
    expect(history.tasks.map(item => item.id)).toEqual(['good-1']);
    expect(history.warning).toEqual({ kind: 'skipped', count: 2 });
    expect(await readFile(truncated, 'utf8')).toBe('{');
    expect(await readFile(invalid, 'utf8')).toBe('{}');
    await store.deleteTask('good-1');
    expect(await store.loadTaskHistory()).toEqual({ tasks: [], warning: { kind: 'skipped', count: 2 } });
  });

  it('deletes a task file and refuses unsafe ids', async () => {
    const store = new FleetStore(dir);
    await store.saveTask(task({ id: 'to-delete' }));
    await store.deleteTask('../../escape');
    await store.deleteTask('to-delete');
    expect(await readdir(join(dir, 'fleet', 'tasks'))).toEqual([]);
  });

  it('ignores a pool file with the wrong shape', async () => {
    await mkdir(join(dir, 'fleet'), { recursive: true });
    await writeFile(join(dir, 'fleet', 'pool.json'), JSON.stringify({ keys: [{ id: 'x', provider: 'mystery' }] }), 'utf8');
    const pool = await new FleetStore(dir).loadPool();
    expect(pool?.keys).toEqual([]);
  });
});
