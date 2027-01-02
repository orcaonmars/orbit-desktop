import { mkdir, mkdtemp, readFile, readdir, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { classifyStatus, fingerprintOf, parseKeyLines, retryAfterMs } from '../src/main/fleet/keys';
import { autonomyOf, fleetToolRules, fleetTools } from '../src/main/fleet/steps';
import { FleetStore, sanitizeTask } from '../src/main/fleet/store';

const base = { id: 'task-1', provider: 'openai', status: 'paused', createdAt: 1, updatedAt: 1, lastActivity: 1 };
const digest = 'a'.repeat(64);

describe('sanitizeTask', () => {
  it.each([null, 'task', [], { ...base, id: '../escape' }, { ...base, id: 'x'.repeat(65) }, { ...base, provider: 'mystery' }])(
    'refuses a task without a safe id or a known provider %#', value => {
      expect(sanitizeTask(value)).toBeUndefined();
    });

  it('fills defaults for a minimal old task', () => {
    const task = sanitizeTask({ id: 'old', provider: 'any' })!;
    expect(task).toMatchObject({ id: 'old', title: 'Untitled task', goal: '', model: '', autonomy: 'review', maxTurns: 40,
      status: 'paused', health: 'healthy', turns: [], interventions: 0, createdAt: 0 });
    expect(task).not.toHaveProperty('workspace');
    expect(task).not.toHaveProperty('approval');
  });

  it('only keeps automatic mode with a valid workspace identity', () => {
    expect(sanitizeTask({ ...base, autonomy: 'auto' })?.autonomy).toBe('review');
    expect(sanitizeTask({ ...base, autonomy: 'auto', workspaceId: 'abc' })?.autonomy).toBe('review');
    const task = sanitizeTask({ ...base, autonomy: 'auto', workspaceId: '12:34', workspace: 'folder' });
    expect(task?.autonomy).toBe('auto');
    expect(task?.workspaceId).toBe('12:34');
  });

  it('bounds the turn limit between 1 and 200', () => {
    expect(sanitizeTask({ ...base, maxTurns: 0 })?.maxTurns).toBe(40);
    expect(sanitizeTask({ ...base, maxTurns: 1 })?.maxTurns).toBe(1);
    expect(sanitizeTask({ ...base, maxTurns: 5000 })?.maxTurns).toBe(200);
    expect(sanitizeTask({ ...base, maxTurns: -3 })?.maxTurns).toBe(40);
  });

  it('cuts long text fields and unknown status and health values', () => {
    const task = sanitizeTask({ ...base, title: 't'.repeat(500), goal: 'g'.repeat(9000), status: 'exploded', health: 'great', healthNote: 'n'.repeat(400) })!;
    expect(task.title).toHaveLength(120);
    expect(task.goal).toHaveLength(8000);
    expect(task.status).toBe('paused');
    expect(task.health).toBe('healthy');
    expect(task.healthNote).toHaveLength(300);
  });

  it('keeps finished and stopped tasks as they were', () => {
    expect(sanitizeTask({ ...base, status: 'done', healthNote: 'All good' })).toMatchObject({ status: 'done', healthNote: 'All good' });
    expect(sanitizeTask({ ...base, status: 'stopped' })?.status).toBe('stopped');
    expect(sanitizeTask({ ...base, status: 'waiting-key' })).toMatchObject({ status: 'paused', healthNote: 'Paused when Pagoda closed. Resume to continue.' });
  });

  it('drops damaged turns, keeps the newest 200 and treats unknown turn states as done', () => {
    const turns = Array.from({ length: 205 }, (_, index) => ({ index, at: index, status: index === 204 ? 'weird' : 'failed', tokens: -5 }));
    const task = sanitizeTask({ ...base, turns: [{ index: 1.5, at: 1 }, { index: 1, at: 'now' }, null, ...turns] })!;
    expect(task.turns).toHaveLength(200);
    expect(task.turns[0].index).toBe(5);
    expect(task.turns.at(-1)).toMatchObject({ index: 204, status: 'done', tokens: 0, keyLabel: '', text: '' });
  });

  it('keeps a sound approval and reads only its first eight parameters', () => {
    const params = { path: 'a.txt', line: 3, bad: Infinity, nested: { no: true }, a: '1', b: '2', c: '3', d: '4', e: '5' };
    const task = sanitizeTask({ ...base, approval: { id: 'ap-1', kind: 'edit_file', summary: 'Edit a.txt', detail: 'x', digest, params, requestedAt: 9 } })!;
    expect(task.approval).toMatchObject({ id: 'ap-1', kind: 'edit_file', digest, requestedAt: 9 });
    expect(task.approval?.params).toEqual({ path: 'a.txt', line: 3, a: '1', b: '2', c: '3', d: '4' });
  });

  it('drops an approval with an unknown kind or unsafe id and a digest of the wrong shape', () => {
    expect(sanitizeTask({ ...base, approval: { id: 'ap', kind: 'delete_file', params: {} } })?.approval).toBeUndefined();
    expect(sanitizeTask({ ...base, approval: { id: 'a b', kind: 'write_file', params: {} } })?.approval).toBeUndefined();
    const approval = sanitizeTask({ ...base, approval: { id: 'ap', kind: 'run_command', digest: 'XYZ', params: null } })?.approval;
    expect(approval).toMatchObject({ summary: 'Approval needed', detail: '', params: {}, requestedAt: 0 });
    expect(approval).not.toHaveProperty('digest');
  });

  it('keeps unicode text as written', () => {
    const task = sanitizeTask({ ...base, title: '修复 \u{1F41B}', question: '¿Listo?' })!;
    expect(task.title).toBe('修复 \u{1F41B}');
    expect(task.question).toBe('¿Listo?');
  });
});

describe('fleet store files', () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'orbit-fleet-edge-')); });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  it('returns no tasks before anything was saved and no pool for a missing file', async () => {
    const store = new FleetStore(dir);
    expect(await store.loadTasks()).toEqual([]);
    expect(await store.loadPool()).toBeUndefined();
  });

  it('sets a damaged keys or schedules file aside instead of saving over it', async () => {
    const folder = join(dir, 'fleet');
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'pool.json'), '{"concurrency": 4, "keys": [{"id"');
    await writeFile(join(folder, 'schedules.json'), '{"not": "a list"}');
    const store = new FleetStore(dir);
    expect(await store.loadPool()).toBeUndefined();
    expect(await store.loadSchedules()).toEqual([]);
    await store.savePool({ concurrency: 3, keys: [] });
    await store.saveSchedules([]);
    const aside = (await readdir(folder)).filter(name => name.endsWith('.damaged')).sort();
    expect(aside).toHaveLength(2);
    expect(await readFile(join(folder, aside[0]), 'utf8')).toContain('"concurrency": 4');
    expect(await new FleetStore(dir).loadPool()).toEqual({ concurrency: 3, keys: [] });
  });

  it('never replaces keys or schedules that could not be read', async () => {
    // A folder in the file's place fails to read the way a locked file does, on every system.
    for (const name of ['pool.json', 'schedules.json']) await mkdir(join(dir, 'fleet', name), { recursive: true });
    const store = new FleetStore(dir);
    expect(await store.loadPool()).toBeUndefined();
    expect(await store.loadSchedules()).toEqual([]);
    for (const name of ['pool.json', 'schedules.json']) await rmdir(join(dir, 'fleet', name));
    await writeFile(join(dir, 'fleet', 'pool.json'), '{"concurrency":5,"keys":[]}');
    await writeFile(join(dir, 'fleet', 'schedules.json'), '[]');
    await expect(store.savePool({ concurrency: 8, keys: [] })).rejects.toThrow('left the file alone');
    await expect(store.saveSchedules([])).rejects.toThrow('left the file alone');
    expect(await readFile(join(dir, 'fleet', 'pool.json'), 'utf8')).toContain('"concurrency":5');
  });

  it('loads tasks oldest first and ignores other files', async () => {
    const folder = join(dir, 'fleet', 'tasks');
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'b.json'), JSON.stringify({ ...base, id: 'b', createdAt: 5 }));
    await writeFile(join(folder, 'a.json'), JSON.stringify({ ...base, id: 'a', createdAt: 9 }));
    await writeFile(join(folder, 'c.json'), JSON.stringify({ ...base, id: 'c', createdAt: 1 }));
    await writeFile(join(folder, 'notes.txt'), JSON.stringify({ ...base, id: 'd', createdAt: 0 }));
    expect((await new FleetStore(dir).loadTasks()).map(task => task.id)).toEqual(['c', 'b', 'a']);
  });

  it('leaves no temporary files after saving and overwrites in place', async () => {
    const store = new FleetStore(dir);
    const task = sanitizeTask({ ...base, title: 'First' })!;
    await store.saveTask(task);
    await store.saveTask({ ...task, title: 'Second' });
    expect(await readdir(join(dir, 'fleet', 'tasks'))).toEqual(['task-1.json']);
    expect((await store.loadTasks())[0].title).toBe('Second');
  });

  it('falls back to eight workers and keeps only well-formed keys', async () => {
    await mkdir(join(dir, 'fleet'), { recursive: true });
    const good = { id: 'k1', provider: 'google', label: 'G', mask: '••••1', fingerprint: fingerprintOf('x'), enabled: true };
    await writeFile(join(dir, 'fleet', 'pool.json'), JSON.stringify({ concurrency: 2.5,
      keys: [good, { ...good, id: 'k 2' }, { ...good, id: 'k3', provider: 'other' }, { ...good, id: 'k4', enabled: 'yes' }, null] }));
    const pool = await new FleetStore(dir).loadPool();
    expect(pool?.concurrency).toBe(8);
    expect(pool?.keys.map(key => key.id)).toEqual(['k1']);
  });
});

