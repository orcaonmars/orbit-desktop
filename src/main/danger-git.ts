import { readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const read = (file: string) => { try { return readFileSync(file, 'utf8'); } catch { return undefined; } };
const names = (folder: string) => { try { return readdirSync(folder); } catch { return []; } };
const branchOf = (head: string | undefined) => /^ref: refs\/heads\/(.+?)\s*$/.exec(head ?? '')?.[1];

/** The repository a folder belongs to: its own Git folder, and the one it shares with other worktrees. */
function repository(directory: string) {
  for (let folder = path.resolve(directory), count = 0; count < 64; count++) {
    const place = path.join(folder, '.git');
    let info;
    try { info = statSync(place); } catch { /* Look one folder up. */ }
    if (info) {
      const link = info.isFile() ? /^gitdir:\s*(.+?)\s*$/m.exec(read(place) ?? '')?.[1] : undefined;
      if (info.isFile() && !link) return;
      const own = link ? path.resolve(folder, link) : place;
      const common = read(path.join(own, 'commondir'))?.trim();
      return { own, common: common ? path.resolve(own, common) : own };
    }
    const parent = path.dirname(folder);
    if (parent === folder) return;
    folder = parent;
  }
}

/** Whether `directory` is the main copy of its repository, not one added with `git worktree`. Yes when unsure. */
export function mainCopy(directory: string): boolean {
  const repo = repository(directory);
  return !repo || path.relative(repo.own, repo.common) === '';
}

/**
 * Whether other people or worktrees may rely on the current or proposed branch: the default branch, one that
 * exists on a remote or follows one, or one checked out elsewhere. Reads Git's files and starts nothing. Yes when unsure.
 */
export function sharedBranch(directory: string, target?: string): boolean {
  // Only look up a simple branch name from a pending switch. Treat options and ambiguous revisions as shared.
  if (target !== undefined && (!/^[a-z0-9_][a-z0-9_.\/-]*$/i.test(target) || target.includes('..'))) return true;
  const repo = repository(directory);
  if (!repo) return true;
  const head = target === undefined ? read(path.join(repo.own, 'HEAD')) : undefined;
  if (head && /^[0-9a-f]{40,64}\s*$/.test(head)) return false; // No branch is checked out, so none moves.
  const branch = target ?? branchOf(head);
  if (!branch || /^(?:main|master|trunk)$/.test(branch) || branch.startsWith('.')) return true;
  const config = read(path.join(repo.common, 'config'));
  if (config === undefined) return true;
  for (const section of config.split(/^(?=\s*\[)/m)) {
    const name = /^\s*\[branch\s+"((?:[^"\\]|\\.)*)"\s*\]/i.exec(section)?.[1]?.replace(/\\(.)/g, '$1');
    if (name === branch && /^\s*(?:remote|merge)\s*=/im.test(section)) return true;
  }
  const packed = read(path.join(repo.common, 'packed-refs')) ?? '';
  const remotes = path.join(repo.common, 'refs', 'remotes');
  const known = new Set([...names(remotes), ...[...config.matchAll(/^\s*\[remote\s+"([^"]+)"\s*\]/gim)].map(match => match[1])]);
  for (const remote of known) {
    if (read(path.join(remotes, remote, ...branch.split('/'))) !== undefined || packed.includes(' refs/remotes/' + remote + '/' + branch + '\n')) return true;
    const main = /^ref: refs\/remotes\/[^/]+\/(.+?)\s*$/.exec(read(path.join(remotes, remote, 'HEAD')) ?? '')?.[1];
    if (!main || main === branch) return true;
  }
  // Without a remote, only a repository that has a main branch besides this one says which branch is the default.
  if (!known.size && !['main', 'master', 'trunk'].some(name =>
    read(path.join(repo.common, 'refs', 'heads', name)) !== undefined || packed.includes(' refs/heads/' + name + '\n'))) return true;
  const copies = [repo.common, ...names(path.join(repo.common, 'worktrees')).map(name => path.join(repo.common, 'worktrees', name))];
  return copies.some(folder => path.relative(folder, repo.own) !== '' && branchOf(read(path.join(folder, 'HEAD'))) === branch);
}

/** What a name in `git name` stands for when the project's or the person's Git settings make it an alias. */
export function gitAlias(directory: string | undefined, name: string): string | undefined {
  const repo = directory === undefined ? undefined : repository(directory);
  const files = [...(repo ? [path.join(repo.common, 'config')] : []), path.join(homedir(), '.gitconfig'), path.join(homedir(), '.config', 'git', 'config')];
  for (const file of files) {
    for (const section of (read(file) ?? '').split(/^(?=\s*\[)/m)) {
      if (!/^\s*\[alias\]/i.test(section)) continue;
      for (const line of section.replace(/\\\r?\n/g, ' ').split(/\r?\n/)) {
        const found = /^\s*(?:\[alias\]\s*)?([\w-]+)\s*=\s*(.*?)\s*$/i.exec(line);
        if (found && found[1].toLowerCase() === name) return found[2].replace(/^"(.*)"$/, '$1').replace(/\\(["\\])/g, '$1');
      }
    }
  }
}
