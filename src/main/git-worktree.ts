import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';

const nested = () => new Error('This copy contains another Git repository. Use a copy without nested repositories or submodules.');
const invalid = () => new Error('Git cannot verify this separate copy. Check its link to the main project.');

/** A .git pointer alone must never authorize changing permissions on an arbitrary folder. */
async function pointer(file: string, prefix = '') {
  const info = await lstat(file);
  if (!info.isFile() || info.nlink !== 1 || info.size > 32_768) throw invalid();
  const text = (await readFile(file, 'utf8')).replace(/\r?\n$/, '');
  const target = text.slice(prefix.length);
  if (!text.startsWith(prefix) || !target || /[\r\n\0]/.test(target) || /^[\\/]{2}/.test(target)) throw invalid();
  return resolve(dirname(file), target);
}

/** Find the real worker even when a task is scoped to a subfolder. Validate both directions
 * of the link and commondir before trusting any path outside it. */
export async function linkedCopy(folder: string, lockOnly = false) {
  let inner = false;
  for (let root = resolve(folder); dirname(root) !== root; root = dirname(root)) {
    if (basename(root).toLowerCase() === '.git') throw invalid();
    const marker = join(root, '.git');
    const info = await lstat(marker).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
    });
    if (!info) continue;
    if (info.isDirectory()) { inner = true; continue; }
    if (inner) throw nested();
    if (!info.isFile()) throw invalid();
    const admin = await pointer(marker, 'gitdir: ');
    const common = dirname(dirname(admin));
    if (basename(common) !== '.git' || basename(dirname(admin)) !== 'worktrees') {
      // The sandbox can still lock an ordinary gitfile. Never follow it to another location.
      if (lockOnly) return;
      throw invalid();
    }
    if (relative(admin, await realpath(admin)) || relative(common, await pointer(join(admin, 'commondir')))
      || relative(await realpath(marker), await pointer(join(admin, 'gitdir')))) throw invalid();
    return { root, marker, common, admin };
  }
}

/** A status listing misses ignored repositories and bare repositories without a .git entry.
 * Do not follow directory links or descend into the worker's own administrative files. */
export async function checkCopy(root: string) {
  if (!(await lstat(root)).isDirectory()) throw invalid();
  const pending = [root];
  while (pending.length) {
    const folder = pending.pop()!;
    const entries = await readdir(folder, { withFileTypes: true });
    const names = new Set(entries.map(entry => entry.name.toLowerCase()));
    if ((folder !== root && names.has('.git')) || (names.has('head') && names.has('objects') && names.has('refs'))) throw nested();
    for (const entry of entries) {
      if (entry.isDirectory() && entry.name.toLowerCase() !== '.git') pending.push(join(folder, entry.name));
    }
  }
}
