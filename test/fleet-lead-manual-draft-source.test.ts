import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dialog, type BrowserWindow } from 'electron';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as repository from '../src/main/fleet/goal-review';
import { openLeadManualDraftSource } from '../src/main/fleet/lead-manual-draft-source';

vi.mock('electron', () => ({ dialog: { showOpenDialog: vi.fn() } }));

const origin = 'http://orbit.invalid';
const terms = { goal: 'Update sample exports', parallel: 2, turns: 5, minutes: 15 };
const outline = () => ({ ...terms, tasks: [
  { name: 'Adjust export formatting', scope: 'src/export', after: [] },
  { name: 'Cover output cases', scope: 'test/export', after: [1] },
] });
let root: string;
const git = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=Orbit Fixture',
  '-c', 'user.email=fixture@orbit.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();

function windowFixture(url = origin + '/index.html') {
  const contents = Object.assign(new EventEmitter(), {
    mainFrame: { url }, isDestroyed: () => false, isLoadingMainFrame: () => false,
  });
  const focus = { current: true };
  const window = Object.assign(new EventEmitter(), {
    webContents: contents, isDestroyed: () => false, isFocused: () => focus.current,
  });
  const editor = { revision: 1, terms: { ...terms } };
  return { owner: window as unknown as BrowserWindow, contents, focus, events: window, editor,
    currentEditor: () => editor };
}

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'orbit-manual-lead-source-')));
  for (const scope of ['src/export', 'test/export']) {
    await mkdir(join(root, scope), { recursive: true });
    await writeFile(join(root, scope, 'notes.txt'), 'disposable fixture\n');
  }
  git('init', '--quiet', '--initial-branch=main', '--template=');
  git('add', '.');
  git('commit', '--quiet', '--no-gpg-sign', '-m', 'Synthetic outline project');
  vi.mocked(dialog.showOpenDialog).mockResolvedValue({ canceled: false, filePaths: [root] });
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true, maxRetries: 5 });
});

it('uses the real selected committed scopes without a planner or manual check receipt', async () => {
  const { owner, currentEditor } = windowFixture();
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => { throw Error('unexpected provider request'); });
  const manual = vi.spyOn(repository.GoalReview.prototype, 'check').mockImplementation(async () => { throw Error('unexpected manual receipt'); });
  const source = openLeadManualDraftSource(owner, origin, () => 2, currentEditor)!;
  const before = git('rev-parse', 'HEAD'), status = git('--no-optional-locks', 'status', '--porcelain=v1');
  expect(await source.stage(outline())).toBeUndefined();
  expect(await source.pick()).toBe(true);
  expect(dialog.showOpenDialog).toHaveBeenCalledWith(owner, { properties: ['openDirectory'] });
  expect(await source.stage({ ...outline(), folder: '/other' })).toBeUndefined();
  const outside = outline();
  outside.tasks[1].scope = 'uncommitted';
  await mkdir(join(root, 'uncommitted'));
  expect(await source.stage(outside)).toBeUndefined();
  const entered = outline(), staged = await source.stage(entered);
  expect(staged).toMatchObject({ kind: 'no-planner-called', source: { folder: root, commit: before }, draft: outline() });
  expect(Object.keys(staged!).sort()).toEqual(['draft', 'kind', 'source']);
  entered.tasks[1].name = 'Different work';
  expect(staged!.draft).toEqual(outline());
  expect(await source.read(staged)).toBe(staged);
  expect(await source.read(structuredClone(staged))).toBeUndefined();
  expect(git('rev-parse', 'HEAD')).toBe(before);
  expect(git('--no-optional-locks', 'status', '--porcelain=v1')).toBe(status);
  expect(fetch).not.toHaveBeenCalled();
  expect(manual).not.toHaveBeenCalled();
  source.dispose();
});

it('invalidates the selected source after a committed change, cancel, focus loss or same-directory re-pick', async () => {
  const { owner, events, focus, currentEditor } = windowFixture();
  const source = openLeadManualDraftSource(owner, origin, () => 2, currentEditor)!;
  expect(await source.pick()).toBe(true);
  const first = await source.stage(outline());
  expect(await source.pick()).toBe(true);
  expect(await source.read(first)).toBeUndefined();
  const second = await source.stage(outline());
  focus.current = false;
  events.emit('blur');
  focus.current = true;
  expect(await source.read(second)).toBeUndefined();
  const third = await source.stage(outline());
  git('commit', '--allow-empty', '--quiet', '--no-gpg-sign', '-m', 'Change selected HEAD');
  expect(await source.read(third)).toBeUndefined();
  expect(await source.stage(outline())).toBeUndefined();
  expect(await source.pick()).toBe(true);
  const fourth = await source.stage(outline());
  vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({ canceled: true, filePaths: [] });
  expect(await source.pick()).toBe(false);
  expect(await source.read(fourth)).toBeUndefined();
  expect(await source.stage(outline())).toBeUndefined();
  source.dispose();
});

