import { randomBytes } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { mainProfile, profileLimits, type Profile, type ProfileList } from '../shared';

const pattern = /^[a-f0-9]{16}$/;
const known = (id: unknown): id is string => typeof id === 'string' && pattern.test(id);
/** A link could lead the keys and chats of one profile into another folder, so only a real folder counts. */
function realFolder(path: string) {
  try { return lstatSync(path).isDirectory(); } catch { return false; }
}

/**
 * Each profile is a whole Pagoda data folder of its own: keys, chats, settings, phones and Fleet work.
 * The main profile is the folder Pagoda always used. The others are in its `profiles` folder.
 * One run of Pagoda opens one profile, so switching restarts the app and nothing of the old profile stays in memory.
 */
export class Profiles {
  /** The profile this run uses. */
  readonly current: string;
  constructor(private readonly base: string) {
    let saved: unknown;
    try { saved = readFileSync(this.#choice, 'utf8').trim(); } catch { /* No choice yet: the main profile. */ }
    this.current = known(saved) && realFolder(this.folder(saved)) ? saved : mainProfile;
  }
  get #choice() { return join(this.base, 'active-profile'); }

  folder(id = this.current): string {
    if (id === mainProfile) return this.base;
    if (!known(id)) throw new Error('This profile is no longer available.');
    return join(this.base, 'profiles', id);
  }

  async list(): Promise<ProfileList> {
    const ids = await readdir(join(this.base, 'profiles')).catch(() => [] as string[]);
    const found = await Promise.all(ids.filter(id => known(id) && realFolder(this.folder(id))).map(async (id): Promise<Profile> => {
      // A damaged name must not hide the chats behind it.
      const name = await readFile(join(this.folder(id), 'profile-name'), 'utf8').catch(() => '');
      return { id, name: name.trim().slice(0, profileLimits.name) || id.slice(0, 4) };
    }));
    return { current: this.current, profiles: [{ id: mainProfile, name: '' }, ...found.sort((a, b) => a.name.localeCompare(b.name))] };
  }

  async create(input: unknown): Promise<Profile> {
    const { profiles } = await this.list();
    if (profiles.length >= profileLimits.count) throw new Error('You can have up to 10 profiles.');
    const name = this.#name(input, profiles), id = randomBytes(8).toString('hex');
    await mkdir(this.folder(id), { recursive: true });
    await this.#write(join(this.folder(id), 'profile-name'), name);
    return { id, name };
  }

  async rename(id: unknown, input: unknown): Promise<ProfileList> {
    const { profiles } = await this.list(), profile = this.#other(id, profiles);
    await this.#write(join(this.folder(profile.id), 'profile-name'), this.#name(input, profiles.filter(item => item !== profile)));
    return this.list();
  }

  /** The profile the next start opens. */
  async choose(id: unknown): Promise<void> {
    const profile = (await this.list()).profiles.find(item => item.id === id);
    if (!profile) throw new Error('This profile is no longer available.');
    await this.#write(this.#choice, profile.id);
  }

  /** The profile to delete. Never the main one, which holds the others, and never the open one. */
  async removable(id: unknown): Promise<Profile> {
    const profile = this.#other(id, (await this.list()).profiles);
    if (profile.id === this.current) throw new Error('Open another profile before deleting this one.');
    return profile;
  }

  #other(id: unknown, profiles: Profile[]): Profile {
    const profile = profiles.find(item => item.id === id && item.id !== mainProfile);
    if (!profile) throw new Error('This profile is no longer available.');
    return profile;
  }

  #name(input: unknown, others: Profile[]): string {
    const name = typeof input === 'string' ? input.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim() : '';
    if (!name || name.length > profileLimits.name) throw new Error('Enter a profile name of up to 40 characters.');
    if (others.some(item => item.name.toLowerCase() === name.toLowerCase())) throw new Error('Another profile already has this name.');
    return name;
  }

  async #write(path: string, text: string) {
    await writeFile(path + '.tmp', text, { encoding: 'utf8', mode: 0o600, flush: true });
    await rename(path + '.tmp', path);
  }
}
