import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaultData, Storage } from '../src/main/storage';
import { accentNames } from '../src/shared';

vi.mock('electron', () => ({ safeStorage: undefined }));

let profile: string;
beforeEach(async () => { profile = await mkdtemp(join(tmpdir(), 'orbit-accent-')); });
afterEach(() => rm(profile, { recursive: true, force: true }));
const file = () => join(profile, 'orbit-v1.json');

it('gives a new install Signal', async () => {
  expect((await new Storage(profile).loadProfile())).toMatchObject({ hadSavedData: false, data: { accent: 'signal' } });
});

it.each(Object.keys(accentNames))('keeps a saved %s through a load, save and load', async accent => {
  await writeFile(file(), JSON.stringify({ ...defaultData(), accent }));
  const storage = new Storage(profile);
  const data = await storage.load();
  expect(data.accent).toBe(accent);
  await storage.write(data);
  expect(JSON.parse(await readFile(file(), 'utf8')).accent).toBe(accent);
  expect((await new Storage(profile).load()).accent).toBe(accent);
});

it('gives Signal to a profile saved before accents existed', async () => {
  const { accent: _none, ...older } = defaultData();
  await writeFile(file(), JSON.stringify({ ...older, firstRun: false }));
  expect((await new Storage(profile).load()).accent).toBe('signal');
});
