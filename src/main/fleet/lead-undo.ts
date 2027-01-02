import { lstat, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { WorkspaceChange } from '../../shared';
import { gitIn, parseStatus } from '../git';
import { projectGit } from './goal-review';
import { changedPaths, currentBranch, fastForward, fileChanges, isAncestor, leadRef, named, notSaved, openPinned, readRef, samePath, withIndex, type LeadPin } from './lead-git';

/** What applying a run did: the owner's branch went from one commit to another. */
export interface AppliedWork { branch: string; from: string; to: string }
export interface PreparedUndo extends AppliedWork { files: { path: string; change?: WorkspaceChange }[];
  /** Applied files that a later commit touched too, also when another one changed them back. */
  later: string[] }
/** The parts of a run that say which work is its own. */
export interface LeadWork { id: string; pin: LeadPin; tip: string }

type Git = ReturnType<typeof projectGit>;
/** One file as a commit holds it. */
interface Entry { mode: string; hash: string }

const literal = (path: string) => ':(literal)' + path;
const same = (a?: Entry, b?: Entry) => a?.mode === b?.mode && a?.hash === b?.hash;
const parents = async (git: Git, commit: string) => (await git(['rev-parse', commit + '^@']).catch(() => '')).split('\n').filter(Boolean);

/**
 * Whether Git itself shows that this run's work entered the branch between these two commits, and is still in its history. A saved
 * file can be old or edited, so its commit names only count when they fit the run's own ref and one of the two ways Pagoda applies work.
 */
async function proven(git: Git, { id, pin, tip }: LeadWork, { branch, from, to }: AppliedWork) {
  if (await readRef(pin.folder, leadRef(id)) !== tip) return false;
  const head = await readRef(pin.folder, 'refs/heads/' + branch);
  if (!head || !await isAncestor(git, to, head) || !await isAncestor(git, pin.commit, from)) return false;
  if (to === tip) return from === pin.commit && from !== to;
  const [first, second, ...more] = await parents(git, to);
  return first === from && second === tip && !more.length;
}

export async function provenApply(work: LeadWork, applied: AppliedWork) {
  return proven(await openPinned(work.pin), work, applied);
}

/** For a run saved before Pagoda kept what it applied. Its log names the branch and the start of the commit, and Git has to confirm the rest. */
export async function findApply(work: LeadWork, logged: string): Promise<AppliedWork | undefined> {
  const [, branch, start] = /^(\S+) ([a-f0-9]{12})$/.exec(logged) ?? [];
  if (!branch) return;
  const git = await openPinned(work.pin);
  let found: AppliedWork | undefined;
  if (work.tip.startsWith(start)) found = { branch, from: work.pin.commit, to: work.tip };
  else {
    const head = await readRef(work.pin.folder, 'refs/heads/' + branch);
    const to = head && (await git(['rev-list', '--merges', work.pin.commit + '..' + head])).split('\n').find(commit => commit.startsWith(start));
    if (to) found = { branch, from: (await parents(git, to))[0], to };
  }
  return found && await proven(git, work, found) ? found : undefined;
}

/** Whether this undo commit is in the branch, on top of the work it takes out. */
export async function provenUndo(pin: LeadPin, applied: AppliedWork, undo: { from: string; to: string }) {
  const git = await openPinned(pin);
  const head = await readRef(pin.folder, 'refs/heads/' + applied.branch);
  const list = await parents(git, undo.to);
  return Boolean(head) && list.length === 1 && list[0] === undo.from && await isAncestor(git, applied.to, undo.from) && await isAncestor(git, undo.to, head!);
}

/** A merge, rebase or similar that the owner has not finished. */
async function atRest(folder: string) {
  for (const name of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'sequencer']) {
    if (await lstat(join(folder, '.git', name)).catch(() => undefined)) throw new Error('A merge, rebase or similar step is not finished in this project. Finish or cancel it in Git, then review again.');
  }
}

/** Both sides of every file that differs between two commits. */
async function differences(git: Git, from: string, to: string) {
  const raw = (await git(['diff-tree', '-r', '-z', '--no-renames', '--raw', '--no-abbrev', from, to])).split('\0');
  const list: { path: string; before?: Entry; after?: Entry }[] = [];
  const entry = (mode: string, hash: string) => /^0+$/.test(mode) ? undefined : { mode, hash };
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const [oldMode, mode, oldHash, hash] = raw[i].slice(1).split(' ');
    list.push({ path: raw[i + 1], before: entry(oldMode, oldHash), after: entry(mode, hash) });
  }
  return list;
}

