import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ safeStorage: {} }));
/** Every saved run, oldest first. Writing one back is what a crash right after that save leaves. */
const disk = vi.hoisted(() => ({ saves: [] as string[], full: false }));
vi.mock('node:fs/promises', async original => {
  const real = await original<typeof import('node:fs/promises')>();
  return { ...real, rename: async (from: string, to: string) => {
    if (String(to).endsWith('fleet-lead.json')) {
      if (disk.full) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
      disk.saves.push(await real.readFile(from, 'utf8'));
    }
    return real.rename(from, to);
  } };
});
import { leadLimits, type LeadUndoReview } from '../src/fleet-lead';
import { Fleet } from '../src/main/fleet/fleet';
import { KeyPool } from '../src/main/fleet/keys';
import { leadUndoDialog } from '../src/main/fleet/lead-apply-dialog';
import { LeadEngine } from '../src/main/fleet/lead-engine';
import { leadRef } from '../src/main/fleet/lead-git';
import { commitUndo, prepareUndo } from '../src/main/fleet/lead-undo';
import { Workspace } from '../src/main/workspace';

let directory: string, root: string, data: string, late = 0;
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const open: { engine: LeadEngine; fleet: Fleet }[] = [];
const yes = async () => true;

/** What each folder's worker does in its copy, and the owner's files at the start. */
type Work = (place: (name: string) => string) => Promise<unknown>;
const put = async (path: string, text: string | Buffer) => { await mkdir(dirname(join(root, path)), { recursive: true }); await writeFile(join(root, path), text); };
const read = (path: string) => readFile(join(root, path), 'utf8');
const commit = async (path: string, text: string | Buffer, message = 'Owner work') => { await put(path, text); git('add', '-A'); git('commit', '--quiet', '--allow-empty', '-m', message); return git('rev-parse', 'HEAD'); };
const twenty = (change: Record<number, string> = {}) => Array.from({ length: 20 }, (_, index) => change[index + 1] ?? 'line ' + (index + 1)).join('\n') + '\n';

async function boot(work: Record<string, Work> = {}) {
  const fleet = new Fleet({ pool: new KeyPool(), concurrency: 3, runTurn: async ({ task }) => {
    await work[task.workspace!.split(/[\\/]/).at(-1)!]?.(name => join(task.workspace!, name));
    return { text: 'Finished.\nSTATUS: DONE', tokens: 1, costMicros: 0 };
  } });
  const ask = vi.fn(async (_use: unknown, messages: { content: string }[]) => ({ text: messages[0].content.startsWith('You lead a small team')
    ? JSON.stringify({ tasks: Object.keys(work).map(folder => ({ name: 'Change ' + folder, folder, after: [], done: [folder + ' changed'] })) }) : '{"accept":true,"reason":"Fine."}' }));
  const engine = new LeadEngine({ fleet, directory: data, approve: () => {}, facts: async () => ({}), free: async () => undefined, changed: () => {}, now: () => Date.now() + late, ask });
  await engine.load();
  fleet.start(5);
  engine.picked(root);
  const env = { engine, fleet, ask, run: () => engine.status().run!, review: () => engine.undoReview() };
  open.push(env);
  return env;
}
type Env = Awaited<ReturnType<typeof boot>>;
const quit = async (env: { engine: LeadEngine; fleet: Fleet }) => { const closing = env.engine.dispose(); env.fleet.dispose(); await closing; };
const phase = (env: Env, value: string) => vi.waitFor(() => expect([env.run().phase, env.run().problem]).toEqual([value, undefined]), { timeout: 30_000, interval: 10 });

/** A plan needs two tasks, so a second worker can look at the documents and change nothing. */
async function finish(only: Record<string, Work>) {
  const work = Object.keys(only).length > 1 ? only : { ...only, docs: async () => undefined };
  const env = await boot(work);
  await env.engine.start({ goal: 'Add a receipt column', folder: root, provider: 'lmstudio', model: 'local/reader-7b', capUsd: 1 });
  if (!env.run().full) { await phase(env, 'plan-review'); await env.engine.approve(env.run().revision, 'owner'); }
  await phase(env, 'ready');
  return env;
}
async function apply(env: Env) {
  const review = await env.engine.review();
  if (review === 'applied') throw new Error('Nothing was applied yet.');
  expect(await env.engine.apply(review.id, yes)).toBe(true);
  return review;
}
/** Everything a refused step must leave alone. */
const state = () => [git('rev-parse', 'HEAD'), git('symbolic-ref', '-q', 'HEAD'), git('status', '--porcelain', '--ignored'), git('diff'), git('diff', '--cached')];
const undone = async (env: Env) => { const review = await env.review(); expect(await env.engine.undo(review.id, yes)).toBe(true); return review; };
const saved = () => join(data, 'fleet-lead.json');
const edit = async (change: (run: Record<string, any>) => void) => { const value = JSON.parse(await readFile(saved(), 'utf8')); change(value.run); await writeFile(saved(), JSON.stringify(value)); };
const reboot = async (env: Env) => { await quit(env); return boot(); };

