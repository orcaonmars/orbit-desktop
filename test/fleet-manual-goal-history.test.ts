import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { FleetGoalStatus, FleetSnapshot, FleetTask, FleetTaskStatus } from '../src/fleet-types';
import { ManualFleetHistory, ManualFleetHistoryFile } from '../src/main/fleet/manual-goal-history';

vi.mock('node:fs/promises', async importOriginal => {
  const real = await importOriginal<typeof import('node:fs/promises')>();
  return { ...real, rename: vi.fn(real.rename), readdir: vi.fn(real.readdir) };
});

const job = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const secondJob = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const first = '11111111-1111-4111-8111-111111111111';
const second = '22222222-2222-4222-8222-222222222222';
const impostor = '33333333-3333-4333-8333-333333333333';
const time = 1700000000000;
let profile: string;
const snapshot = (tasks: FleetTask[] = [], state: FleetGoalStatus['state'] = 'running', run = job): FleetSnapshot => ({
  now: time, concurrency: 2, keys: [], totals: {} as FleetSnapshot['totals'],
  goalRun: { id: run, total: 2, state, goal: 'private plan text', copies: '/private/copies' }, tasks,
});
const task = (number: number, status: FleetTaskStatus, run = job, id = number === 1 ? first : second): FleetTask => ({
  id, group: { id: run, number, total: 2, scope: 'private-folder', source: '/private/project', commit: 'private-commit' }, status,
  workspace: '/private/project', goal: 'private task prompt', title: 'private title', model: 'private model',
  spendCapMicros: 1742, approval: { id: 'private approval', detail: 'private operation' },
} as FleetTask);
const started = async () => job;
const deferred = <T,>() => {
  let release!: (value: T) => void;
  const promise = new Promise<T>(resolve => { release = resolve; });
  return { promise, release };
};

beforeEach(async () => { profile = await mkdtemp(join(tmpdir(), 'orbit-manual-record-')); });
afterEach(async () => { await rm(profile, { recursive: true, force: true, maxRetries: 5 }); });

it('does not observe or write an opted-out or refused Start', async () => {
  const history = new ManualFleetHistory(new ManualFleetHistoryFile(profile), () => time);
  const sample = vi.fn(() => snapshot());
  expect(await history.start(started, false, sample)).toBe(job);
  expect(await history.start(started, 'true', sample)).toBe(job);
  await expect(history.start(async () => { throw new Error('Start refused'); }, true, sample)).rejects.toThrow('Start refused');
  expect(sample).not.toHaveBeenCalled();
  expect(await history.latest()).toEqual({ state: 'empty' });
  expect(await readdir(profile)).toEqual([]);
});

it('persists only IDs, order, timestamps and statuses for the exact successful manual Start', async () => {
  const history = new ManualFleetHistory(new ManualFleetHistoryFile(profile), () => time);
  expect(await history.start(started, true, () => snapshot([task(1, 'queued')]))).toBe(job);
  expect(await history.latest()).toEqual({ state: 'running', startedAt: time, updatedAt: time,
    events: [{ at: time, number: 1, status: 'queued' }] });
  const file = await readFile(join(profile, 'fleet-manual-record.json'), 'utf8');
  expect(JSON.parse(file)).toEqual({ version: 1, run: job, total: 2, state: 'running', startedAt: time, updatedAt: time,
    events: [{ at: time, number: 1, task: first, status: 'queued' }] });
  for (const sensitive of ['/private', 'private plan', 'private task', 'private model', 'private approval', '1742']) {
    expect(file).not.toContain(sensitive);
  }
});

it('ignores wrong groups and ordinal collisions, survives reorder, and does not report a worker start', async () => {
  let now = time;
  const history = new ManualFleetHistory(new ManualFleetHistoryFile(profile), () => now);
  await history.start(started, true, () => snapshot([task(1, 'queued'), task(2, 'running')]));
  now++;
  history.observe(() => snapshot([task(1, 'done', secondJob)], 'complete', secondJob));
  history.observe(() => snapshot([task(2, 'needs-attention'), task(1, 'done', job, impostor), task(1, 'done')]));
  now++;
  history.observe(() => snapshot([task(2, 'queued', job, first), task(1, 'done')]));
  history.observe(() => snapshot([task(2, 'needs-attention'), task(1, 'done')]));
  expect(await history.latest()).toMatchObject({ state: 'running', events: [
    { number: 1, status: 'queued', at: time },
    { number: 2, status: 'needs-attention', at: time + 1 },
    { number: 1, status: 'done', at: time + 2 },
  ] });
});

it('waits for host cancellation and never overwrites the terminal record with late snapshots', async () => {
  const history = new ManualFleetHistory(new ManualFleetHistoryFile(profile), () => time);
  await history.start(started, true, () => snapshot([task(1, 'queued')]));
  history.observe(() => snapshot([task(1, 'stopped')]));
  expect(await history.latest()).toMatchObject({ state: 'running', events: [{ status: 'queued' }, { status: 'stopped' }] });
  history.observe(() => snapshot([task(1, 'stopped')], 'stopped'));
  const late = vi.fn(() => snapshot([task(1, 'done')], 'complete'));
  history.observe(late);
  expect(late).not.toHaveBeenCalled();
  expect(await history.latest()).toMatchObject({ state: 'stopped', events: [{ status: 'queued' }, { status: 'stopped' }] });
});

