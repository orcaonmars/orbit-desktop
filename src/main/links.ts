import { lstat, open, readdir, readlink, realpath, rm } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

/**
 * Links in a folder that Pagoda made for a task. Links that stay in the folder are ordinary, and package tools make many. Pagoda never
 * reads, saves or deletes through one that leads out. "Link" means a symbolic link or a Windows junction. Git takes a junction for a plain folder.
 */
export const outsideLink = (path: string) => 'Pagoda stopped at a link that leads out of this task’s copy: ' + path;

const code = (error: unknown) => (error as NodeJS.ErrnoException).code;

/** Both are real paths. `relative` ignores case where Windows does. */
function within(root: string, place: string) {
  const path = relative(root, place);
  return path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path);
}

/** Where the folder itself is, without following it: a link in its place leads out of it. */
const placeOf = async (root: string) => join(await realpath(dirname(resolve(root))), basename(resolve(root)));

/** Whether the folder is still really where it was made, and not a link to another place. */
export async function inPlace(root: string) {
  return !relative(await placeOf(root), await realpath(root));
}

/** Where a path leads, also when nothing is there yet. */
async function target(path: string, links = 40): Promise<string> {
  try { return await realpath(path); } catch (error) { if (code(error) !== 'ENOENT' || dirname(path) === path) throw error; }
  const place = join(await target(dirname(path), links), basename(path));
  const next = await readlink(place).catch(() => undefined);
  if (next === undefined) return place;
  if (!links) throw new Error('Too many links.');
  return target(resolve(dirname(place), next), links - 1);
}

/** A link that can't be followed counts as leading out. */
const leadsOut = (root: string, link: string) => target(link).then(place => !within(root, place), () => true);

/** The first link on the way to one of these paths, or at its end, that leads out of the folder. Paths use forward slashes. */
export async function linkOnTheWay(root: string, paths: string[]): Promise<string | undefined> {
  const base = await placeOf(root), seen = new Set<string>();
  for (const path of paths) {
    const parts = path.split('/').filter(Boolean);
    for (let count = 1; count <= parts.length; count++) {
      const part = parts.slice(0, count).join('/');
      if (seen.has(part)) continue;
      const place = join(base, part);
      const info = await lstat(place).catch(error => { if (code(error) === 'ENOENT' || code(error) === 'ENOTDIR') return undefined; throw error; });
      if (!info) break;
      if (info.isSymbolicLink() && await leadsOut(base, place)) return part;
      seen.add(part);
    }
  }
}

/** The first link anywhere in the folder that leads out of it. */
export async function linkInside(root: string): Promise<string | undefined> {
  const base = await placeOf(root);
  const visit = async (folder: string): Promise<string | undefined> => {
    for (const entry of await readdir(join(base, folder), { withFileTypes: true })) {
      const path = folder ? folder + '/' + entry.name : entry.name;
      const found = entry.isSymbolicLink() ? await leadsOut(base, join(base, path)) && path : entry.isDirectory() && await visit(path);
      if (found) return found;
    }
  };
  return visit('');
}

/**
 * A file's bytes, or nothing when the file that was opened isn't really in the folder. This is checked after opening, so a link that
 * was put there a moment before is noticed too.
 */
export async function readInside(root: string, path: string): Promise<Buffer | undefined> {
  const base = await placeOf(root), place = join(base, path);
  const handle = await open(place, 'r');
  try {
    const opened = await handle.stat({ bigint: true });
    const real = await realpath(place);
    const found = await lstat(real, { bigint: true });
    if (!opened.isFile() || !within(base, real) || opened.dev !== found.dev || opened.ino !== found.ino) return;
    return await handle.readFile();
  } finally { await handle.close(); }
}

/** Deletes a folder with everything in it. A link in it, or in its place, goes itself, never what it leads to. Git on Windows can leave a copy with a junction in it behind. */
export const removeFolder = (root: string) => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