const simple: Record<string, Work> = { src: place => writeFile(place('new.md'), 'src\n'), test: place => writeFile(place('new.md'), 'test\n') };
/** Changes line 5 of the owner's file. */
const fifth: Record<string, Work> = { src: place => writeFile(place('list.md'), twenty({ 5: 'fleet 5' })) };

beforeEach(async () => {
  late = 0;
  Object.assign(disk, { saves: [], full: false });
  directory = await realpath(await mkdtemp(join(tmpdir(), 'orbit-lead-undo-')));
  root = join(directory, 'Receipts');
  data = join(directory, 'data');
  await mkdir(root);
  await mkdir(data);
  git('init', '--quiet', '--initial-branch=main');
  git('config', 'user.name', 'Orcaonmars');
  git('config', 'user.email', '338427511+orcaonmars@users.noreply.github.com');
  git('config', 'core.autocrlf', 'false');
  for (const scope of ['src', 'test', 'docs']) await put(scope + '/notes.md', 'first line\n');
  await put('src/list.md', twenty());
  await commit('.gitignore', '*.tmp\n', 'First column');
});
afterEach(async () => {
  disk.full = false;
  for (const env of open.splice(0)) await quit(env).catch(() => undefined);
  await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

it('undoes a fast-forward of several commits with one new commit, keeps later work and never does it twice', async () => {
  const base = git('rev-parse', 'HEAD');
  const env = await finish(simple);
  await expect(env.review()).rejects.toThrow(/no applied work/);
  const { to } = await apply(env);
  expect(git('rev-list', '--count', base + '..HEAD')).toBe('2');
  const later = await commit('docs/mine.md', 'mine\n');
  await put('docs/draft.md', 'not committed\n');
  // A hook of the project must not run, and Pagoda must not ask a model.
  await writeFile(join(root, '.git', 'hooks', 'post-merge'), '#!/bin/sh\necho ran > "' + directory.replaceAll('\\', '/') + '/hook.txt"\n');
  await chmod(join(root, '.git', 'hooks', 'post-merge'), 0o755);
  const asked = env.ask.mock.calls.length, before = state();
  expect(env.run()).toMatchObject({ canUndo: true });
  const review = await env.review();
  expect(state()).toEqual(before);
  expect(review.later).toEqual([]);
  expect(review).toMatchObject({ branch: 'main', from: later, files: [{ path: 'src/new.md', change: { before: 'src\n', after: null } }, { path: 'test/new.md', change: { before: 'test\n', after: null } }] });
  const confirm = vi.fn(yes);
  expect(await env.engine.undo(review.id, confirm)).toBe(true);
  expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ from: later, to: review.to }));

  expect([git('rev-parse', 'HEAD'), git('rev-parse', 'HEAD^')]).toEqual([review.to, later]);
  expect(git('log', '--format=%P', '-1').split(' ')).toHaveLength(1);
  expect(git('merge-base', '--is-ancestor', to, 'HEAD')).toBe('');
  expect(git('diff', '--name-status', base, 'HEAD')).toBe('A\tdocs/mine.md');
  expect(git('status', '--porcelain')).toBe('?? docs/draft.md');
  expect([existsSync(join(root, 'src/new.md')), existsSync(join(directory, 'hook.txt'))]).toEqual([false, false]);
  expect(env.run()).toMatchObject({ phase: 'applied', undone: review.to });
  expect(env.run()).not.toHaveProperty('canUndo');
  expect(env.run().log.at(-1)).toMatchObject({ by: 'owner', kind: 'undone', detail: 'main ' + review.to.slice(0, 12) });
  expect(env.ask.mock.calls).toHaveLength(asked);

  await expect(env.engine.undo(review.id, yes)).rejects.toThrow(/Review the changes again/);
  await expect(env.review()).rejects.toThrow(/already undone/);
  const again = await reboot(env);
  await expect(again.review()).rejects.toThrow(/already undone/);
  expect(again.run().undone).toBe(review.to);
  // Even without that record there is nothing left to take out.
  await quit(again);
  await edit(run => { delete run.undone; });
  await expect((await boot()).review()).rejects.toThrow(/nothing to undo/);
}, 60_000);