it('preserves a host-attested terminal result across wall-clock rollback', async () => {
  let now = time;
  const disk = new ManualFleetHistoryFile(profile);
  const history = new ManualFleetHistory(disk, () => now);
  await history.start(started, true, () => snapshot([task(1, 'queued')]));
  now += 25;
  history.observe(() => snapshot([task(1, 'needs-attention')]));
  now -= 100;
  history.observe(() => snapshot([task(1, 'done')], 'complete'));
  const view = await history.latest();
  expect(view).toMatchObject({ state: 'complete', updatedAt: time + 25, events: [
    { status: 'queued', at: time }, { status: 'needs-attention', at: time + 25 }, { status: 'done', at: time + 25 },
  ] });
  expect(await new ManualFleetHistory(disk, () => now).latest()).toEqual(view);
});

it('recovers a durable nonterminal record as unknown and does not reattach or replay', async () => {
  const disk = new ManualFleetHistoryFile(profile);
  const running = new ManualFleetHistory(disk, () => time);
  await running.start(started, true, () => snapshot([task(1, 'done'), task(2, 'running')]));
  const previous = await running.latest();
  expect(previous).toMatchObject({ state: 'running', events: [{ number: 1, status: 'done' }] });
  const bytes = await disk.read();
  const reopened = new ManualFleetHistory(new ManualFleetHistoryFile(profile), () => time + 1000);
  expect(await reopened.latest()).toEqual({ ...previous, state: 'interrupted' });
  const late = vi.fn(() => snapshot([task(2, 'done')], 'complete'));
  reopened.observe(late);
  expect(late).not.toHaveBeenCalled();
  expect(await disk.read()).toEqual(bytes);
});

it('serializes Delete after an in-flight save and rejects queued or late updates before the next explicit opt-in', async () => {
  const disk = new ManualFleetHistoryFile(profile);
  const entered = deferred<void>(), finish = deferred<void>();
  const write = vi.fn(disk.write.bind(disk)).mockImplementationOnce(async record => {
    entered.release();
    await finish.promise;
    await disk.write(record);
  });
  const history = new ManualFleetHistory({ read: disk.read.bind(disk), write, remove: disk.remove.bind(disk) }, () => time);
  await history.start(started, true, () => snapshot([task(1, 'queued')]));
  await entered.promise;
  history.observe(() => snapshot([task(1, 'done')]));
  const deleting = history.remove();
  const stale = vi.fn(() => snapshot([task(1, 'done')], 'complete'));
  history.observe(stale);
  finish.release();
  await deleting;
  expect(write).toHaveBeenCalledTimes(1);
  expect(stale).not.toHaveBeenCalled();
  expect(await history.latest()).toEqual({ state: 'empty' });
  expect(await readdir(profile)).toEqual([]);

  await history.start(async () => secondJob, true, () => snapshot([task(2, 'queued', secondJob)], 'running', secondJob));
  history.observe(() => snapshot([task(1, 'done')], 'complete'));
  expect(await history.latest()).toMatchObject({ state: 'running', events: [{ number: 2, status: 'queued' }] });
  expect((await disk.read())?.run).toBe(secondJob);
});

it('does not re-arm after Delete when a prior opt-in Start is still awaiting its result', async () => {
  const disk = new ManualFleetHistoryFile(profile);
  const history = new ManualFleetHistory(disk, () => time);
  const check = deferred<string>();
  const sample = vi.fn(() => snapshot());
  const inFlight = history.start(() => check.promise, true, sample);
  await history.remove();
  check.release(job);
  await expect(inFlight).resolves.toBe(job);
  expect(sample).not.toHaveBeenCalled();
  expect(await history.latest()).toEqual({ state: 'empty' });
});

it('does not turn an observation failure into a failed Start or display a foreign run', async () => {
  const disk = new ManualFleetHistoryFile(profile);
  const broken = new ManualFleetHistory({ read: disk.read.bind(disk),
    write: async () => { throw new Error('disk failure'); }, remove: disk.remove.bind(disk) }, () => time);
  await expect(broken.start(started, true, () => snapshot())).resolves.toBe(job);
  expect(await broken.latest()).toEqual({ state: 'unavailable' });
  const other = new ManualFleetHistory(disk, () => time);
  await expect(other.start(started, true, () => snapshot([], 'running', secondJob))).resolves.toBe(job);
  expect(await other.latest()).toEqual({ state: 'unavailable' });
  expect(await readdir(profile)).toEqual([]);
});

