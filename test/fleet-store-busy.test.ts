import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/** How often replacing a file fails, and why, like a virus scanner that has it open. */
const busy = vi.hoisted(() => ({ times: 0, code: 'EPERM', tried: 0 }));
vi.mock('node:fs/promises', async original => {
  const real = await original<typeof import('node:fs/promises')>();
  return { ...real, rename: async (from: string, to: string) => {
    busy.tried++;
    if (busy.times-- > 0) throw Object.assign(new Error(busy.code), { code: busy.code });
    return real.rename(from, to);
  } };
});
import { FleetStore } from '../src/main/fleet/store';

let directory: string, store: FleetStore;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'orbit-fleet-store-'));
  store = new FleetStore(directory);
  Object.assign(busy, { times: 0, code: 'EPERM', tried: 0 });
});
afterEach(() => rm(directory, { recursive: true, force: true }));
const goal = () => readFile(join(directory, 'fleet', 'active-goal'), 'utf8');

it.each(['EPERM', 'EACCES', 'EBUSY'])('saves once another program lets go of the file (%s)', async code => {
  await store.markGoal('one');
  Object.assign(busy, { times: 3, code });
  await store.markGoal('two');
  expect(await goal()).toBe('two');
});

it('reports a file that stays held, keeps the last save and leaves nothing behind', async () => {
  await store.markGoal('one');
  busy.times = Infinity;
  await expect(store.markGoal('two')).rejects.toThrow('EPERM');
  expect(await goal()).toBe('one');
  expect(await readdir(join(directory, 'fleet'))).toEqual(['active-goal']);
});

it('does not repeat a save that can never work', async () => {
  Object.assign(busy, { times: 1, code: 'ENOSPC' });
  await expect(store.markGoal('one')).rejects.toThrow('ENOSPC');
  expect(busy.tried).toBe(1);
});