it('undoes a merged apply and leaves the owner’s work from before and after it, also in the same file', async () => {
  const env = await finish(fifth);
  const mine = await commit('docs/mine.md', 'before\n');
  const review = await apply(env);
  expect(review.moved).toBe(true);
  expect(git('log', '-1', '--format=%P')).toBe(mine + ' ' + env.run().candidate);
  await commit('src/list.md', twenty({ 5: 'fleet 5', 15: 'mine 15' }));
  await undone(env);
  expect([await read('src/list.md'), await read('docs/mine.md'), git('status', '--porcelain')]).toEqual([twenty({ 15: 'mine 15' }), 'before\n', '']);
}, 60_000);

it('lists applied files that later commits touched too, also when they were changed back, and names them in the prompt', async () => {
  const env = await finish({ src: async place => { await fifth.src(place); for (const name of ['back.md', 'side.md', 'alone.md']) await writeFile(place(name), 'fleet\n'); } });
  await apply(env);
  await commit('src/list.md', twenty({ 5: 'fleet 5', 15: 'mine 15' }));
  await commit('src/back.md', 'fleet\nmine\n');
  await commit('src/back.md', 'fleet\n');
  // Changed and changed back on another branch, which then came in with a merge.
  git('switch', '--quiet', '-c', 'side');
  await commit('src/side.md', 'side\n');
  await commit('src/side.md', 'fleet\n');
  git('switch', '--quiet', 'main');
  await commit('docs/mine.md', 'mine\n');
  git('merge', '--quiet', '--no-ff', '-m', 'Bring in side', 'side');
  const before = state(), review = await env.review();
  expect(review.later).toEqual(['src/back.md', 'src/list.md', 'src/side.md']);
  const owner = { isDestroyed: () => false, isVisible: () => true, isFocused: () => true, isMinimized: () => false };
  const show = vi.fn(async (_owner: unknown, _options: { detail?: string }) => ({ response: 0 }));
  expect(await env.engine.undo(review.id, leadUndoDialog(() => owner, show))).toBe(false);
  expect(show.mock.calls[0][1].detail).toContain('\nLater commits also changed these files: src/back.md, src/list.md, src/side.md\n');
  expect([state(), env.run().canUndo]).toEqual([before, true]);
  await undone(env);
  expect([await read('src/list.md'), git('diff', '--name-only', env.run().commit, 'HEAD')]).toEqual([twenty({ 15: 'mine 15' }), 'docs/mine.md\nsrc/list.md']);
}, 60_000);

it('stops when later commits changed the same lines, names the files and changes nothing', async () => {
  const env = await finish({ src: async place => { await fifth.src(place); await writeFile(place('new.md'), 'one\n'); await writeFile(place('fine.md'), 'fine\n'); await rm(place('notes.md')); } });
  await apply(env);
  await put('src/list.md', twenty({ 5: 'mine 5' }));
  await put('src/notes.md', 'mine again\n');
  await commit('src/new.md', 'one\ntwo\n');
  const before = state();
  await expect(env.review()).rejects.toThrow(/in the way in these files: src\/list\.md, src\/new\.md, src\/notes\.md\. Nothing was changed/);
  expect(state()).toEqual(before);
  expect(await read('src/list.md')).not.toMatch(/<<<<|>>>>/);
  // Once the owner took that part out, the rest can go.
  git('rm', '--quiet', 'src/new.md');
  await put('src/list.md', twenty());
  await commit('src/notes.md', 'first line\n');
  expect((await undone(env)).files.map(file => file.path)).toEqual(['src/fine.md']);
}, 60_000);

it('brings back deleted and renamed files, and takes out new ones', async () => {
  const base = await commit('src/old.md', 'moved text\n');
  const env = await finish({ src: async place => { await rm(place('notes.md')); await rename(place('old.md'), place('renamed.md')); await writeFile(place('empty.md'), ''); } });
  await apply(env);
  const review = await undone(env);
  expect(review.files).toEqual([['src/empty.md', '', null], ['src/notes.md', null, 'first line\n'], ['src/old.md', null, 'moved text\n'], ['src/renamed.md', 'moved text\n', null]]
    .map(([path, before, after]) => ({ path, change: { path, before, after } })));
  expect([git('diff', '--name-only', base, 'HEAD'), git('status', '--porcelain')]).toEqual(['', '']);
}, 60_000);