describe('fleet key helpers', () => {
  it('classifies statuses', () => {
    expect(classifyStatus(401)).toEqual({ kind: 'rejected' });
    expect(classifyStatus(403)).toEqual({ kind: 'rejected' });
    expect(classifyStatus(500)).toEqual({ kind: 'failed' });
    expect(classifyStatus(undefined)).toEqual({ kind: 'failed' });
    expect(classifyStatus(429, '2', 0)).toEqual({ kind: 'rate-limited', retryAfterMs: 2000 });
    expect(classifyStatus(429, null, 0)).toEqual({ kind: 'rate-limited', retryAfterMs: undefined });
  });

  it('treats a past Retry-After date as no wait and trims spaces', () => {
    const now = Date.parse('2026-06-01T00:00:00Z');
    expect(retryAfterMs(new Date(now - 60_000).toUTCString(), now)).toBe(0);
    expect(retryAfterMs('  7  ', now)).toBe(7000);
    expect(retryAfterMs('0', now)).toBe(0);
  });

  it('reads Windows line endings and rejects keys with inner spaces or schemes', () => {
    const fake = ['k', 'e', 'y'].join('') + '-' + '1'.repeat(8);
    const parsed = parseKeyLines(fake + '\r\n' + fake + '\r\nftp://host\r\nhas space\r\n\r\n');
    expect(parsed).toEqual({ keys: [fake], rejected: 2 });
    expect(parseKeyLines('')).toEqual({ keys: [], rejected: 0 });
  });

  it('gives different fingerprints for different keys', () => {
    expect(fingerprintOf('a')).not.toBe(fingerprintOf('b'));
    expect(fingerprintOf('a')).toMatch(/^[a-f0-9]{24}$/);
  });
});

describe('fleet tool settings', () => {
  it('only allows automatic mode for the exact value', () => {
    expect(autonomyOf('auto')).toBe('auto');
    for (const value of ['AUTO', 'review', true, null, undefined, { auto: true }]) expect(autonomyOf(value)).toBe('review');
  });

  it('lists every fleet tool in the rules and offers no delegation', () => {
    for (const tool of fleetTools) expect(fleetToolRules).toContain(tool);
    expect(fleetTools).not.toContain('delegate');
    expect(fleetTools).toContain('finish');
  });
});