it('replaces valid abandoned staging and the last run, without deleting unrelated profile files', async () => {
  const disk = new ManualFleetHistoryFile(profile);
  const recorder = new ManualFleetHistory(disk, () => time);
  await recorder.start(started, true, () => snapshot([task(1, 'done')], 'complete'));
  await recorder.latest();
  const filename = 'fleet-manual-record.json';
  const orphan = filename + '.abcd1234-abcd-4abc-8abc-abcdefabcdef.tmp';
  const directory = filename + '.abcd1234-abcd-4abc-9abc-abcdefabcdef.tmp';
  const unrelated = filename + '.other.tmp';
  await writeFile(join(profile, orphan), await readFile(join(profile, filename)));
  await mkdir(join(profile, directory));
  await writeFile(join(profile, unrelated), 'keep');

  const restarted = new ManualFleetHistory(new ManualFleetHistoryFile(profile), () => time + 100);
  await restarted.start(async () => secondJob, true, () => snapshot([task(2, 'queued', secondJob)], 'running', secondJob));
  expect(await restarted.latest()).toMatchObject({ state: 'running', events: [{ number: 2, status: 'queued' }] });
  expect((await disk.read())?.run).toBe(secondJob);
  expect((await readdir(profile)).sort()).toEqual([filename, directory, unrelated]);
  expect(await readFile(join(profile, unrelated), 'utf8')).toBe('keep');
});

it('keeps a file object’s active staging safe from a concurrent replacement in the same profile', async () => {
  const firstWriter = new ManualFleetHistoryFile(profile);
  const secondWriter = new ManualFleetHistoryFile(profile);
  const entered = deferred<string>(), finish = deferred<void>();
  const realRename = vi.mocked(rename).getMockImplementation()!;
  vi.mocked(rename).mockImplementationOnce(async (source, target) => {
    entered.release(basename(String(source)));
    await finish.promise;
    await realRename(source, target);
  });
  const file = { version: 1 as const, run: job, total: 2, state: 'running' as const,
    startedAt: time, updatedAt: time, events: [] };
  const firstWrite = firstWriter.write(file);
  const staged = await entered.promise;
  vi.mocked(readdir).mockClear();
  const secondWrite = secondWriter.write({ ...file, run: secondJob });
  try {
    await new Promise(resolve => setImmediate(resolve));
    // The second writer must not reach its cleanup while the first is between sync and rename.
    expect(vi.mocked(readdir)).not.toHaveBeenCalled();
    expect(await readdir(profile)).toEqual([staged]);
  } finally {
    finish.release();
    await Promise.all([firstWrite, secondWrite]);
  }
  expect((await secondWriter.read())?.run).toBe(secondJob);
  expect(await readdir(profile)).toEqual(['fleet-manual-record.json']);
});

it('admits a clipped, complete history when an earlier completion is no longer in the display tail', async () => {
  let now = time;
  const disk = new ManualFleetHistoryFile(profile);
  const history = new ManualFleetHistory(disk, () => now);
  await history.start(started, true, () => snapshot([task(1, 'done')]));
  for (let i = 0; i < 40; i++) {
    now++;
    history.observe(() => snapshot([task(1, 'done'), task(2, i % 2 ? 'queued' : 'needs-attention')]));
  }
  now++;
  history.observe(() => snapshot([task(1, 'done'), task(2, 'done')], 'complete'));
  // Reopen a committed tail; a crash before the atomic write would not expose a result.
  expect((await history.latest()).state).toBe('complete');
  const fresh = new ManualFleetHistory(disk, () => now);
  const view = await fresh.latest();
  expect(view.state).toBe('complete');
  expect('events' in view && view.events.length).toBe(32);
  expect('events' in view && view.events.every(event => event.number === 2)).toBe(true);
});

it('does not display a corrupt history with duplicate transitions or activity after a terminal worker result', async () => {
  const disk = new ManualFleetHistoryFile(profile);
  const history = new ManualFleetHistory(disk, () => time);
  const path = join(profile, 'fleet-manual-record.json');
  const earlier = { at: time, number: 1, task: first };
  const valid = { version: 1, run: job, total: 2, state: 'running', startedAt: time, updatedAt: time + 1 };
  for (const [firstStatus, secondStatus] of [['done', 'queued'], ['stopped', 'needs-attention'],
    ['done', 'done'], ['queued', 'queued']]) {
    await writeFile(path, JSON.stringify({ ...valid, events: [
      { ...earlier, status: firstStatus }, { ...earlier, at: time + 1, status: secondStatus },
    ] }));
    expect(await history.latest()).toEqual({ state: 'unavailable' });
  }
});

it('bounds recent events and removes exact staging residue without removing unrelated profile files', async () => {
  let now = time;
  const history = new ManualFleetHistory(new ManualFleetHistoryFile(profile), () => now);
  await history.start(started, true, () => snapshot());
  for (let i = 0; i < 70; i++) {
    now++;
    history.observe(() => snapshot([task(1, i % 2 ? 'queued' : 'needs-attention')]));
  }
  const record = await history.latest();
  expect(record).toMatchObject({ updatedAt: now });
  expect('events' in record && record.events.length).toBe(32);
  const path = join(profile, 'fleet-manual-record.json');
  const exactStage = path + '.abcd1234-abcd-4abc-8abc-abcdefabcdef.tmp';
  await writeFile(exactStage, await readFile(path));
  await writeFile(path + '.other.tmp', 'unrelated');
  await history.remove();
  expect(await readdir(profile)).toEqual(['fleet-manual-record.json.other.tmp']);
});