it('keeps every byte and file mode, and never merges a file that isn’t text', async () => {
  const id = '0b0e3a52-7a0f-4c39-9d5e-2f6a1c8b7d10', bytes = (text: string) => Buffer.from(text, 'latin1');
  const text = 'caf\xe9\r\nsecond\r\nthird\r\nfourth\r\nfifth\r\nsixth\r\n', photo = Buffer.from([0, 255, 1, 254]);
  await put('src/photo.bin', photo);
  await put('src/run.sh', '#!/bin/sh\n');
  const from = await commit('src/latin.txt', bytes(text));
  await rm(join(root, 'src/photo.bin'));
  git('update-index', '--chmod=+x', 'src/run.sh');
  await chmod(join(root, 'src/run.sh'), 0o755);
  await put('src/drawing.bin', Buffer.from([0, 1, 2]));
  const to = await commit('src/latin.txt', bytes('fleet \xe8\r\n' + text));
  git('update-ref', leadRef(id), to);
  const { directory: folder, id: workspaceId } = await Workspace.open(root);
  const work = { id, tip: to, pin: { folder, workspaceId, commit: from } }, applied = { branch: 'main', from, to };
  await commit('src/latin.txt', bytes('fleet \xe8\r\n' + text + 'mine \xfc\r\n'));
  const review = await prepareUndo(work, applied);
  // The modes and bytes are right, although neither kind of file has a preview.
  expect(review.files.filter(file => !file.change).map(file => file.path)).toEqual(['src/drawing.bin', 'src/latin.txt', 'src/photo.bin']);
  await commitUndo(work.pin, review);
  expect(await readFile(join(root, 'src/latin.txt'))).toEqual(bytes(text + 'mine \xfc\r\n'));
  expect(await readFile(join(root, 'src/photo.bin'))).toEqual(photo);
  expect([git('diff', '--name-only', from, 'HEAD'), git('status', '--porcelain'), git('ls-tree', 'HEAD', 'src/run.sh').slice(0, 6)]).toEqual(['src/latin.txt', '', '100644']);

  git('reset', '--quiet', '--hard', to);
  await commit('src/drawing.bin', Buffer.from([0, 1, 2, 3]));
  await expect(prepareUndo(work, applied)).rejects.toThrow(/in the way in these files: src\/drawing\.bin\./);
}, 60_000);

it.each(['true', 'false'])('keeps Windows line endings with core.autocrlf=%s', async setting => {
  const windows = (text: string) => text.replaceAll('\n', '\r\n');
  git('config', 'core.autocrlf', setting);
  await commit('src/list.md', windows(twenty()), 'Windows');
  const env = await finish({ src: async place => writeFile(place('list.md'), (await readFile(place('list.md'), 'utf8')).replace('line 5', 'fleet 5')) });
  await apply(env);
  await commit('src/list.md', windows(twenty({ 5: 'fleet 5', 15: 'mine 15' })));
  await undone(env);
  expect([await read('src/list.md'), git('status', '--porcelain')]).toEqual([windows(twenty({ 15: 'mine 15' })), '']);
}, 60_000);