async function entries(git: Git, commit: string) {
  const all = new Map<string, Entry>();
  for (const row of (await git(['ls-tree', '-r', '-z', commit])).split('\0')) {
    const item = /^([0-7]{6}) \w+ ([a-f0-9]+)\t(.+)$/su.exec(row);
    if (item) all.set(item[3], { mode: item[1], hash: item[2] });
  }
  return all;
}

/** The applied files that any commit after the apply touched. A merge counts only for what it changed itself; the commits it brought in count too. */
async function touchedLater(git: Git, applied: AppliedWork, head: string) {
  const paths = (await differences(git, applied.from, applied.to)).map(({ path }) => path), found = new Set<string>();
  // In parts, because Windows limits how long a command can be.
  for (let index = 0; index < paths.length; index += 100) {
    const names = await git(['-c', 'log.showRoot=true', 'log', '--no-show-signature', '--full-history', '--format=', '--name-only', '--no-renames', '-c', '-z',
      applied.to + '..' + head, '--', ...paths.slice(index, index + 100).map(literal)]);
    for (const name of names.split('\0')) found.add(name);
  }
  return paths.filter(path => found.has(path));
}

/** Take one applied change out of a text that changed again later. Nothing when both touched the same lines, or it isn't text. */
async function takeOut(folder: string, scratch: string, now: Entry, applied: Entry, before: Entry): Promise<Entry | undefined> {
  if (![now, applied, before].every(item => item.mode.startsWith('100'))) return;
  const mode = now.mode === applied.mode ? before.mode : now.mode;
  // The files are read and written byte for byte, whatever their encoding and line endings.
  const bytes = projectGit(folder, false, {}, 'latin1');
  const names = ['now', 'applied', 'before'].map(name => join(scratch, name));
  for (const [index, { hash }] of [now, applied, before].entries()) {
    const text = await bytes(['cat-file', 'blob', hash]).catch(() => undefined);
    if (text === undefined) return;
    await writeFile(names[index], text, 'latin1');
  }
  // Git reports overlapping changes as a failure. Plain files outside the project use none of its merge settings.
  const text = await bytes(['merge-file', '-p', '--quiet', ...names]).catch(() => undefined);
  if (text === undefined) return;
  await writeFile(names[0], text, 'latin1');
  return { mode, hash: (await bytes(['hash-object', '-w', '--no-filters', '--', names[0]])).trim() };
}

/** What the branch would hold without the applied work, or the files where that can't be told. */
async function without(git: Git, folder: string, scratch: string, applied: AppliedWork, head: string) {
  const files = await entries(git, head);
  const next = new Map<string, Entry | undefined>();
  const blocked: string[] = [];
  for (const { path, before, after } of await differences(git, applied.from, applied.to)) {
    const now = files.get(path);
    if (same(now, before)) continue;
    if (same(now, after)) { next.set(path, before); continue; }
    const text = now && before && after && await takeOut(folder, scratch, now, after, before);
    if (!text) blocked.push(path); else if (!same(text, now)) next.set(path, text);
  }
  // A file that comes back needs its place: no later file or folder with that name, also not one that differs only in case.
  const back = [...next].filter(([path, entry]) => entry && !files.has(path)).map(([path]) => path);
  if (back.length) {
    const taken = new Set<string>(), folders = new Set<string>();
    for (const path of files.keys()) {
      if (next.has(path) && !next.get(path)) continue;
      const parts = samePath(path).split('/');
      taken.add(parts.join('/'));
      for (let depth = 1; depth < parts.length; depth++) folders.add(parts.slice(0, depth).join('/'));
    }
    for (const path of back) {
      const parts = samePath(path).split('/'), whole = parts.join('/');
      if (taken.has(whole) || folders.has(whole) || parts.some((_, depth) => depth > 0 && taken.has(parts.slice(0, depth).join('/')))) blocked.push(path);
    }
  }
  return { next, blocked };
}

/**
 * Build the commit that takes the applied work out again, without touching the owner's branch, index or files. Later work stays. Where a
 * later commit changed the same lines, nothing is guessed and the undo is refused.
 */
