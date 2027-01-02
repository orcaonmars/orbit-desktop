import { mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaultData, Storage } from '../src/main/storage';
import type { AppData } from '../src/shared';

vi.mock('electron', () => ({ safeStorage: {} }));

let directory: string;
beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'orbit-saves-')); });
afterEach(async () => { await rm(directory, { recursive: true, force: true }); });

const named = (name: string): AppData => ({ ...defaultData(), personal: { name, about: '', reply: '' } } as AppData);
const onDisk = async () => JSON.parse(await readFile(join(directory, 'orbit-v1.json'), 'utf8')).personal.name as string;
function counted(move = rename) {
  const moves = vi.fn(move);
  return { moves, storage: new Storage(directory, { read: readFile, writeExclusive: vi.fn(), rename: moves, pause: async () => undefined }) };
}

it('writes 50 rapid saves at most twice and ends with the last state', async () => {
  const { moves, storage } = counted();
  await Promise.all(Array.from({ length: 50 }, (_, index) => storage.write(named('Save ' + index))));
  expect(moves.mock.calls.length).toBeLessThanOrEqual(2);
  expect(await onDisk()).toBe('Save 49');
});

it('turns the data into text when the waiting save begins, so later changes are in it', async () => {
  const { moves, storage } = counted();
  const state = named('First');
  const first = storage.write(state), second = storage.write(state);
  state.personal!.name = 'Changed while waiting';
  await first;
  await second;
  expect(moves).toHaveBeenCalledTimes(2);
  expect(await onDisk()).toBe('Changed while waiting');
});

it('starts a save that waits for nobody at once', async () => {
  const { storage } = counted();
  const began = performance.now();
  for (let index = 0; index < 4; index++) await storage.write(named('Step ' + index));
  expect(await onDisk()).toBe('Step 3');
  // Four pauses of 300 ms would be 1200 ms. Half of that leaves room for a slow disk.
  expect(performance.now() - began).toBeLessThan(600);
});

it('does not wait out the pause when Pagoda closes', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    const { storage } = counted();
    void storage.write(named('Running'));
    const waiting = storage.write(named('Last words'));
    await storage.flush();
    await waiting;
    expect(await onDisk()).toBe('Last words');
  } finally { vi.useRealTimers(); }
});

it('tells every caller that shared a failed save, and saves again with the next change', async () => {
  let full = false;
  const { storage } = counted(async (from, to) => { if (full) throw { code: 'ENOSPC' }; await rename(from, to); });
  const first = storage.write(named('Kept'));
  const shared = [storage.write(named('Lost')), storage.write(named('Lost too'))];
  await first;
  full = true;
  for (const result of await Promise.allSettled(shared)) expect(result).toMatchObject({ status: 'rejected', reason: { name: 'SaveError' } });
  expect(await onDisk()).toBe('Kept');
  full = false;
  await storage.write(named('Saved after all'));
  expect(await onDisk()).toBe('Saved after all');
});