it('refuses to touch uncommitted, untracked or ignored files, or files behind a link', async () => {
  await put('src/kept.tmp', 'old\n');
  git('add', '-f', 'src/kept.tmp');
  git('commit', '--quiet', '-m', 'Ignored later');
  const env = await finish({ src: async place => { await fifth.src(place); await rm(place('notes.md')); await rm(place('kept.tmp')); await writeFile(place('new.md'), 'new\n'); } });
  await apply(env);
  const refused = async (path: string) => {
    const before = state(), text = await read(path);
    await expect(env.review()).rejects.toThrow('These files have changes that aren’t committed: ' + path + '. Commit or move them first');
    expect([state(), await read(path)]).toEqual([before, text]);
  };
  await put('src/list.md', 'editing\n');
  await refused('src/list.md');
  git('add', 'src/list.md');
  await refused('src/list.md');
  git('reset', '--quiet', '--hard');
  await put('src/notes.md', 'untracked\n');
  await refused('src/notes.md');
  await rm(join(root, 'src/notes.md'));
  await put('src/kept.tmp', 'ignored but mine\n');
  await refused('src/kept.tmp');
  await rm(join(root, 'src/kept.tmp'));

  // The same after the review, while the prompt is open.
  const review = await env.review();
  await expect(env.engine.undo(review.id, async () => { await put('src/new.md', 'editing\n'); return true; })).rejects.toThrow(/aren’t committed: src\/new\.md/);
  expect([git('rev-parse', 'HEAD'), await read('src/new.md'), env.run().canUndo]).toEqual([review.from, 'editing\n', true]);
  git('reset', '--quiet', '--hard');

  await rename(join(root, 'src'), join(directory, 'elsewhere'));
  await symlink(join(directory, 'elsewhere'), join(root, 'src'), 'junction');
  await expect(env.review()).rejects.toThrow(/The folder src is a link now/);
  expect(await readFile(join(directory, 'elsewhere', 'new.md'), 'utf8')).toBe('new\n');
  await rm(join(root, 'src'));
  await rename(join(directory, 'elsewhere'), join(root, 'src'));
  // Changes elsewhere are no reason to refuse.
  await put('docs/notes.md', 'my draft\n');
  await undone(env);
  expect([await read('docs/notes.md'), await read('src/notes.md'), git('status', '--porcelain')]).toEqual(['my draft\n', 'first line\n', 'M docs/notes.md']);
}, 60_000);

it('needs the same branch at rest, and a new review after any move', async () => {
  const env = await finish(simple);
  await apply(env);
  const moved = await env.review();
  const head = await commit('docs/mine.md', 'mine\n');
  await expect(env.engine.undo(moved.id, yes)).rejects.toThrow(/changed after this review/);
  const prompt = await env.review();
  await expect(env.engine.undo(prompt.id, async () => { git('commit', '--quiet', '--allow-empty', '-m', 'Moved'); return true; })).rejects.toThrow(/changed after this review/);
  git('reset', '--quiet', '--hard', head);

  const other = await env.review();
  git('switch', '--quiet', '-c', 'other');
  await expect(env.engine.undo(other.id, yes)).rejects.toThrow(/changed after this review/);
  await expect(env.review()).rejects.toThrow(/applied to the branch main\. Switch/);
  git('checkout', '--quiet', '--detach');
  await expect(env.review()).rejects.toThrow(/Switch the project to a branch first/);
  git('switch', '--quiet', 'main');

  const middle = await env.review();
  for (const name of ['MERGE_HEAD', 'REVERT_HEAD', 'CHERRY_PICK_HEAD']) {
    await writeFile(join(root, '.git', name), head + '\n');
    await expect(env.review()).rejects.toThrow(/not finished/);
    await rm(join(root, '.git', name));
  }
  const fresh = await env.review();
  await mkdir(join(root, '.git', 'rebase-apply'));
  await expect(env.engine.undo(fresh.id, yes)).rejects.toThrow(/not finished/);
  await rm(join(root, '.git', 'rebase-apply'), { recursive: true });
  await expect(env.engine.undo(middle.id, yes)).rejects.toThrow(/Review the changes again/);

  // A branch that no longer holds the work has nothing of it to undo.
  git('reset', '--quiet', '--hard', env.run().commit);
  await expect(env.review()).rejects.toThrow(/doesn’t show this work/);
  expect(env.run().log.some(entry => entry.kind === 'undone')).toBe(false);
}, 60_000);

it('takes one fresh yes for one review: Cancel, a used id and a late answer change nothing', async () => {
  const env = await finish(simple);
  await apply(env);
  const before = state(), confirm = vi.fn(yes);
  await expect(env.engine.undo(undefined, confirm)).rejects.toThrow(/Review the changes again/);
  const cancelled = await env.review();
  expect(await env.engine.undo(cancelled.id, async () => false)).toBe(false);
  await expect(env.engine.undo(cancelled.id, confirm)).rejects.toThrow(/Review the changes again/);
  const wrong = await env.review();
  await expect(env.engine.undo('another-id', confirm)).rejects.toThrow(/Review the changes again/);
  await expect(env.engine.undo(wrong.id, confirm)).rejects.toThrow(/Review the changes again/);
  const old = await env.review();
  late = leadLimits.reviewMs;
  await expect(env.engine.undo(old.id, confirm)).rejects.toThrow(/Review the changes again/);
  const slow = await env.review();
  await expect(env.engine.undo(slow.id, async () => { late *= 2; return true; })).rejects.toThrow(/Review the changes again/);
  // While the prompt is open, nothing else can start or clear the run.
  const busy = await env.review();
  expect(await env.engine.undo(busy.id, async () => {
    await expect(env.review()).rejects.toThrow(/Wait for/);
    await expect(env.engine.undo(busy.id, confirm)).rejects.toThrow(/Wait for/);
    await expect(env.engine.dismiss()).rejects.toThrow();
    return false;
  })).toBe(false);
  expect(confirm).not.toHaveBeenCalled();
  expect(state()).toEqual(before);
  expect(env.run()).toMatchObject({ canUndo: true });
}, 60_000);