export async function prepareUndo(work: LeadWork, applied: AppliedWork): Promise<PreparedUndo> {
  const { folder } = work.pin;
  const git = await openPinned(work.pin);
  await atRest(folder);
  const { branch, commit: from } = await currentBranch(folder);
  if (branch !== applied.branch) throw new Error('This work was applied to the branch ' + applied.branch + '. Switch the project to that branch first.');
  if (!await proven(git, work, applied)) throw new Error('Git doesn’t show this work in the history of ' + branch + ' the way Pagoda applied it, so Pagoda can’t undo it safely.');
  const to = await withIndex(folder, async (index, scratch) => {
    const { next, blocked } = await without(git, folder, scratch, applied, from);
    if (blocked.length) throw new Error('Later changes on your branch are in the way in these files: ' + named(blocked) + '. Nothing was changed. Undo those parts yourself.');
    if (!next.size) throw new Error('Your branch no longer has these changes, so there is nothing to undo.');
    await index(['read-tree', from]);
    // Removed files first, so a folder can turn back into a file.
    for (const [path, entry] of next) if (!entry) await index(['update-index', '--force-remove', '--', path]);
    for (const [path, entry] of next) if (entry) await index(['update-index', '--add', '--cacheinfo', `${entry.mode},${entry.hash},${path}`]);
    const tree = (await index(['write-tree'])).trim();
    return (await index(['commit-tree', tree, '-p', from, '-m', 'Undo applied Fleet work', '-m', 'Takes out the changes from ' + applied.from.slice(0, 12) + ' to ' + applied.to.slice(0, 12) + '.'])).trim();
  }).catch(notSaved);
  const paths = await changedPaths(folder, from, to);
  await clear(folder, from, to);
  return { branch, from, to, files: await fileChanges(folder, from, to, paths), later: await touchedLater(git, applied, from) };
}

/** Files on disk that the undo would replace although no commit has them: edits, staged changes, and new or ignored files. */
async function uncommitted(folder: string, from: string, to: string) {
  const list = await differences(projectGit(folder), from, to);
  const touched = new Set(list.map(({ path }) => path));
  // The owner's own settings decide what counts as changed, such as line endings.
  const status = parseStatus(await gitIn(folder)(['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=no', '--ignore-submodules=all'], { timeout: 60_000 }), '');
  const found = new Set(status.map(({ path }) => path).filter(path => touched.has(path)));
  const leaving = new Set(list.filter(({ after }) => !after).map(({ path }) => samePath(path)));
  for (const { path, before } of list) {
    const parts = path.split('/');
    let gone = false;
    for (let depth = 1; depth < parts.length && !gone; depth++) {
      const place = await lstat(join(folder, ...parts.slice(0, depth))).catch(() => undefined);
      if (!place) gone = true;
      else if (place.isSymbolicLink()) throw new Error('The folder ' + parts.slice(0, depth).join('/') + ' is a link now, so Pagoda doesn’t change files in it.');
      else if (!place.isDirectory()) {
        gone = true;
        if (!leaving.has(samePath(parts.slice(0, depth).join('/')))) found.add(path);
      }
    }
    if (!before && !gone && !leaving.has(samePath(path))) {
      const place = await lstat(join(folder, ...parts)).catch(() => undefined);
      // A folder with files of the applied work goes with them.
      if (place && !(place.isDirectory() && [...leaving].some(item => item.startsWith(samePath(path) + '/')))) found.add(path);
    }
  }
  return { list, found: [...found] };
}

async function clear(folder: string, from: string, to: string) {
  const { found } = await uncommitted(folder, from, to);
  if (found.length) throw new Error('These files have changes that aren’t committed: ' + named(found) + '. Commit or move them first, then review again.');
}

/**
 * Git checks everything before it writes, but a full disk or a file held by another program can still stop it halfway. No file had
 * changes of the owner's before, so one that is missing or already has the undone text is put back. Anything else is only named.
 */
async function putBack(folder: string, from: string, to: string) {
  const { list, found } = await uncommitted(folder, from, to);
  const git = gitIn(folder);
  const left: string[] = [], restore: string[] = [];
  for (const { path, before, after } of list.filter(item => found.includes(item.path))) {
    const place = join(folder, ...path.split('/'));
    const file = await lstat(place).catch(() => undefined);
    const written = file?.isFile() && after && (await git(['hash-object', '--', path]).catch(() => '')).trim() === after.hash;
    if (file && !written) left.push(path);
    else if (before) restore.push(path);
    else if (file) await rm(place).catch(() => left.push(path));
  }
  for (const path of restore) await git(['-c', 'core.hooksPath=/dev/null', 'checkout', '--quiet', 'HEAD', '--', literal(path)]).catch(() => left.push(path));
  if (left.length) throw new Error('Git stopped partway. Your branch is as it was, but check these files: ' + named(left) + '.');
}

/** The only step that changes the owner's branch and files: the same move to one exact reviewed commit as applying. */
export async function commitUndo(pin: LeadPin, review: PreparedUndo) {
  await openPinned(pin);
  await atRest(pin.folder);
  const now = await currentBranch(pin.folder);
  if (now.branch !== review.branch || now.commit !== review.from) throw new Error('Your branch changed after this review. Review the changes again.');
  await clear(pin.folder, review.from, review.to);
  try { await fastForward(pin, review); } catch (error) {
    const after = await currentBranch(pin.folder).catch(() => undefined);
    if (after?.branch === review.branch && after.commit === review.from) await putBack(pin.folder, review.from, review.to);
    throw error;
  }
}