it('refuses a stale real Git pin response after the main document navigates', async () => {
  const { owner, contents, currentEditor } = windowFixture();
  const source = openLeadManualDraftSource(owner, origin, () => 2, currentEditor)!;
  expect(await source.pick()).toBe(true);
  const held = holdPinReadback();
  const pending = source.stage(outline());
  await Promise.race([held.read, pending.then(() => { throw Error('did not reach the pinned readback'); })]);
  contents.emit('did-start-navigation', { isMainFrame: true });
  held.letReturn();
  expect(await pending).toBeUndefined();
  expect(await source.pick()).toBe(false);
  expect(openLeadManualDraftSource(windowFixture('http://elsewhere.invalid/index.html').owner, origin, () => 2, currentEditor)).toBeUndefined();
});

it('refuses unknown or changed capacity at readback rather than presenting an unchecked outline', async () => {
  const capacity = vi.fn(() => 2);
  const { owner, currentEditor } = windowFixture();
  const source = openLeadManualDraftSource(owner, origin, capacity, currentEditor)!;
  expect(await source.pick()).toBe(true);
  capacity.mockReturnValueOnce(2).mockReturnValueOnce(NaN);
  expect(await source.stage(outline())).toBeUndefined();
  const staged = await source.stage(outline());
  expect(staged).toBeDefined();
  capacity.mockReturnValueOnce(Infinity);
  expect(await source.read(staged)).toBeUndefined();
  expect(await source.read(staged)).toBeUndefined();
  source.dispose();
});

function holdPinReadback() {
  const original = repository.pinProject;
  let letReturn!: () => void, entered!: () => void;
  const release = new Promise<void>(resolve => { letReturn = resolve; });
  const read = new Promise<void>(resolve => { entered = resolve; });
  vi.spyOn(repository, 'pinProject').mockImplementationOnce(async (...args) => {
    const pinned = await original(...args);
    entered();
    await release;
    return pinned;
  });
  return { letReturn, read };
}

it('does not let a proposal supply the owner baseline and rechecks the immutable owner editor across real Git awaits', async () => {
  const { owner, currentEditor, editor } = windowFixture();
  const source = openLeadManualDraftSource(owner, origin, () => 2, currentEditor)!;
  expect(await source.pick()).toBe(true);
  expect(await source.stage({ ...outline(), goal: 'A different goal' })).toBeUndefined();
  expect(await source.stage({ ...outline(), turns: 6 })).toBeUndefined();

  const holdStage = holdPinReadback();
  const pending = source.stage(outline());
  await Promise.race([holdStage.read, pending.then(() => { throw Error('did not reach the pinned readback'); })]);
  editor.terms.goal = 'Changed while staging';
  holdStage.letReturn();
  expect(await pending).toBeUndefined();
  editor.terms.goal = terms.goal;
  expect(await source.stage(outline())).toBeUndefined();

  editor.revision = 2;
  const staged = await source.stage(outline());
  expect(staged).toBeDefined();
  const holdRead = holdPinReadback();
  const reading = source.read(staged);
  await Promise.race([holdRead.read, reading.then(() => { throw Error('did not reach the pinned readback'); })]);
  editor.revision = 3; // A later owner revision with otherwise identical text.
  holdRead.letReturn();
  expect(await reading).toBeUndefined();
  expect(await source.read(staged)).toBeUndefined();
  editor.revision = 2;
  expect(await source.stage(outline())).toBeUndefined();
  editor.revision = 3;
  expect(await source.stage(outline())).toBeDefined();
  source.dispose();
});

it('cannot let a late native picker replace a newer confirmed selection and observation', async () => {
  const { owner, currentEditor } = windowFixture();
  const source = openLeadManualDraftSource(owner, origin, () => 2, currentEditor)!;
  let finish!: (result: Awaited<ReturnType<typeof dialog.showOpenDialog>>) => void;
  const delayed = new Promise<Awaited<ReturnType<typeof dialog.showOpenDialog>>>(resolve => { finish = resolve; });
  vi.mocked(dialog.showOpenDialog).mockReturnValueOnce(delayed);
  const older = source.pick();
  expect(await source.pick()).toBe(true);
  const staged = await source.stage(outline());
  expect(staged).toBeDefined();
  finish({ canceled: false, filePaths: [root] });
  expect(await older).toBe(false);
  expect(await source.read(staged)).toBe(staged);
  source.dispose();
});