it('still undoes after a restart, but only with a new review', async () => {
  const env = await finish(simple);
  await apply(env);
  const old = await env.review();
  const again = await reboot(env);
  expect(again.run()).toMatchObject({ phase: 'applied', canUndo: true });
  await expect(again.engine.undo(old.id, yes)).rejects.toThrow(/Review the changes again/);
  await undone(again);
  expect(existsSync(join(root, 'src/new.md'))).toBe(false);
  expect(again.ask).not.toHaveBeenCalled();
}, 60_000);

it.each([false, true])('learns from Git what a crash around applying left behind (branch had moved: %s)', async moved => {
  const env = await finish(simple);
  if (moved) await commit('docs/mine.md', 'mine\n');
  const start = git('rev-parse', 'HEAD');
  disk.saves = [];
  await apply(env);
  const pending = disk.saves.find(text => JSON.parse(text).run.applied)!, applied = git('rev-parse', 'HEAD');
  expect(JSON.parse(pending).run).toMatchObject({ phase: 'ready', applied: { branch: 'main', from: start, to: applied } });
  // Closed before the branch moved.
  await quit(env);
  await writeFile(saved(), pending);
  git('reset', '--quiet', '--hard', start);
  const before = await boot();
  expect(before.run()).toMatchObject({ phase: 'ready' });
  expect(JSON.parse(await readFile(saved(), 'utf8')).run).not.toHaveProperty('applied');
  // Closed after it moved.
  await quit(before);
  await writeFile(saved(), pending);
  git('reset', '--quiet', '--hard', applied);
  const after = await boot();
  expect(after.run()).toMatchObject({ phase: 'applied', canUndo: true });
  expect(after.run().log.filter(entry => entry.kind === 'applied')).toMatchObject([{ by: 'owner', detail: 'main ' + applied.slice(0, 12) }]);
  await undone(after);
  expect(git('diff', start, 'HEAD')).toBe('');
}, 60_000);

it('learns from Git what a crash around undoing left behind, and never undoes twice', async () => {
  const env = await finish(simple);
  await apply(env);
  const applied = git('rev-parse', 'HEAD');
  disk.saves = [];
  const review = await undone(env);
  const pending = disk.saves.find(text => JSON.parse(text).run.undoing)!;
  expect(JSON.parse(pending).run).toMatchObject({ undoing: { from: applied, to: review.to } });
  await quit(env);
  await writeFile(saved(), pending);
  git('commit', '--quiet', '--allow-empty', '-m', 'Later');
  const after = await boot();
  expect(after.run()).toMatchObject({ undone: review.to });
  expect(after.run().log.filter(entry => entry.kind === 'undone')).toMatchObject([{ by: 'owner' }]);
  await expect(after.review()).rejects.toThrow(/already undone/);
  await quit(after);
  // Closed before the branch moved.
  await writeFile(saved(), pending);
  git('reset', '--quiet', '--hard', applied);
  const before = await boot();
  expect(before.run()).toMatchObject({ canUndo: true });
  expect(before.run()).not.toHaveProperty('undone');
  await undone(before);
}, 60_000);

it('changes nothing in Git when the step can’t be saved first', async () => {
  const env = await finish(simple);
  const start = state(), first = await env.engine.review() as { id: string };
  disk.full = true;
  await expect(env.engine.apply(first.id, yes)).rejects.toThrow(/ENOSPC/);
  expect([state(), env.run().phase]).toEqual([start, 'ready']);
  disk.full = false;
  await apply(env);
  const before = state(), review = await env.review();
  disk.full = true;
  await expect(env.engine.undo(review.id, yes)).rejects.toThrow(/ENOSPC/);
  expect(state()).toEqual(before);
  disk.full = false;
  await undone(env);
}, 60_000);

