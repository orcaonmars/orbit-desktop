import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { Profiles } from '../src/main/profiles';
import { profileProblems } from '../src/ui/profiles';

let base: string;
beforeEach(async () => { base = await mkdtemp(join(tmpdir(), 'orbit-profiles-')); });
afterEach(() => rm(base, { recursive: true, force: true }));
const start = () => new Profiles(base);

it('keeps using the folder Pagoda always used until another profile is chosen', async () => {
  const profiles = start();
  expect(profiles.folder()).toBe(base);
  expect(await profiles.list()).toEqual({ current: 'main', profiles: [{ id: 'main', name: '' }] });
  expect(await readdir(base)).toEqual([]);
});

it('gives each profile a folder of its own, and changes only at the next start', async () => {
  const first = start(), work = await first.create('  Work  '), home = await first.create('Home');
  expect(new Set([first.folder(), first.folder(work.id), first.folder(home.id)]).size).toBe(3);
  await first.choose(work.id);
  expect(first.folder()).toBe(base);
  const second = start();
  expect(second.folder()).toBe(join(base, 'profiles', work.id));
  expect(await second.list()).toEqual({ current: work.id, profiles: [{ id: 'main', name: '' }, home, work] });
  await second.choose('main');
  expect(start().folder()).toBe(base);
});

it('never lets data of one profile reach another', async () => {
  const profiles = start(), work = await profiles.create('Work');
  await writeFile(join(profiles.folder(), 'orbit-data.json'), 'main chats');
  await profiles.choose(work.id);
  const next = start();
  expect(await readdir(next.folder())).toEqual(['profile-name']);
  await writeFile(join(next.folder(), 'orbit-data.json'), 'work chats');
  await next.choose('main');
  expect(await readFile(join(start().folder(), 'orbit-data.json'), 'utf8')).toBe('main chats');
});

it('starts the main profile when the choice is damaged, gone or a link', async () => {
  const profiles = start(), work = await profiles.create('Work');
  for (const text of ['', '../../elsewhere', 'main', '0'.repeat(16), work.id + '/..']) {
    await writeFile(join(base, 'active-profile'), text);
    expect(start().current).toBe('main');
  }
  const linked = 'a'.repeat(16), elsewhere = join(base, 'elsewhere');
  await mkdir(elsewhere);
  await symlink(elsewhere, join(base, 'profiles', linked), 'junction');
  await writeFile(join(base, 'active-profile'), linked);
  expect(start().current).toBe('main');
  expect((await start().list()).profiles).toHaveLength(2);
});

it('checks names, and shows a profile whose name is lost', async () => {
  const profiles = start(), work = await profiles.create('Work');
  for (const name of ['', '   ', 'x'.repeat(41), 7, undefined]) await expect(profiles.create(name)).rejects.toThrow('up to 40');
  await expect(profiles.create('work')).rejects.toThrow('already');
  expect((await profiles.rename(work.id, 'WORK')).profiles[1].name).toBe('WORK');
  await expect(profiles.rename('main', 'Mine')).rejects.toThrow('no longer');
  await rm(join(profiles.folder(work.id), 'profile-name'));
  expect((await profiles.list()).profiles[1]).toEqual({ id: work.id, name: work.id.slice(0, 4) });
  for (let count = 2; count < 10; count++) await profiles.create('Profile ' + count);
  await expect(profiles.create('One more')).rejects.toThrow('up to 10');
});

it('translates every refusal', async () => {
  const source = await readFile(new URL('../src/main/profiles.ts', import.meta.url), 'utf8');
  const refusals = [...source.matchAll(/new Error\('([^']+)'\)/g)].map(match => match[1]);
  expect([...new Set(refusals)].sort()).toEqual([...profileProblems].sort());
});

it('offers only other profiles for deletion', async () => {
  const profiles = start(), work = await profiles.create('Work');
  expect(await profiles.removable(work.id)).toEqual(work);
  for (const id of ['main', '..', '', undefined]) await expect(profiles.removable(id)).rejects.toThrow('no longer');
  await profiles.choose(work.id);
  await expect(start().removable(work.id)).rejects.toThrow('Open another');
});