it('puts every file back when Git stops halfway', async () => {
  await put('src/a.md', 'old a\n');
  await put('src/gone.md', 'old gone\n');
  await commit('src/z.md', 'old z\n');
  const env = await finish({ src: async place => { await writeFile(place('a.md'), 'new a\n'); await writeFile(place('z.md'), 'new z\n'); await writeFile(place('new.md'), 'new\n'); await rm(place('gone.md')); } });
  await apply(env);
  // Make the index stat unambiguous on filesystems with coarse timestamps.
  await utimes(join(root, 'src', 'z.md'), 1, 1);
  git('update-index', '--refresh');
  const before = state(), review = await env.review();
  // An unavailable required filter stops Git at the last write, without running a program.
  const attrs = join(root, '.git', 'info', 'attributes');
  await writeFile(attrs, 'z.md filter=held\n');
  git('config', 'filter.held.smudge', 'echo called > ../smudge.ran; exit 1');
  git('config', 'filter.held.required', 'true');
  // Putting that one file back needs the same broken step, so it is named instead.
  await expect(env.engine.undo(review.id, yes)).rejects.toThrow('Git stopped partway. Your branch is as it was, but check these files: src/z.md.');
  expect([await read('src/a.md'), await read('src/new.md'), existsSync(join(root, 'src/gone.md'))]).toEqual(['new a\n', 'new\n', false]);
  expect(env.run()).toMatchObject({ canUndo: true });
  expect(existsSync(join(root, '..', 'smudge.ran'))).toBe(false);
  expect(existsSync(join(root, 'src', 'z.md'))).toBe(false);
  await rm(attrs);
  git('checkout', '--', 'src/z.md');
  expect(state()).toEqual(before);
  await undone(env);
  expect([await read('src/a.md'), await read('src/z.md'), await read('src/gone.md')]).toEqual(['old a\n', 'old z\n', 'old gone\n']);
}, 60_000);

it('does not bring a file back over a later one with the same name in other letters, or a folder', async () => {
  const env = await finish({ src: place => rm(place('notes.md')), test: place => rm(place('notes.md')) });
  await apply(env);
  await put('src/Notes.md', 'mine\n');
  await commit('test/notes.md/mine.md', 'mine\n');
  await expect(env.review()).rejects.toThrow(/in the way in these files: (src\/notes\.md, test\/notes\.md|test\/notes\.md, src\/notes\.md)\./);
}, 60_000);

it.each([false, true])('proves an older run’s apply from Git before it offers undo (branch had moved: %s)', async moved => {
  const env = await finish(simple);
  if (moved) await commit('docs/mine.md', 'mine\n');
  const { from } = await apply(env);
  const applied = git('rev-parse', 'HEAD');
  await commit('docs/later.md', 'later\n');
  await quit(env);
  await edit(run => { delete run.applied; });
  const old = await boot();
  expect(old.run()).toMatchObject({ phase: 'applied', canUndo: true });
  expect(JSON.parse(await readFile(saved(), 'utf8')).run.applied).toEqual({ branch: 'main', from, to: applied, by: 'owner' });
  await undone(old);
  expect(git('diff', '--name-only', from, 'HEAD')).toBe('docs/later.md');
}, 60_000);

it('explains why it can’t undo work that the owner merged, or that Git doesn’t show', async () => {
  const env = await finish(simple);
  git('merge', '--quiet', '--no-ff', '-m', 'By hand', env.run().branch!);
  expect(await env.engine.review()).toBe('applied');
  expect(env.run()).not.toHaveProperty('canUndo');
  await expect(env.review()).rejects.toThrow(/no proof of how this work got into your branch/);
  await quit(env);
  for (const detail of ['main ' + 'f'.repeat(12), 'gone ' + env.run().candidate!.slice(0, 12), '--all ' + env.run().candidate!.slice(0, 12), 'main']) {
    await edit(run => { run.log.push({ seq: run.log.at(-1).seq + 1, at: 1, by: 'owner', kind: 'applied', detail }); });
    const again = await boot();
    expect(again.run(), detail).not.toHaveProperty('canUndo');
    await quit(again);
  }
}, 60_000);

it('never trusts commit names from a saved run that Git doesn’t confirm', async () => {
  const older = git('rev-parse', 'HEAD');
  const owner = await commit('docs/mine.md', 'mine\n');
  const env = await finish(simple);
  await apply(env);
  const later = await commit('docs/later.md', 'later\n');
  const tip = env.run().candidate!, before = state();
  await quit(env);
  const good = await readFile(saved(), 'utf8');
  const wrong: Record<string, (run: Record<string, any>) => void> = {
    'the owner’s own commits': run => { run.applied.from = older; run.applied.to = owner; },
    'more than the run did': run => { run.applied.from = older; },
    'less than the run did': run => { run.applied.from = git('rev-parse', tip + '^'); },
    'a later commit': run => { run.applied.to = later; },
    'a commit that isn’t here': run => { run.applied.to = 'f'.repeat(40); },
    'another result': run => { run.tip = later; run.applied.to = later; },
    'another start': run => { run.pin.commit = older; run.applied.from = older; run.tip = owner; run.applied.to = owner; },
    'another branch': run => { run.applied.branch = 'refs/heads/main'; },
  };
  for (const [name, change] of Object.entries(wrong)) {
    await writeFile(saved(), good);
    await edit(change);
    const env = await boot();
    await expect(env.review(), name).rejects.toThrow(/doesn’t show this work|applied to the branch/);
    await quit(env);
    expect(state()).toEqual(before);
  }
  for (const change of [run => { run.applied.to = '--force'; }, run => { run.applied.by = 'lead'; }, run => { run.undone = 'yes'; }, run => { run.undoing = {}; }] as ((run: Record<string, any>) => void)[]) {
    await writeFile(saved(), good);
    await edit(change);
    const env = await boot();
    expect(env.engine.status()).not.toHaveProperty('run');
    await quit(env);
  }
  // Without the run's own ref nothing ties these commits to it.
  await writeFile(saved(), good);
  git('update-ref', '-d', leadRef(env.run().id));
  await expect((await boot()).review()).rejects.toThrow(/doesn’t show this work/);
}, 60_000);

it('is never done by Full autonomy, also after a restart', async () => {
  const first = await boot();
  await first.engine.setFull(true, true);
  await quit(first);
  const env = await finish(simple);
  expect(env.run().full).toBe(true);
  await apply(env);
  const undo = vi.spyOn(LeadEngine.prototype, 'undo'), review = vi.spyOn(LeadEngine.prototype, 'undoReview');
  const head = git('rev-parse', 'HEAD'), again = await reboot(env);
  await again.engine.setFull(false, undefined);
  await again.engine.setFull(true, true);
  expect([undo.mock.calls, review.mock.calls, git('rev-parse', 'HEAD')]).toEqual([[], [], head]);
  expect(again.ask).not.toHaveBeenCalled();
  expect(again.run()).toMatchObject({ canUndo: true });
}, 60_000);

it('asks in a native prompt that defaults to Cancel, and only in a window the owner is looking at', async () => {
  const state = { focused: true, minimized: false };
  const owner = { isDestroyed: () => false, isVisible: () => true, isFocused: () => state.focused, isMinimized: () => state.minimized };
  const review: Omit<LeadUndoReview, 'id' | 'expires'> = { branch: 'main', from: 'a'.repeat(40), to: 'b'.repeat(40), files: Array.from({ length: 9 }, (_, index) => ({ path: 'src/' + index + '.md' })), later: [] };
  const show = vi.fn(async () => ({ response: 0 }));
  const ask = leadUndoDialog(() => owner, show);
  expect(await ask(review)).toBe(false);
  expect(show).toHaveBeenCalledWith(owner, expect.objectContaining({ defaultId: 0, cancelId: 0, buttons: ['Cancel', 'Undo on my branch'], message: 'Undo the applied work on your branch main?' }));
  expect(show).toHaveBeenCalledWith(owner, expect.objectContaining({ detail: expect.stringMatching(/^9 files will change.*Nothing is pushed\.\nA new commit takes this work out\..*src\/7\.md\n…\n\na{12} → b{12}$/s) }));
  const later = Array.from({ length: 7 }, (_, index) => 'src/' + index + '.md');
  await ask({ ...review, later });
  expect(show).toHaveBeenLastCalledWith(owner, expect.objectContaining({ detail: expect.stringContaining('Later commits also changed these files: src/0.md, src/1.md, src/2.md, src/3.md, src/4.md and 2 more\n') }));
  show.mockResolvedValueOnce({ response: 1 });
  expect(await ask(review)).toBe(true);
  show.mockImplementationOnce(async () => { state.minimized = true; return { response: 1 }; });
  expect(await ask(review)).toBe(false);
  state.focused = false;
  show.mockClear();
  expect(await ask(review)).toBe(false);
  expect(show).not.toHaveBeenCalled();
});
