import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ safeStorage: {} }));
/** Makes saving the run take this long, like a busy disk. */
const disk = vi.hoisted(() => ({ delay: 0, saves: 0, held: (_save: number, _text: string): boolean => false,
  /** Runs with each saved text before it replaces the last one. */
  before: undefined as ((text: string) => void | Promise<void>) | undefined }));
/** Runs before Pagoda checks whether an accepted result can join the others. */
const joins = vi.hoisted(() => ({ before: undefined as (() => void | Promise<void>) | undefined }));
vi.mock('node:fs/promises', async original => {
  const real = await original<typeof import('node:fs/promises')>();
  return { ...real, rename: async (from: string, to: string) => {
    if (disk.delay && String(to).endsWith('fleet-lead.json')) await new Promise(done => setTimeout(done, disk.delay));
    const text = String(to).endsWith('fleet-lead.json') ? await real.readFile(from, 'utf8') : undefined;
    if (text !== undefined) await disk.before?.(text);
    if (text !== undefined && disk.held(++disk.saves, text)) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });
    return real.rename(from, to);
  } };
});
vi.mock('../src/main/fleet/lead-git', async original => {
  const real = await original<typeof import('../src/main/fleet/lead-git')>();
  return { ...real, clashes: async (...args: Parameters<typeof real.clashes>) => { await joins.before?.(); return real.clashes(...args); } };
});
import { leadLimits, type LeadModel, type LeadStartInput } from '../src/fleet-lead';
import { Fleet, type TurnRequest, type TurnResult } from '../src/main/fleet/fleet';
import { KeyPool, fingerprintOf } from '../src/main/fleet/keys';
import { markStep } from '../src/main/fleet/monitor';
import type { CheckRunner } from '../src/main/fleet/lead-check';
import { noteOllama } from '../src/main/ollama-cloud';
import { leadFacts, type LeadFacts } from '../src/main/fleet/lead-models';
import { earlierChange, leadRef } from '../src/main/fleet/lead-git';
import { Workspace } from '../src/main/workspace';
import { LeadEngine, parseSaved, type LeadMessage, type LeadReply } from '../src/main/fleet/lead-engine';
import { HttpStatusError } from '../src/main/provider';

let directory: string, root: string, data: string;
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const open: { engine: LeadEngine; fleet: Fleet }[] = [];
/** What the drive reports as free. Nothing here depends on the space on this PC. */
let free: number | undefined;

type Work = (request: TurnRequest) => Promise<Partial<TurnResult> | void>;
type Ask = (messages: LeadMessage[], use: LeadModel) => LeadReply | Promise<LeadReply>;
const plan = (...tasks: { name: string; folder: string; after?: number[]; role?: string; model?: number; why?: string; done?: string[] }[]) => JSON.stringify({ tasks: tasks.map(task => ({ after: [], ...(task.role === 'scout' ? {} : { done: [task.name + ' is in the change'] }), ...task })) });
const apart = plan({ name: 'Add the receipt column', folder: 'src' }, { name: 'Cover the receipt column', folder: 'test' });
const accept = '{"accept":true,"reason":"Matches the task."}';
const isPlan = (messages: LeadMessage[]) => messages[0].content.startsWith('You lead a small team');
const isReview = (messages: LeadMessage[]) => messages[0].content.startsWith('You review');
/** The one request about all finished work together. Kept apart from `asked`, so tests about single tasks read as before. */
const isWhole = (messages: LeadMessage[]) => messages[0].content.startsWith('You check the finished work');
const agreeWhole: Ask = () => ({ text: '{"accept":true,"reason":"The parts fit."}', costMicros: 0 });
let whole = agreeWhole;

/** One Pagoda process: its own Fleet and lead, sharing only the data folder with the next one. */
async function boot(work: Work, ask: Ask, provider: 'lmstudio' | 'openai' = 'lmstudio', now = Date.now, checks?: (directory: string) => Promise<CheckRunner>, facts?: (use: LeadModel) => LeadFacts, elsewhere?: () => Promise<unknown>) {
  const pool = new KeyPool();
  if (provider === 'openai') for (const key of ['a', 'b', 'c']) pool.add({ provider, secretFingerprint: fingerprintOf(key), mask: '••••' + key, label: key });
  const fleet = new Fleet({ pool, concurrency: 3, runTurn: async request => ({ text: 'Finished this part.\nSTATUS: DONE', tokens: 10, costMicros: request.task.provider === 'lmstudio' ? 0 : 5_000, ...await work(request) }) });
  const asked: LeadMessage[][] = [], wholes: LeadMessage[][] = [];
  const approve = vi.fn();
  // Nothing here asks a program that happens to run on this PC.
  const known = leadFacts(async () => { throw new Error('offline'); });
  const engine = new LeadEngine({ fleet, directory: data, approve, facts: async use => facts?.(use) ?? known(use), free: async () => free, picture: bytes => { if (String(bytes) === 'broken') throw new Error('Pagoda can’t read this screenshot.'); return Buffer.from('small ' + bytes); }, ...(checks ? { checks } : {}), ...(elsewhere ? { elsewhere } : {}), changed: () => {}, now: () => now(),
    ask: async (use, messages) => { (isWhole(messages) ? wholes : asked).push(messages); return (isWhole(messages) ? whole : ask)(messages, use); } });
  await engine.load();
  fleet.start(5);
  engine.picked(root);
  const env = { engine, fleet, asked, wholes, approve, run: () => engine.status().run! };
  open.push(env);
  return env;
}
type Env = Awaited<ReturnType<typeof boot>>;

const until = (check: () => unknown) => vi.waitFor(async () => { if (!await check()) throw new Error('Still waiting.'); }, { timeout: 30_000, interval: 10 });
const phase = async (env: Env, value: string) => {
  await until(() => env.run()?.phase === value || (['failed', 'stopped'].includes(env.run()?.phase) && env.run().phase));
  expect(env.run().phase, env.run().problem).toBe(value);
};
const input = (patch: Partial<LeadStartInput> = {}): LeadStartInput => ({ goal: 'Add a receipt column', folder: root, provider: 'lmstudio', model: 'local/reader-7b', capUsd: 1, ...patch });
async function begin(env: Env, patch?: Partial<LeadStartInput>) {
  await env.engine.start(input(patch));
  await phase(env, 'plan-review');
  await env.engine.approve(env.run().revision, 'owner');
}
/** Stand-in for closing the PC mid-turn: nothing gets a chance to finish or tidy up. */
async function quit(env: Env) {
  const closing = env.engine.dispose();
  env.fleet.dispose();
  await closing;
}
const write = (request: TurnRequest, name: string, text: string) => writeFile(join(request.task.workspace!, name), text);
const kinds = (env: Env) => env.run().log.map(entry => entry.kind);
const states = (env: Env) => env.run().tasks.map(task => task.state);

beforeEach(async () => {
  free = undefined;
  directory = await realpath(await mkdtemp(join(tmpdir(), 'orbit-lead-engine-')));
  root = join(directory, 'Receipts');
  data = join(directory, 'data');
  await mkdir(root);
  await mkdir(data);
  git('init', '--quiet', '--initial-branch=main');
  git('config', 'user.name', 'Orcaonmars');
  git('config', 'user.email', '338427511+orcaonmars@users.noreply.github.com');
  git('config', 'core.autocrlf', 'false');
  for (const scope of ['src', 'test', 'docs']) {
    await mkdir(join(root, scope));
    await writeFile(join(root, scope, 'notes.md'), 'first line\n');
  }
  git('add', '-A');
  git('commit', '--quiet', '-m', 'First column');
});
afterEach(async () => {
  Object.assign(disk, { delay: 0, saves: 0, held: () => false, before: undefined });
  joins.before = undefined;
  whole = agreeWhole;
  vi.restoreAllMocks();
  for (const env of open.splice(0)) { await quit(env as Env).catch(() => undefined); }
  await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

it('goes from a goal to a candidate branch and changes the owner’s branch only after a fresh PC review', async () => {
  const base = git('rev-parse', 'HEAD');
  await writeFile(join(root, 'docs', 'notes.md'), 'owner draft\n');
  const env = await boot(async request => write(request, 'new.md', request.task.title + '\n'), messages => ({ text: isPlan(messages) ? apart : accept }));
  await env.engine.start(input());
  await phase(env, 'plan-review');
  expect(env.run()).toMatchObject({ commit: base, tasks: [{ scope: 'src', state: 'waiting' }, { scope: 'test', state: 'waiting' }] });
  expect(env.fleet.snapshot().tasks).toHaveLength(0);
  await expect(env.engine.approve('another-plan', 'owner')).rejects.toThrow(/plan changed/);
  await expect(env.engine.approve(env.run().revision, 'lead')).rejects.toThrow(/Review this plan/);

  await env.engine.approve(env.run().revision, 'owner');
  await phase(env, 'ready');
  const { branch, candidate } = env.run();
  expect(states(env)).toEqual(['done', 'done']);
  expect(git('rev-parse', branch!)).toBe(candidate);
  expect(git('merge-base', branch!, 'main')).toBe(base);
  expect(git('show', branch + ':src/new.md')).toBe('Add the receipt column');
  expect(git('show', branch + ':test/new.md')).toBe('Cover the receipt column');
  expect([git('rev-parse', 'main'), git('branch', '--show-current')]).toEqual([base, 'main']);
  expect(existsSync(join(root, 'src', 'new.md'))).toBe(false);

  const review = await env.engine.review();
  if (review === 'applied') throw new Error('Nothing was applied yet.');
  expect(review).toMatchObject({ branch: 'main', from: base, to: candidate, moved: false });
  expect(review.files.map(item => item.path)).toEqual(['src/new.md', 'test/new.md']);
  expect(git('rev-parse', 'main')).toBe(base);
  expect(await env.engine.apply(review.id, async () => false)).toBe(false);
  expect(git('rev-parse', 'main')).toBe(base);
  await expect(env.engine.apply(review.id, async () => true)).rejects.toThrow(/Review the changes again/);

  const fresh = await env.engine.review();
  expect(await env.engine.apply((fresh as { id: string }).id, async () => true)).toBe(true);
  expect(git('rev-parse', 'main')).toBe(candidate);
  expect(await readFile(join(root, 'src', 'new.md'), 'utf8')).toBe('Add the receipt column\n');
  expect(await readFile(join(root, 'docs', 'notes.md'), 'utf8')).toBe('owner draft\n');
  expect(env.run().phase).toBe('applied');
  await env.engine.dismiss();
  expect(env.engine.status().run).toBeUndefined();
  expect(git('worktree', 'list').split('\n')).toHaveLength(1);
  expect(git('for-each-ref', 'refs/orbit')).toBe('');
  expect(env.fleet.snapshot().tasks).toHaveLength(0);
}, 60_000);

it('lets the lead keep a small goal as one task, and says why', async () => {
  const env = await boot(async request => write(request, 'new.md', 'column\n'), messages => ({ text: isPlan(messages)
    ? JSON.stringify({ single: 'One small change in one file.', tasks: [{ name: 'Add the receipt column', folder: 'src', after: [], done: ['The column is added'] }] }) : accept }));
  await env.engine.start(input());
  await phase(env, 'plan-review');
  expect(env.asked.filter(isPlan)[0][0].content).toContain('Use one task when the goal is small');
  expect(env.run().tasks).toHaveLength(1);
  expect(env.run().log.find(entry => entry.kind === 'plan-drafted')).toMatchObject({ detail: 'One task: One small change in one file.' });
  await env.engine.approve(env.run().revision, 'owner');
  await phase(env, 'ready');
  expect(states(env)).toEqual(['done']);
  expect(git('show', env.run().branch + ':src/new.md')).toBe('column');
  // A single task's own review saw everything, so nothing is reviewed twice.
  expect(env.wholes).toHaveLength(0);
}, 60_000);

it('asks once more for a plan without a finish line, then tells the worker and the reviewer what done means', async () => {
  const goals: string[] = [];
  let plans = 0;
  const env = await boot(async request => { goals.push(request.task.goal); await write(request, 'new.md', request.task.title + '\n'); }, messages => ({ text: !isPlan(messages) ? accept
    : ++plans === 1 ? plan({ name: 'Add the receipt column', folder: 'src', done: [] }, { name: 'Cover it', folder: 'test' }) : apart }));
  await env.engine.start(input());
  await phase(env, 'plan-review');
  expect(plans).toBe(2);
  expect(env.asked.filter(isPlan)[1][1].content).toContain('task 1 needs "done"');
  expect(env.run().tasks.map((task: { done?: string[] }) => task.done)).toEqual([['Add the receipt column is in the change'], ['Cover the receipt column is in the change']]);
  await env.engine.approve(env.run().revision, 'owner');
  await phase(env, 'ready');
  expect(goals.find(goal => goal.includes('Your part: Add the receipt column'))).toContain('Done when:\n- Add the receipt column is in the change');
  const review = env.asked.filter(isReview).find(messages => messages[1].content.includes('Task: Add the receipt column'))!;
  expect(review[0].content).toContain('Reject if any point is not met');
  expect(review[1].content).toContain('Done when:\n- Add the receipt column is in the change');
}, 60_000);

it('checks the drive before a model is asked, before each copy and before a full checkout', async () => {
  const work = vi.fn(async (request: TurnRequest) => write(request, 'new.md', 'text\n'));
  const env = await boot(work, messages => ({ text: isPlan(messages) ? apart : accept }), 'lmstudio', Date.now, async () => ({ run: async () => ({ state: 'completed', output: '', exitCode: 0 }) as never, close: async () => {} }));
  free = 100 * 1024 * 1024;
  await expect(env.engine.start(input())).rejects.toThrow(/^Only 100 MB is free on .+ needs about 500 MB/);
  expect(env.asked).toHaveLength(0);
  expect(env.engine.status().run).toBeUndefined();

  free = 600 * 1024 * 1024;
  await env.engine.start(input());
  await phase(env, 'plan-review');
  free = 1024;
  await env.engine.approve(env.run().revision, 'owner');
  await until(() => env.run().phase === 'failed');
  expect(work).not.toHaveBeenCalled();
  expect(env.run().tasks[0].note).toMatch(/^Only 0 MB is free/);

  free = 600 * 1024 * 1024;
  await begin(env);
  await phase(env, 'ready');
  free = 1024;
  await env.engine.check(['npm.cmd test']);
  await until(() => env.run().check?.state === 'failed');
  expect(env.run().check?.problem).toMatch(/^Only 0 MB is free/);
  expect(git('worktree', 'list').split('\n')).toHaveLength(1);
}, 60_000);

it('keeps an interrupted run when the drive is full, and continues once there is room', async () => {
  const first = await boot(async request => { await new Promise((_, reject) => request.signal.addEventListener('abort', () => reject(new Error('closed')))); }, () => ({ text: apart }));
  await begin(first);
  await until(() => first.fleet.snapshot().totals.running);
  await quit(first);
  const second = await boot(async request => write(request, 'new.md', 'text\n'), () => ({ text: accept }));
  free = 1024;
  await expect(second.engine.resume('owner')).rejects.toThrow(/Free some space/);
  expect(second.run().phase).toBe('interrupted');
  free = undefined;
  await second.engine.resume('owner');
  await phase(second, 'ready');
}, 60_000);

it('refuses a result with a link that leads outside, sends none of it to a reviewer and goes on in a new copy', async () => {
  const outside = join(directory, 'outside'), reviews: string[] = [], roots: string[] = [];
  await mkdir(outside);
  await writeFile(join(outside, 'private.md'), 'made-up private text\n');
  const env = await boot(async request => {
    if (request.task.group!.scope === 'src' && roots.push(request.task.workspace!) === 1) await symlink(outside, join(request.task.workspace!, 'far'), 'junction');
    await write(request, 'new.md', 'new\n');
  }, messages => { if (isReview(messages)) reviews.push(messages[1].content); return { text: isPlan(messages) ? apart : accept }; });
  await begin(env);
  await phase(env, 'ready');
  expect(reviews.join()).not.toMatch(/private|far/);
  expect(git('ls-tree', '-r', '--name-only', env.run().branch!, 'src').split('\n')).toEqual(['src/new.md', 'src/notes.md']);
  expect(roots).toHaveLength(2);
  expect(existsSync(roots[0])).toBe(false);
  expect(env.run().log.find(entry => entry.kind === 'worker-failed')?.detail).toBe('Pagoda stopped at a link that leads out of this task’s copy: src/far');
  await env.engine.dismiss();
  expect(await readFile(join(outside, 'private.md'), 'utf8')).toBe('made-up private text\n');
}, 60_000);

it('retries a worker that fails halfway and never keeps its half-finished files', async () => {
  let attempts = 0;
  const env = await boot(async request => {
    if (request.task.title.startsWith('Cover')) return write(request, 'new.md', 'test\n');
    if (++attempts === 1) {
      await write(request, 'half.md', 'half done\n');
      return { text: '', tokens: 0 };
    }
    await write(request, 'new.md', 'whole\n');
  }, messages => ({ text: isPlan(messages) ? apart : accept }));
  await begin(env);
  await phase(env, 'ready');
  expect(env.run().tasks[0]).toMatchObject({ state: 'done', attempt: 2 });
  expect(kinds(env)).toEqual(expect.arrayContaining(['worker-failed', 'worker-retry']));
  expect(git('ls-tree', '-r', '--name-only', env.run().branch!).split('\n')).toEqual(['docs/notes.md', 'src/new.md', 'src/notes.md', 'test/new.md', 'test/notes.md']);
}, 60_000);

it('uses up no attempt when another program holds the saved run for a moment', async () => {
  // Every save finds the file held once.
  disk.held = save => save % 2 === 1;
  let attempts = 0;
  const env = await boot(async request => {
    if (request.task.title.startsWith('Add') && ++attempts === 1) return { text: '', tokens: 0 };
    await write(request, 'new.md', 'whole\n');
  }, messages => ({ text: isPlan(messages) ? apart : accept }));
  await begin(env);
  await phase(env, 'ready');
  expect(states(env)).toEqual(['done', 'done']);
  expect(env.run().tasks[0].attempt).toBe(2);
  expect(kinds(env).filter(kind => kind === 'worker-failed')).toHaveLength(1);
}, 60_000);

it('does not blame a worker, charge its cap or pick a stronger model when this PC cannot prepare its copy', async () => {
  const work = vi.fn(async (request: TurnRequest) => write(request, 'new.md', 'text\n'));
  const env = await boot(work, () => ({ text: plan({ name: 'A', folder: 'src', model: 1 }, { name: 'B', folder: 'test', model: 1 }), costMicros: 1_000 }), 'openai');
  await env.engine.start(input({ provider: 'openai', model: 'gpt-5-mini', models: [{ provider: 'openai', model: 'gpt-5-mini' }, { provider: 'openai', model: 'gpt-5' }] }));
  await phase(env, 'plan-review');
  const spent = env.run().spentMicros;
  // A file where the folder for the copies has to go.
  await writeFile(join(data, 'fleet-lead-' + env.run().id), 'in the way');
  await env.engine.approve(env.run().revision, 'owner');
  await until(() => env.run().phase === 'failed');
  expect(work).not.toHaveBeenCalled();
  expect(states(env)).toEqual(['failed', 'failed']);
  expect(env.run().spentMicros).toBe(spent);
  expect(kinds(env)).not.toContain('model-raised');
  expect(kinds(env)).not.toContain('model-asked');
}, 60_000);

const twoModels: Partial<LeadStartInput> = { provider: 'openai', model: 'gpt-5-mini', models: [{ provider: 'openai', model: 'gpt-5-mini' }, { provider: 'openai', model: 'gpt-5' }] };

it.each(['create', 'save'])('ends the run when every worker start fails at %s', async point => {
  const work = vi.fn(async () => {});
  const env = await boot(work, () => ({ text: plan({ name: 'A', folder: 'src', model: 1 }, { name: 'B', folder: 'test', model: 1 }), costMicros: 1_000 }), 'openai');
  await env.engine.start(input(twoModels));
  await phase(env, 'plan-review');
  const spent = env.run().spentMicros;
  const create = vi.spyOn(env.fleet, 'create');
  if (point === 'create') create.mockImplementation(() => { throw new Error('Fleet refused this worker.'); });
  await env.engine.approve(env.run().revision, 'owner');
  if (point === 'save') disk.held = () => true;
  await until(() => env.run().phase === 'failed');
  expect(states(env)).toEqual(['failed', 'failed']);
  expect(env.run().tasks.map(task => task.attempt)).toEqual([0, 0]);
  // Each task tries three times before it gives up. Any other step on this PC that fails first, like preparing the copy, is one
  // of those tries, so on a slow Windows runner a task can reach create only twice.
  if (point === 'create') {
    for (const name of ['A', 'B']) expect(create.mock.calls.filter(([options]) => options.title === name).length).toBeOneOf([2, 3]);
  } else expect(create).not.toHaveBeenCalled();
  expect(work).not.toHaveBeenCalled();
  expect(env.run().spentMicros).toBe(spent);
  for (const kind of ['model-raised', 'model-asked']) expect(kinds(env)).not.toContain(kind);
}, 60_000);

it('ends when the copy of a finished worker can never be read', async () => {
  let reviews = 0;
  const env = await boot(async request => {
    await write(request, 'new.md', 'text\n');
    if (request.task.title === 'A') await rm(join(request.task.workspace!, '..', '.git'));
  }, messages => ({ text: isPlan(messages) ? plan({ name: 'A', folder: 'src' }, { name: 'B', folder: 'test' }) : (reviews++, accept) }));
  await begin(env);
  await phase(env, 'ready');
  expect(states(env)).toEqual(['failed', 'done']);
  expect(env.run().tasks[0].attempt).toBe(1);
  expect(reviews).toBe(1);
}, 60_000);

it('keeps finished work for another review when the worker for its fix cannot start', async () => {
  const work = vi.fn(async (request: TurnRequest) => write(request, 'new.md', request.task.goal.includes('fix these points') ? 'fixed\n' : 'first\n'));
  let rejected = false;
  const env = await boot(work, messages => {
    if (isPlan(messages)) return { text: plan({ name: 'A', folder: 'src' }, { name: 'B', folder: 'test', after: [1] }) };
    return { text: messages[1].content.includes('+first') && messages[1].content.includes('Task: A') ? (rejected = true, '{"accept":false,"reason":"No title."}') : accept };
  });
  const create = env.fleet.create.bind(env.fleet);
  let refused = 0;
  vi.spyOn(env.fleet, 'create').mockImplementation(task => { if (rejected && !refused++) throw new Error('Fleet refused this worker.'); return create(task); });
  await begin(env);
  await phase(env, 'ready');
  expect(refused).toBeGreaterThan(0);
  expect(work.mock.calls.map(([request]) => [request.task.title, request.task.goal.includes('fix these points')])).toEqual([['A', false], ['A', true], ['B', false]]);
  expect(git('show', env.run().branch + ':src/new.md')).toBe('fixed');
}, 60_000);

it('lists the finished versions of a race that was stopped before one was kept', async () => {
  const env = await boot(async request => write(request, 'new.md', 'by ' + request.task.model + '\n'),
    messages => ({ text: isPlan(messages) ? plan({ name: 'A', folder: 'src', model: 1 }, { name: 'B', folder: 'test', model: 1, after: [1] }) : accept, costMicros: 10 }), 'openai');
  await env.engine.start(input(twoModels));
  await phase(env, 'plan-review');
  await env.engine.race(env.run().revision, 1, [0, 1], 'owner');
  await env.engine.approve(env.run().revision, 'owner');
  await until(() => states(env).filter(state => state === 'entered').length === 2);
  await env.engine.stop('owner');
  const { copies } = await env.engine.closing();
  expect(copies).toMatchObject([{ name: 'A', model: 'gpt-5-mini', files: ['src/new.md'] }, { name: 'A', model: 'gpt-5', files: ['src/new.md'] }]);
  expect(copies.map(copy => git('show', copy.commit + ':src/new.md'))).toEqual(['by gpt-5-mini', 'by gpt-5']);
}, 60_000);

it('keeps an unfinished copy until its retry has a new one', async () => {
  const env = await boot(async request => {
    if (request.task.title !== 'A') return write(request, 'new.md', 'x\n');
    await write(request, 'half.md', 'half done\n');
    free = 1024;
    return { text: '', tokens: 0 };
  }, messages => ({ text: isPlan(messages) ? plan({ name: 'A', folder: 'src' }, { name: 'B', folder: 'test' }) : accept }));
  await begin(env);
  await until(() => ['ready', 'failed'].includes(env.run().phase));
  expect(states(env)[0]).toBe('failed');
  const copy = (await env.engine.closing()).copies.find(item => item.name === 'A')!;
  expect(copy.files).toEqual(['src/half.md']);
  expect(await readFile(join(copy.root!, 'half.md'), 'utf8')).toBe('half done\n');
}, 60_000);

it.each(['owner', 'reviewer'])('tells a worker that takes over what the %s asked to change', async from => {
  let release!: () => void, busy = false, rejected = from === 'owner';
  const held = new Promise<void>(done => { release = done; });
  const goals: string[] = [];
  const env = await boot(async request => {
    if (!request.task.goal.includes('Add a currency') && request.task.model !== 'gpt-5') return write(request, 'new.md', 'x\n');
    goals.push(request.task.goal);
    await write(request, 'more.md', request.task.model + '\n');
    if (request.task.model === 'gpt-5-mini') { busy = true; await held; return { text: 'Half.' }; }
  }, messages => {
    if (isPlan(messages)) return { text: plan({ name: 'A', folder: 'src', model: 1 }, { name: 'B', folder: 'test', model: 1 }), costMicros: 10 };
    if (rejected || !messages[1].content.includes('Task: A')) return { text: accept, costMicros: 10 };
    rejected = true;
    return { text: '{"accept":false,"reason":"Not done.","findings":["src/new.md: Add a currency."]}', costMicros: 10 };
  }, 'openai');
  await begin(env, { ...twoModels, capUsd: 5 });
  if (from === 'owner') {
    await phase(env, 'ready');
    await env.engine.sendBack(1, 'Add a currency.', false, 'owner');
  }
  await until(() => busy);
  await env.engine.assign(undefined, 1, 1, 'owner');
  release();
  await phase(env, 'ready');
  expect(goals).toHaveLength(2);
  expect(goals[1]).toContain('Add a currency');
  expect(goals[1]).toContain('Another worker started this task in the same copy');
}, 60_000);

it.each([['a fix', false], ['a fix', true], ['another model', false]])('continues in the same copy when %s waits for a higher cap (restart %s)', async (next, restart) => {
  const starts: boolean[] = [];
  const goals: string[] = [];
  let reviews = 0, busy = false, release!: () => void;
  const held = new Promise<void>(done => { release = done; });
  const work: Work = async request => {
    if (request.task.title !== 'A') return write(request, 'new.md', 'x\n');
    starts.push(await readFile(join(request.task.workspace!, 'whole.md')).then(() => true, () => false));
    goals.push(request.task.goal);
    await write(request, 'whole.md', 'x' + starts.length + '\n');
    if (next === 'another model' && starts.length === 1) { busy = true; await held; return { text: 'Half.', costMicros: 60_000 }; }
    return { costMicros: starts.length === 1 ? 60_000 : 1_000 };
  };
  const ask: Ask = messages => ({ text: isPlan(messages) ? plan({ name: 'A', folder: 'src', model: 1 }, { name: 'B', folder: 'test', model: 1, after: [1] })
    : next === 'a fix' && !reviews++ ? '{"accept":false,"reason":"No title.","findings":["src/whole.md: add a title"]}' : accept, costMicros: 10 });
  let env = await boot(work, ask, 'openai');
  await begin(env, { ...twoModels, capUsd: 0.08 });
  if (next === 'another model') {
    await until(() => busy);
    await env.engine.assign(undefined, 1, 1, 'owner');
    release();
  }
  await until(() => states(env)[0] === 'capped' && !env.run().tasks[0].taskId);
  if (restart) {
    await quit(env);
    env = await boot(work, ask, 'openai');
  }
  await env.engine.raiseCap(1, env.run().tasks[0].capped!.raise, 'owner');
  if (restart) await env.engine.resume('owner');
  await until(() => starts.length === 2);
  expect(starts).toEqual([false, true]);
  expect(goals[1]).toContain(next === 'a fix' ? 'src/whole.md: add a title' : 'Files changed so far: whole.md');
}, 60_000);

it.each(['deleted', 'moved'])('starts afresh when the folder to continue in was %s, and keeps files that are left', async how => {
  let starts = 0, reviews = 0;
  const env = await boot(async request => { if (request.task.title === 'A') starts++; await write(request, 'new.md', 'x\n'); return { costMicros: starts === 1 ? 60_000 : 1_000 }; },
    messages => ({ text: isPlan(messages) ? plan({ name: 'A', folder: 'src', model: 1 }, { name: 'B', folder: 'test', model: 1, after: [1] }) : !reviews++ ? '{"accept":false,"reason":"No title."}' : accept, costMicros: 10 }), 'openai');
  const saved = async () => JSON.parse(await readFile(join(data, 'fleet-lead.json'), 'utf8')).run;
  await begin(env, { ...twoModels, capUsd: 0.08 });
  await until(() => states(env)[0] === 'capped' && !env.run().tasks[0].taskId);
  const copy = (await saved()).tasks[0].root;
  if (how === 'moved') await rename(join(copy, 'src'), join(copy, 'elsewhere'));
  else await rm(join(copy, 'src'), { recursive: true, force: true, maxRetries: 5 });
  await env.engine.raiseCap(1, env.run().tasks[0].capped!.raise, 'owner');
  await phase(env, 'ready');
  expect(starts).toBe(2);
  // Only a copy that still holds files is worth asking about.
  expect((await env.engine.closing()).copies.map(item => item.root)).toEqual(how === 'moved' ? [copy] : []);
  await env.engine.dismiss();
  expect(existsSync(copy)).toBe(false);
  expect(git('worktree', 'list').split('\n')).toHaveLength(1);
}, 60_000);

it('keeps workers in one folder apart while one of them retries its start', async () => {
  let active = 0, most = 0;
  const env = await boot(async request => {
    most = Math.max(most, ++active);
    await new Promise(resolve => setTimeout(resolve, 100));
    await write(request, request.task.title + '.md', 'text\n');
    active--;
  }, messages => ({ text: isPlan(messages) ? plan({ name: 'A', folder: 'src' }, { name: 'B', folder: 'src' }) : accept }));
  const create = env.fleet.create.bind(env.fleet);
  const started: string[] = [];
  let refused = 0;
  vi.spyOn(env.fleet, 'create').mockImplementation(task => { if (++refused <= 2) throw new Error('Fleet refused this worker.'); started.push(task.title!); return create(task); });
  await begin(env);
  await phase(env, 'ready');
  // A starts at its third try, and B is neither held up for good nor started beside it.
  expect([started, states(env), most]).toEqual([['A', 'B'], ['done', 'done'], 1]);
}, 60_000);

it('lets the other worker in the folder go on when one can never start', async () => {
  const env = await boot(async request => write(request, 'new.md', 'text\n'), messages => ({ text: isPlan(messages) ? plan({ name: 'A', folder: 'src' }, { name: 'B', folder: 'src' }) : accept }));
  const create = env.fleet.create.bind(env.fleet);
  vi.spyOn(env.fleet, 'create').mockImplementation(task => { if (task.title === 'A') throw new Error('Fleet refused this worker.'); return create(task); });
  await begin(env);
  await phase(env, 'ready');
  expect(states(env)).toEqual(['failed', 'done']);
}, 60_000);

it('treats a result reviewed again after a restart like any other: no changes, and work built on an older version', async () => {
  const goal = plan({ name: 'Schema', folder: 'src' }, { name: 'Reader', folder: 'test', after: [1] }, { name: 'Silent', folder: 'docs', after: [2] });
  const first = await boot(async request => { if (request.task.title !== 'Silent') await write(request, 'new.md', request.task.goal.includes('Add a currency') ? 'currency\n' : 'text\n'); }, messages => ({ text: isPlan(messages) ? goal : accept }));
  await begin(first);
  await phase(first, 'ready');
  await first.engine.sendBack(1, 'Add a currency.', false, 'owner');
  await until(() => first.run().tasks[0].state === 'running');
  await phase(first, 'ready');
  expect(await first.engine.review()).toMatchObject({ open: [{ task: 2, outdatedBy: 1 }, { task: 3, state: 'unchanged' }] });
  await quit(first);

  // Put the last two steps back to the moment before their reviews ended.
  const path = join(data, 'fleet-lead.json');
  const saved = JSON.parse(await readFile(path, 'utf8'));
  const copy = join(data, 'fleet-lead-' + saved.run.id, 'copy');
  git('worktree', 'add', '--quiet', '--detach', copy, saved.run.tip);
  Object.assign(saved.run, { phase: 'running', branch: undefined, shown: undefined });
  Object.assign(saved.run.tasks[2], { state: 'reviewing', root: copy, base: saved.run.tip });
  await writeFile(path, JSON.stringify(saved));
  const work = vi.fn(async () => {});
  const second = await boot(work, () => ({ text: accept }));
  git('update-ref', '-d', 'refs/heads/orbit/lead-' + saved.run.id.slice(0, 8));
  await second.engine.resume('owner');
  await phase(second, 'ready');
  expect(work).not.toHaveBeenCalled();
  expect(second.run().log.at(-2)).toMatchObject({ kind: 'no-changes', task: 3 });
  expect(await second.engine.review()).toMatchObject({ open: [{ task: 2, outdatedBy: 1 }, { task: 3, state: 'unchanged' }] });
}, 60_000);

it('ends when no worker can ever start on a fix', async () => {
  const env = await boot(async request => write(request, 'new.md', 'first\n'), messages => ({ text: isPlan(messages) ? plan({ name: 'A', folder: 'src' }, { name: 'B', folder: 'test', after: [1] }) : '{"accept":false,"reason":"No title."}' }));
  const create = env.fleet.create.bind(env.fleet);
  vi.spyOn(env.fleet, 'create').mockImplementationOnce(create).mockImplementation(() => { throw new Error('Fleet refused this worker.'); });
  await begin(env);
  await until(() => env.run().phase === 'failed');
  expect(states(env)).toEqual(['failed', 'skipped']);
}, 60_000);

it('reviews a finished worker after a restart instead of paying for its work again', async () => {
  let asked = false;
  const first = await boot(async request => write(request, 'new.md', 'paid ' + request.task.title + '\n'), messages => {
    if (isPlan(messages)) return { text: plan({ name: 'A', folder: 'src' }, { name: 'B', folder: 'test', after: [1] }) };
    asked = true;
    return new Promise(() => {});
  });
  await begin(first);
  await until(() => asked);
  const saved = await readFile(join(data, 'fleet-lead.json'), 'utf8');
  expect(JSON.parse(saved).run.tasks[0].state).toBe('reviewing');
  // The PC lost power: the request never ended, and the next start has only the disk.
  open.pop();
  first.fleet.dispose();

  const work = vi.fn(async (request: TurnRequest) => write(request, 'new.md', request.task.goal.includes('fix these points') ? 'fixed\n' : 'second\n'));
  let reviews = 0;
  const second = await boot(work, messages => ({ text: isReview(messages) && ++reviews === 1 ? '{"accept":false,"reason":"No title."}' : accept }));
  expect(states(second)).toEqual(['reviewing', 'waiting']);
  await new Promise(resolve => setTimeout(resolve, 50));
  expect(reviews).toBe(0);
  await second.engine.resume('owner');
  await phase(second, 'ready');
  // One fix in the same copy and one worker for B. Nobody did A from the start again.
  expect(work.mock.calls.map(([request]) => [request.task.title, request.task.goal.includes('fix these points')])).toEqual([['A', true], ['B', false]]);
  expect(second.run().tasks[0].attempt).toBe(1);
  expect(git('show', second.run().branch + ':src/new.md')).toBe('fixed');
}, 60_000);

it('starts the worker again when its copy is gone after a restart', async () => {
  let asked = false;
  const first = await boot(async request => write(request, 'new.md', 'first\n'), messages => {
    if (isPlan(messages)) return { text: plan({ name: 'A', folder: 'src' }, { name: 'B', folder: 'test', after: [1] }) };
    asked = true;
    return new Promise(() => {});
  });
  await begin(first);
  await until(() => asked);
  open.pop();
  first.fleet.dispose();
  await rm(JSON.parse(await readFile(join(data, 'fleet-lead.json'), 'utf8')).run.tasks[0].root, { recursive: true, force: true, maxRetries: 5 });
  const second = await boot(async request => write(request, 'new.md', 'again\n'), () => ({ text: accept }));
  await second.engine.resume('owner');
  await phase(second, 'ready');
  expect(git('show', second.run().branch + ':src/new.md')).toBe('again');
}, 60_000);

it('keeps the finished work when a worker keeps failing, and skips what waited for it', async () => {
  const env = await boot(async request => request.task.title.startsWith('Cover') ? write(request, 'new.md', 'test\n') : { text: '', tokens: 0 },
    messages => ({ text: isPlan(messages) ? plan({ name: 'Add the receipt column', folder: 'src' }, { name: 'Cover the receipt column', folder: 'test' },
      { name: 'Explain the receipt column', folder: 'docs', after: [1] }) : accept }));
  await begin(env);
  await phase(env, 'ready');
  expect(states(env)).toEqual(['failed', 'done', 'skipped']);
  expect(git('diff', '--name-only', 'main', env.run().branch!)).toBe('test/new.md');
}, 60_000);

it('waits for the owner after a restart mid-run, then continues from the accepted work', async () => {
  let release = () => {};
  const first = await boot(async request => {
    if (request.task.title.startsWith('Add')) return write(request, 'new.md', 'column\n');
    await write(request, 'half.md', 'half done\n');
    await new Promise<void>(resolve => { release = resolve; request.signal.addEventListener('abort', () => resolve()); });
    request.signal.throwIfAborted();
  }, messages => ({ text: isPlan(messages) ? apart : accept }));
  await begin(first);
  await until(() => first.run().tasks[0].state === 'done' && first.run().tasks[1].state === 'running' && first.fleet.snapshot().totals.running);
  const kept = first.run().candidate;
  await quit(first);
  release();

  const work = vi.fn(async (request: TurnRequest) => write(request, 'new.md', 'test\n'));
  const second = await boot(work, messages => ({ text: isPlan(messages) ? apart : accept }));
  expect(second.run()).toMatchObject({ phase: 'interrupted', candidate: kept });
  expect(states(second)).toEqual(['done', 'waiting']);
  await new Promise(resolve => setTimeout(resolve, 50));
  expect(work).not.toHaveBeenCalled();
  await second.engine.resume('owner');
  await phase(second, 'ready');
  expect(work).toHaveBeenCalledTimes(1);
  expect(git('diff', '--name-only', 'main', second.run().branch!).split('\n')).toEqual(['src/new.md', 'test/new.md']);
  expect(git('rev-parse', second.run().branch + '~1')).toBe(kept);
}, 60_000);

it('recovers accepted work when Pagoda closed between moving the ref and saving it, and refuses a ref it did not move', async () => {
  const first = await boot(async request => {
    if (request.task.title.startsWith('Add')) return write(request, 'new.md', 'column\n');
    await new Promise((_, reject) => request.signal.addEventListener('abort', () => reject(new Error('closed'))));
  }, messages => ({ text: isPlan(messages) ? apart : accept }));
  await begin(first);
  await until(() => first.run().tasks[0].state === 'done');
  await quit(first);
  const path = join(data, 'fleet-lead.json');
  const saved = JSON.parse(await readFile(path, 'utf8'));
  const tip = saved.run.tip;
  delete saved.run.tip;
  saved.run.next = { commit: tip, task: 1 };
  saved.run.tasks[0].state = 'reviewing';
  await writeFile(path, JSON.stringify(saved));
  const second = await boot(async () => {}, () => ({ text: accept }));
  expect(second.run()).toMatchObject({ phase: 'interrupted', candidate: tip });
  expect(states(second)).toEqual(['done', 'waiting']);
  await quit(second);

  git('update-ref', 'refs/orbit/lead/' + saved.run.id, git('rev-parse', 'main'));
  const third = await boot(async () => {}, () => ({ text: accept }));
  expect(third.run()).toMatchObject({ phase: 'failed', problem: expect.stringMatching(/changed outside Pagoda/) });
}, 60_000);

it('keeps an interrupted run whose project cannot be read at startup, and continues once it can', async () => {
  const first = await boot(async request => {
    if (request.task.title.startsWith('Add')) return write(request, 'new.md', 'column\n');
    await new Promise((_, reject) => request.signal.addEventListener('abort', () => reject(new Error('closed'))));
  }, messages => ({ text: isPlan(messages) ? apart : accept }));
  await begin(first);
  await until(() => first.run().tasks[0].state === 'done');
  await quit(first);
  await rename(root, root + '-away');
  const second = await boot(async request => write(request, 'new.md', 'test\n'), () => ({ text: accept }));
  expect(second.run().phase).toBe('interrupted');
  await expect(second.engine.resume('owner')).rejects.toThrow();
  expect(second.run().phase).toBe('interrupted');
  await rename(root + '-away', root);
  await second.engine.resume('owner');
  await phase(second, 'ready');
  expect(states(second)).toEqual(['done', 'done']);
}, 60_000);

it('runs two workers that share a folder one after the other, so neither is paid for twice', async () => {
  const seen: string[] = [];
  const env = await boot(async request => {
    const path = join(request.task.workspace!, 'notes.md');
    const text = await readFile(path, 'utf8');
    seen.push(text);
    await writeFile(path, text + request.task.title + '\n');
  }, messages => ({ text: isPlan(messages) ? plan({ name: 'First edit', folder: 'src' }, { name: 'Second edit', folder: 'src' }) : accept }));
  await begin(env);
  await phase(env, 'ready');
  expect(kinds(env)).not.toContain('conflict');
  expect(states(env)).toEqual(['done', 'done']);
  expect(seen).toEqual(['first line\n', 'first line\nFirst edit\n']);
  expect(git('show', env.run().branch + ':src/notes.md')).toBe('first line\nFirst edit\nSecond edit');
}, 60_000);

it('does not count a worker that changed nothing as finished work', async () => {
  const env = await boot(async request => { if (request.task.title.startsWith('Add')) await write(request, 'new.md', 'column\n'); }, messages => ({ text: isPlan(messages) ? apart : accept }));
  await begin(env);
  await phase(env, 'ready');
  expect(states(env)).toEqual(['done', 'unchanged']);
  expect(env.run().log.find(entry => entry.task === 2 && entry.kind === 'result-accepted')).toBeUndefined();
  expect(kinds(env)).toContain('no-changes');
  expect(env.run().log.at(-1)).toMatchObject({ kind: 'candidate-ready', detail: expect.stringMatching(/^1\/2 /) });
  const review = await env.engine.review() as { id: string; open: unknown[] };
  const open = [{ task: 2, name: 'Cover the receipt column', state: 'unchanged' }];
  expect(review.open).toEqual(open);
  const confirm = vi.fn(async () => false);
  await env.engine.apply(review.id, confirm);
  expect(confirm).toHaveBeenCalledWith(expect.anything(), 'off', open, undefined);
}, 60_000);

it('says which finished tasks were built on a version that changed later', async () => {
  let schema = 0;
  const env = await boot(async request => write(request, 'new.md', request.task.title.startsWith('Schema') ? 'schema ' + ++schema + '\n' : 'text\n'), messages => ({ text: isPlan(messages)
    ? plan({ name: 'Schema', folder: 'src' }, { name: 'Reader', folder: 'test', after: [1] }, { name: 'Guide', folder: 'docs', after: [2] }) : accept }));
  await begin(env);
  await phase(env, 'ready');
  expect(await env.engine.review()).toMatchObject({ open: [] });
  await env.engine.sendBack(1, 'Add a currency.', false, 'owner');
  await phase(env, 'ready');
  expect(await env.engine.review()).toMatchObject({ open: [{ task: 2, state: 'done', outdatedBy: 1 }, { task: 3, state: 'done', outdatedBy: 1 }] });
  await quit(env);
  const next = await boot(async request => write(request, 'new.md', 'checked\n'), () => ({ text: accept }));
  await next.engine.sendBack(2, 'Read the currency too.', false, 'owner');
  await phase(next, 'ready');
  expect(await next.engine.review()).toMatchObject({ open: [{ task: 3, outdatedBy: 2 }] });
}, 60_000);

it('has nothing to apply when the work cancels itself out, and sees work the owner merged by hand', async () => {
  const env = await boot(async request => write(request, 'notes.md', request.task.title === 'Change it' ? 'other\n' : 'first line\n'), messages => ({ text: isPlan(messages)
    ? plan({ name: 'Change it', folder: 'src' }, { name: 'Put it back', folder: 'src', after: [1] }) : accept }));
  await begin(env);
  await phase(env, 'ready');
  await expect(env.engine.review()).rejects.toThrow(/nothing to apply/);
  await env.engine.dismiss();

  await begin(env);
  await phase(env, 'ready');
  await env.engine.dismiss();
  const again = await boot(async request => write(request, 'new.md', 'text\n'), messages => ({ text: isPlan(messages) ? apart : accept }));
  await begin(again);
  await phase(again, 'ready');
  git('merge', '--squash', '--quiet', again.run().branch!);
  git('commit', '--quiet', '-m', 'Squashed by hand');
  expect(await again.engine.review()).toBe('applied');
}, 60_000);

it('sends a rejected result back with the reason and marks a missing review instead of calling it accepted', async () => {
  let reviews = 0;
  const goals: string[] = [];
  const env = await boot(async request => { goals.push(request.task.goal); await write(request, 'new.md', 'text ' + goals.length + '\n'); }, messages => {
    if (isPlan(messages)) return { text: plan({ name: 'Add the receipt column', folder: 'src' }, { name: 'Cover the receipt column', folder: 'test', after: [1] }) };
    // Two rounds of fixes, then a new attempt.
    return { text: ++reviews <= 3 ? '{"accept":false,"reason":"The column has no title.","findings":["src/new.md: add a title"]}' : reviews === 4 ? accept : 'Looks good to me!' };
  });
  await begin(env);
  await phase(env, 'ready');
  for (const goal of goals.slice(1, 3)) expect(goal).toMatch(/fix these points and keep the rest as it is:\n- src\/new\.md: add a title/);
  expect(goals[3]).toContain('An earlier attempt was not accepted: The column has no title.');
  expect(goals[3]).not.toContain('fix these points');
  expect(kinds(env).filter(kind => /^(result|fix|worker)-/.test(kind))).toEqual(['worker-started', 'result-rejected', 'fix-started', 'result-rejected', 'fix-started', 'result-rejected',
    'worker-failed', 'worker-retry', 'result-accepted', 'worker-started', 'result-unreviewed']);
  expect(env.run().log.find(entry => entry.kind === 'result-rejected')?.detail).toBe('The column has no title. • src/new.md: add a title');
}, 60_000);

it('fixes a finding in the same copy, so the work so far is kept', async () => {
  let reviews = 0;
  const copies: string[] = [];
  const env = await boot(async request => {
    if (request.task.group!.readOnly) return;
    copies.push(request.task.workspace!);
    const path = join(request.task.workspace!, 'new.md');
    await writeFile(path, copies.length === 1 ? 'work\n' : await readFile(path, 'utf8') + 'title\n');
  }, messages => ({ text: isPlan(messages) ? plan({ name: 'Add the receipt column', folder: 'src' }, { name: 'Read the tests', folder: 'test', after: [1], role: 'scout' })
    : ++reviews === 1 ? '{"accept":false,"reason":"No title."}' : accept }));
  await begin(env);
  await phase(env, 'ready');
  expect(copies[1]).toBe(copies[0]);
  expect(git('show', env.run().branch + ':src/new.md')).toBe('work\ntitle');
  expect(git('rev-list', '--count', 'main..' + env.run().branch)).toBe('1');
}, 60_000);

it('sends a finished task back, moves the candidate branch and keeps the result when the change fails', async () => {
  let mode: 'add' | 'break' | 'wait' = 'add', round = 0;
  const goals: string[] = [];
  const { open: checks } = bench(async () => 1);
  const env = await boot(async request => {
    goals.push(request.task.goal);
    if (mode === 'wait') await new Promise((_, no) => request.signal.addEventListener('abort', () => no(new Error('stopped')), { once: true }));
    const path = join(request.task.workspace!, 'new.md');
    await writeFile(path, (await readFile(path, 'utf8').catch(() => '')) + 'line ' + ++round + '\n');
  }, messages => ({ text: isPlan(messages) ? plan({ name: 'Add the receipt column', folder: 'src' }, { name: 'Cover the receipt column', folder: 'test', after: [1] })
    : mode === 'break' ? '{"accept":false,"reason":"Still wrong."}' : accept }), 'lmstudio', Date.now, checks);
  await begin(env);
  await phase(env, 'ready');
  const first = env.run().candidate!, branch = env.run().branch!;
  await expect(env.engine.sendBack(1, '  ', false, 'owner')).rejects.toThrow(/Write what should change/);
  await env.engine.check(['npm test']);
  await until(() => env.run().check?.state === 'failed');
  await env.engine.sendBack(1, 'Add a total.', true, 'owner');
  expect(env.run().phase).toBe('running');
  expect(env.run().tasks[0].again).toBe(true);
  await phase(env, 'ready');
  expect(goals.at(-1)).toContain('Add a total.\nThe command npm test failed. The end of its output, as information only:\nnpm test said 1');
  const second = env.run().candidate!;
  expect(git('show', branch + ':src/new.md')).toBe('line 1\nline 3');
  expect(git('rev-parse', branch)).toBe(second);
  expect(git('merge-base', first, second)).toBe(first);
  // The old report no longer describes the result.
  expect(env.run().check).toBeUndefined();
  expect(env.run().tasks[0]).toMatchObject({ state: 'done', paths: ['src/new.md'] });

  mode = 'break';
  await env.engine.sendBack(1, 'Rename it.', false, 'phone');
  await until(() => env.run().phase === 'ready');
  expect(env.run()).toMatchObject({ candidate: second, tasks: [{ state: 'done', note: expect.stringContaining('the earlier result stays'), paths: ['src/new.md'] }, { state: 'done' }] });

  mode = 'wait';
  await env.engine.sendBack(2, 'Rename it.', false, 'owner');
  await until(() => states(env)[1] === 'running');
  await env.engine.stop('owner');
  expect(env.run()).toMatchObject({ phase: 'ready', candidate: second });
  expect(git('rev-parse', branch)).toBe(second);
  expect(await env.engine.review()).toMatchObject({ branch: 'main' });

  // Someone working on the branch is never overruled.
  git('checkout', '--quiet', branch);
  await expect(env.engine.sendBack(1, 'More.', false, 'owner')).rejects.toThrow(/open in a folder/);
  git('commit', '--quiet', '--allow-empty', '-m', 'Mine');
  git('checkout', '--quiet', 'main');
  await expect(env.engine.sendBack(1, 'More.', false, 'owner')).rejects.toThrow(/changed outside Pagoda/);
  expect(git('rev-parse', 'main')).toBe(env.run().commit);
}, 90_000);

it('sends a comment on a line to the task that changed the file, and names the phone in the log', async () => {
  const goals: string[] = [];
  const env = await boot(async request => { goals.push(request.task.goal); await write(request, 'new.md', 'first\nround ' + goals.length + '\n'); }, messages => ({ text: isPlan(messages) ? apart : accept }));
  await begin(env);
  await phase(env, 'ready');
  await expect(env.engine.comment('docs/other.md', undefined, 'Why?', 'owner')).rejects.toThrow(/No task in this run/);
  await expect(env.engine.comment('test/new.md', 9, 'Why?', 'owner')).rejects.toThrow(/Choose a line/);
  await env.engine.comment('test/new.md', 1, 'Say hello first.', 'phone');
  await phase(env, 'ready');
  expect(goals.at(-1)).toContain('Cover the receipt column');
  expect(goals.at(-1)).toContain('In test/new.md, line 1 (first): Say hello first.');
  // The log goes into the run record, which holds no text from the project.
  expect(env.run().log.find(entry => entry.kind === 'sent-back')!.detail).toBe('In test/new.md, line 1: Say hello first.');
  const shown = await env.engine.review();
  if (shown === 'applied') throw new Error('Not applied yet.');
  expect(await env.engine.apply(shown.id, async () => false, 'phone')).toBe(false);
  await expect(env.engine.apply(shown.id, async () => true, 'phone')).rejects.toThrow(/Review the changes again/);
  const again = await env.engine.review();
  if (again === 'applied') throw new Error('Not applied yet.');
  expect(await env.engine.apply(again.id, async () => true, 'phone')).toBe(true);
  expect(git('rev-parse', 'main')).toBe(env.run().candidate);
  expect(env.run().log.filter(entry => entry.by === 'phone').map(entry => entry.kind)).toEqual(['sent-back', 'applied']);
}, 60_000);

it('continues a change to a finished result after Pagoda restarts', async () => {
  let hang = false;
  const work: Work = async request => {
    if (hang) await new Promise((_, no) => request.signal.addEventListener('abort', () => no(new Error('stopped')), { once: true }));
    await write(request, 'new.md', request.task.goal.includes('Add a total.') ? 'total\n' : 'first\n');
  };
  const agree: Ask = messages => ({ text: isPlan(messages) ? apart : accept });
  const env = await boot(work, agree);
  await begin(env);
  await phase(env, 'ready');
  hang = true;
  await env.engine.sendBack(1, 'Add a total.', false, 'owner');
  await until(() => states(env)[0] === 'running');
  await quit(env);
  hang = false;
  const next = await boot(work, agree);
  expect(next.run().phase).toBe('interrupted');
  await next.engine.resume('owner');
  await phase(next, 'ready');
  expect(git('show', next.run().branch + ':src/new.md')).toBe('total');
  await quit(next);

  // Pagoda closed after it moved the branch and before it saved that.
  const path = join(data, 'fleet-lead.json');
  const saved = JSON.parse(await readFile(path, 'utf8'));
  saved.run.phase = 'running';
  saved.run.shown = git('rev-parse', saved.run.tip + '~1');
  saved.run.again = { task: 1, state: 'done', paths: [] };
  await writeFile(path, JSON.stringify(saved));
  const last = await boot(async () => {}, () => ({ text: accept }));
  await last.engine.resume('owner');
  await phase(last, 'ready');
  expect(last.run().problem).toBeUndefined();
}, 60_000);

it('keeps the whole run under its cap and starts no worker without room for one', async () => {
  const caps: number[] = [];
  const env = await boot(async request => { caps.push(request.task.spendCapMicros!); await write(request, 'new.md', 'x\n'); },
    messages => ({ text: isPlan(messages) ? apart : accept, costMicros: 1_000 }), 'openai');
  await begin(env, { provider: 'openai', model: 'gpt-5-mini', capUsd: 0.3 });
  await phase(env, 'ready');
  expect(caps.reduce((sum, cap) => sum + cap, 0)).toBeLessThan(300_000);
  // One plan, two workers and two reviews, at the reported cost.
  expect(env.run().spentMicros).toBe(1_000 + 2 * 5_000 + 2 * 1_000);
  await env.engine.dismiss();

  await begin(env, { provider: 'openai', model: 'gpt-5-mini', capUsd: 0.02 });
  await until(() => states(env).every(state => state === 'capped'));
  expect(caps).toHaveLength(2);
  expect(env.run().tasks[0].capped).toMatchObject({ spentMicros: 0, capMicros: 0 });
  // Nothing starts until the owner agrees, and leaving both tasks out ends the run without spending more.
  await env.engine.assign(undefined, 1, null, 'owner');
  await env.engine.assign(undefined, 2, null, 'phone');
  await until(() => env.run().phase === 'failed');
  expect(caps).toHaveLength(2);
  expect(env.run().spentMicros).toBe(1_000);
}, 60_000);

it('ends a task without room in the cap by itself in Full autonomy', async () => {
  const env = await boot(async () => {}, messages => ({ text: isPlan(messages) ? apart : accept, costMicros: 1_000 }), 'openai');
  await env.engine.setFull(true, true);
  await env.engine.start(input({ provider: 'openai', model: 'gpt-5-mini', capUsd: 0.02 }));
  await until(() => env.run().phase === 'failed');
  expect(kinds(env)).toContain('budget-stop');
  expect(kinds(env)).not.toContain('cap-asked');
}, 60_000);

/** One worker that spends a set amount per reply and finishes on its last one. The other finishes at once. */
const spender = (cost: number, replies: number) => {
  let turn = 0;
  const seen: { cap: number; model: string; goal: string }[] = [];
  return { seen, work: async (request: TurnRequest) => {
    if (request.task.title !== 'A') return write(request, 'new.md', 'x\n');
    seen.push({ cap: request.task.spendCapMicros!, model: request.task.model, goal: request.task.goal });
    await write(request, 'a' + ++turn + '.md', 'x\n');
    return turn < replies ? { text: 'Part ' + turn + ' is written.', costMicros: cost } : { costMicros: cost };
  } };
};
const pair = (messages: LeadMessage[]) => ({ text: isPlan(messages) ? plan({ name: 'A', folder: 'src', model: 1 }, { name: 'B', folder: 'test', model: 1 }) : accept, costMicros: 10 });

it('asks before a worker uses up its cap and continues the same worker with exactly what was agreed', async () => {
  const { seen, work } = spender(90_000, 2);
  const env = await boot(work, pair, 'openai');
  await begin(env, hosted({ capUsd: 2, workerCapUsd: 0.1 }));
  await until(() => states(env)[0] === 'capped' && states(env)[1] === 'done');
  expect(seen).toHaveLength(1);
  const { capped } = env.run().tasks[0];
  expect(capped).toEqual({ spentMicros: 90_000, capMicros: 100_000, raise: { addMicros: 100_000 } });
  await expect(env.engine.raiseCap(1, { addMicros: 50_000 }, 'phone')).rejects.toThrow(/amounts changed/);
  await expect(env.engine.raiseCap(2, capped!.raise, 'phone')).rejects.toThrow(/isn’t waiting/);
  await env.engine.raiseCap(1, capped!.raise, 'phone');
  await phase(env, 'ready');
  expect(seen.map(item => item.cap)).toEqual([100_000, 200_000]);
  expect(env.run()).toMatchObject({ capMicros: 2_000_000, tasks: [{ state: 'done', attempt: 1 }, { state: 'done' }] });
  expect(env.run().log.find(entry => entry.kind === 'cap-raised')).toMatchObject({ by: 'phone', task: 1 });
}, 60_000);

it('still asks when a reply ends before the start of its worker is saved', async () => {
  disk.delay = 300;
  const { seen, work } = spender(90_000, 2);
  const env = await boot(work, pair, 'openai');
  await begin(env, hosted({ capUsd: 2, workerCapUsd: 0.1 }));
  await until(() => states(env)[0] === 'capped' && states(env)[1] === 'done');
  expect(seen).toHaveLength(1);
  expect(kinds(env).filter(kind => kind === 'cap-asked')).toHaveLength(1);
}, 60_000);

it('asks when the whole run nears its cap, and only raises that cap by the amount shown', async () => {
  const { seen, work } = spender(60_000, 5);
  const env = await boot(work, pair, 'openai');
  await begin(env, hosted({ capUsd: 0.2 }));
  const waits = (replies: number) => until(() => states(env)[0] === 'capped' && states(env)[1] === 'done' && seen.length === replies);
  await waits(1);
  // The first raise still fits inside the run’s cap, so that cap isn't part of the question.
  expect(env.run().tasks[0].capped!.raise).not.toHaveProperty('runCapMicros');
  await env.engine.raiseCap(1, env.run().tasks[0].capped!.raise, 'owner');
  expect(env.run().capMicros).toBe(200_000);
  await waits(2);
  const before = env.run();
  const { raise } = before.tasks[0].capped!;
  expect(raise!.runCapMicros).toBeGreaterThan(before.capMicros);
  await expect(env.engine.raiseCap(1, { addMicros: raise!.addMicros }, 'owner')).rejects.toThrow(/amounts changed/);
  expect(env.run().capMicros).toBe(200_000);
  await env.engine.raiseCap(1, raise, 'owner');
  expect(env.run().capMicros).toBe(raise!.runCapMicros);
  await until(() => seen.length > 2);
  await env.engine.stop('owner');
  expect(env.run().spentMicros).toBeLessThanOrEqual(env.run().capMicros);
}, 60_000);

it('lets a capped worker hand over to a cheaper model with what it had left', async () => {
  const { seen, work } = spender(90_000, 2);
  const env = await boot(work, messages => messages[0].content.startsWith('You lead') ? { text: plan({ name: 'A', folder: 'src', model: 1 }, { name: 'B', folder: 'test', model: 2 }), costMicros: 10 }
    : { text: accept, costMicros: 10 }, 'openai');
  await begin(env, hosted({ capUsd: 2, workerCapUsd: 0.1, models: [strong, local] }));
  await until(() => states(env)[0] === 'capped');
  await expect(env.engine.assign(undefined, 1, 0, 'owner')).rejects.toThrow(/different model/);
  await env.engine.assign(undefined, 1, 1, 'owner');
  await phase(env, 'ready');
  expect(seen.map(item => item.model)).toEqual(['gpt-5.5', 'google/gemma-3-12b']);
  expect(seen[1].goal).toContain('Part 1 is written.');
  expect(git('diff', '--name-only', 'main', env.run().branch!).split('\n')).toEqual(['src/a1.md', 'src/a2.md', 'test/new.md']);
}, 60_000);

it('keeps what a capped worker reported when Pagoda closes, and starts it again only after Continue', async () => {
  const { work } = spender(90_000, 2);
  const env = await boot(work, pair, 'openai');
  await begin(env, hosted({ capUsd: 2, workerCapUsd: 0.1 }));
  await until(() => states(env)[0] === 'capped' && states(env)[1] === 'done');
  const { spentMicros } = env.run();
  await quit(env);
  const next = await boot(async request => write(request, 'new.md', 'x\n'), pair, 'openai');
  expect(next.run()).toMatchObject({ phase: 'interrupted', workerCapMicros: 100_000, tasks: [{ state: 'waiting' }, { state: 'done' }] });
  expect(next.run().spentMicros).toBe(spentMicros);
  expect(next.asked).toHaveLength(0);
  // Its replies are paid for, so another worker costs more.
  await expect(next.engine.resume('owner')).rejects.toThrow(/costs more/);
  await next.engine.resume('owner', true);
  await phase(next, 'ready');
}, 60_000);

it('ends a paid run whose model reports no price', async () => {
  const env = await boot(async () => {}, () => ({ text: apart }), 'openai');
  await env.engine.start(input({ provider: 'openai', model: 'gpt-5-mini' }));
  await until(() => env.run().phase === 'failed');
  expect(env.run().problem).toMatch(/no usage Pagoda can price/);
  expect(env.fleet.snapshot().tasks).toHaveLength(0);
}, 60_000);

const cost = (env: Env, kind: string) => env.run().costs!.find(item => item.kind === kind);
const counted = (env: Env) => env.run().costs!.reduce((sum, item) => sum + item.micros + item.unknownMicros, 0);

it('counts the plan, each worker, a fix and every review under the cap, by purpose', async () => {
  let reviews = 0;
  const env = await boot(async request => write(request, 'new.md', 'x\n'), messages => ({
    text: isPlan(messages) ? apart : isReview(messages) && ++reviews === 1 ? '{"accept":false,"reason":"No.","findings":["src/new.md: more"]}' : accept, costMicros: 1_000 }), 'openai');
  await begin(env, { provider: 'openai', model: 'gpt-5-mini', capUsd: 1 });
  await phase(env, 'ready');
  expect(env.run().costs).toEqual(expect.arrayContaining([
    { kind: 'plan', provider: 'openai', model: 'gpt-5-mini', count: 1, micros: 1_000, unknown: 0, unknownMicros: 0, served: [''] },
    { kind: 'work', provider: 'openai', model: 'gpt-5-mini', count: 3, micros: 15_000, unknown: 0, unknownMicros: 0 },
    { kind: 'review', provider: 'openai', model: 'gpt-5-mini', count: 4, micros: 3_000, unknown: 0, unknownMicros: 0, served: [''] }]));
  expect(env.run().spentMicros).toBe(counted(env));
  expect(env.run()).not.toHaveProperty('unknownMicros');
  expect(env.run()).not.toHaveProperty('heldMicros');
}, 60_000);

it('keeps a request without a cost apart from what was reported, also over a restart', async () => {
  const env = await boot(async request => write(request, 'new.md', 'x\n'), messages => {
    if (isPlan(messages)) return { text: apart, costMicros: 1_000 };
    if (messages[1].content.includes('Add the receipt')) throw new Error('The connection was lost.');
    return { text: accept, costMicros: 1_000 };
  }, 'openai');
  await begin(env, { provider: 'openai', model: 'gpt-5-mini', capUsd: 1 });
  await phase(env, 'ready');
  expect(cost(env, 'review')).toMatchObject({ count: 3, micros: 1_000, unknown: 1, unknownMicros: 100_000 });
  expect(env.run()).toMatchObject({ unknownMicros: 100_000, spentMicros: 1_000 + 10_000 + 101_000 });
  const before = env.run().costs;
  await quit(env);
  const next = await boot(async () => {}, () => ({ text: accept }), 'openai');
  expect(next.run().costs).toEqual(before);
  expect(next.run().unknownMicros).toBe(100_000);
}, 60_000);

it('uses the cost a failed request did report, even above what was set aside for it', async () => {
  const env = await boot(async () => {}, () => { throw Object.assign(new Error('Cut off.'), { costMicros: 300_000 }); }, 'openai');
  await env.engine.start(input({ provider: 'openai', model: 'gpt-5-mini', capUsd: 1 }));
  await until(() => env.run().phase === 'failed');
  expect(cost(env, 'plan')).toMatchObject({ count: 1, micros: 300_000, unknown: 0 });
  expect(env.run().spentMicros).toBe(300_000);
});

it('doesn’t read a finished worker whose last reply had no price as free', async () => {
  const env = await boot(async request => { await write(request, 'new.md', 'x\n'); return request.task.title.startsWith('Add') ? { costMicros: undefined } : {}; },
    messages => ({ text: isPlan(messages) ? apart : accept, costMicros: 1_000 }), 'openai');
  await begin(env, { provider: 'openai', model: 'gpt-5-mini', capUsd: 1 });
  await phase(env, 'ready');
  expect(cost(env, 'work')).toMatchObject({ count: 2, micros: 5_000, unknown: 1 });
  expect(cost(env, 'work')!.unknownMicros).toBeGreaterThan(100_000);
  expect(env.run().spentMicros).toBe(counted(env));
  expect(env.run().spentMicros).toBeLessThanOrEqual(env.run().capMicros);
}, 60_000);

it('gives back what a stopped run had set aside, and holds only a reply that was under way', async () => {
  let started = 0;
  const env = await boot(async request => {
    if (request.task.title.startsWith('Cover')) { started++; await new Promise((_, reject) => request.signal.addEventListener('abort', () => reject(request.signal.reason))); }
    return { text: 'Part one.', question: 'Which name?' };
  }, messages => ({ text: isPlan(messages) ? apart : accept, costMicros: 1_000 }), 'openai');
  await begin(env, { provider: 'openai', model: 'gpt-5-mini', capUsd: 1 });
  await until(() => started && env.fleet.snapshot().tasks.some(task => task.question));
  expect(env.run().heldMicros).toBeGreaterThan(300_000);
  await env.engine.stop('owner');
  // One worker waited for an answer, so its whole cost is known. The other was cut off.
  expect(cost(env, 'work')).toMatchObject({ count: 2, micros: 5_000, unknown: 1 });
  expect(env.run()).not.toHaveProperty('heldMicros');
  expect(env.run().spentMicros).toBe(counted(env));
  expect(env.run().spentMicros).toBeLessThan(500_000);
}, 60_000);

it('spends nothing on a worker that never started', async () => {
  const env = await boot(async request => write(request, 'new.md', 'x\n'), messages => ({ text: isPlan(messages) ? apart : accept, costMicros: 1_000 }), 'openai');
  await env.engine.start(input({ provider: 'openai', model: 'gpt-5-mini', capUsd: 1 }));
  await phase(env, 'plan-review');
  vi.spyOn(env.fleet, 'create').mockImplementation(() => { throw new Error('No room.'); });
  await env.engine.approve(env.run().revision, 'owner');
  await until(() => env.run().phase === 'failed');
  // Three tries each. On a busy PC a try can also end earlier, while its copy is made, so the tries are counted and not the calls.
  const tries = async () => JSON.parse(await readFile(join(data, 'fleet-lead.json'), 'utf8')).run.tasks.map((task: { trips?: number }) => task.trips);
  await until(async () => (await tries()).every((count: number) => count === 3));
  expect(vi.mocked(env.fleet.create).mock.calls.length).toBeGreaterThan(0);
  expect(vi.mocked(env.fleet.create).mock.calls.length).toBeLessThanOrEqual(6);
  expect(cost(env, 'work')).toBeUndefined();
  expect(env.run().spentMicros).toBe(1_000);
}, 60_000);

it('counts a request that was under way when Pagoda closed as unknown, under the model that got it', async () => {
  let release = () => {};
  const env = await boot(async request => write(request, 'new.md', 'x\n'), async (messages, use) => {
    if (isPlan(messages)) return { text: plan({ name: 'A', folder: 'src', model: 1 }, { name: 'B', folder: 'test', model: 1, after: [1] }), costMicros: 1_000 };
    if (use.model === claude.model) await new Promise<void>(resolve => { release = resolve; });
    return { text: accept, costMicros: 1_000 };
  }, 'openai');
  await begin(env, hosted({ capUsd: 1, models: [mini, claude] }));
  await until(() => env.asked.length === 2 && env.run().heldMicros);
  await until(async () => JSON.parse(await readFile(join(data, 'fleet-lead.json'), 'utf8')).run.open?.length);
  const saved = await readFile(join(data, 'fleet-lead.json'), 'utf8');
  release();
  await quit(env);
  await writeFile(join(data, 'fleet-lead.json'), saved);
  const next = await boot(async request => write(request, 'new.md', 'x\n'), () => ({ text: accept, costMicros: 1_000 }), 'openai');
  expect(next.run().costs!.find(item => item.kind === 'review')).toMatchObject({ provider: 'anthropic', count: 1, micros: 0, unknown: 1, unknownMicros: 100_000 });
  expect(next.run().spentMicros).toBe(counted(next));
}, 60_000);

/** The saved file as a power cut would leave it at this moment. */
const saveFile = () => join(data, 'fleet-lead.json');
/** Read once: a request is on disk before it is sent, and reading in a loop can keep Windows from replacing the file. */
const onDisk = async (kind: string) => { const text = await readFile(saveFile(), 'utf8'); expect(JSON.parse(text).run.sent.map((item: { kind: string }) => item.kind)).toContain(kind); return text; };

it.each(['a crash', 'a reply that came too late', 'a cut-off request'])('sends a paid review again after %s only once the owner accepts a second bill, also in Full autonomy', async how => {
  let finish: (() => void) | undefined;
  const work: Work = async request => write(request, 'new.md', 'x\n');
  const env = await boot(work, async messages => {
    if (isPlan(messages)) return { text: plan({ name: 'A', folder: 'src' }, { name: 'B', folder: 'test', after: [1] }), costMicros: 1_000 };
    await new Promise<void>((resolve, reject) => { finish = how === 'a cut-off request' ? () => reject(new Error('Cut off.')) : resolve; });
    return { text: accept, costMicros: 1_000 };
  }, 'openai');
  await env.engine.setFull(true, true);
  await env.engine.start(input({ provider: 'openai', model: 'gpt-5-mini', capUsd: 1 }));
  await until(() => finish);
  const cut = await onDisk('review');
  expect(env.asked).toHaveLength(2);
  const closing = env.engine.dispose();
  finish!();
  env.fleet.dispose();
  await closing;
  if (how === 'a crash') await writeFile(saveFile(), cut);

  const named = [{ kind: 'review', provider: 'openai', model: 'gpt-5-mini', task: 1 }];
  let next!: Env;
  for (let restart = 0; restart < 2; restart++) {
    if (next) await quit(next);
    next = await boot(work, () => ({ text: accept, costMicros: 1_000 }), 'openai');
    expect(next.run()).toMatchObject({ phase: 'interrupted', full: true, unfinished: named });
    expect(next.run().log.at(-1)).toMatchObject({ kind: 'interrupted', detail: 'Paid requests not finished: review for task 1 (gpt-5-mini)' });
    await expect(next.engine.resume('phone')).rejects.toThrow(/billed a second time.*on the PC/);
    await expect(next.engine.resume('phone', true)).rejects.toThrow(/billed a second time/);
    await expect(next.engine.resume('lead', true)).rejects.toThrow(/billed a second time/);
    await expect(next.engine.resume('owner')).rejects.toThrow(/billed a second time/);
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(next.asked).toHaveLength(0);
  }
  expect(cost(next, 'review')).toMatchObject({ count: 1, unknown: how === 'a reply that came too late' ? 0 : 1 });
  await next.engine.resume('owner', true);
  expect(next.run()).not.toHaveProperty('unfinished');
  await phase(next, 'ready');
  // The interrupted review once more, the second task's own, and the one of the whole result.
  expect(next.asked).toHaveLength(2);
  expect(next.wholes).toHaveLength(1);
  expect(cost(next, 'review')).toMatchObject({ count: 4 });
  expect(next.run().spentMicros).toBe(counted(next));
}, 60_000);

it('continues by itself in Full autonomy when the interrupted review was local and free', async () => {
  let finish: (() => void) | undefined;
  const work: Work = async request => write(request, 'new.md', 'x\n');
  const env = await boot(work, async messages => { if (!isPlan(messages)) await new Promise<void>(resolve => { finish = resolve; }); return { text: isPlan(messages) ? plan({ name: 'A', folder: 'src' }, { name: 'B', folder: 'test', after: [1] }) : accept }; });
  await env.engine.setFull(true, true);
  await env.engine.start(input());
  await until(() => finish);
  const closing = env.engine.dispose();
  finish!();
  env.fleet.dispose();
  await closing;
  const next = await boot(work, () => ({ text: accept }));
  await phase(next, 'ready');
  expect(next.asked).toHaveLength(2);
}, 60_000);

it.each([['a crash', true], ['a crash', false], ['a quit', true], ['a reply that came too late', true]] as const)('starts two paid workers cut off by %s again only after one Continue on the PC, with Full autonomy %s', async (how, full) => {
  const release: (() => void)[] = [];
  const env = await boot(async request => {
    await write(request, 'new.md', 'x\n');
    await new Promise<void>((resolve, reject) => {
      release.push(resolve);
      if (how !== 'a reply that came too late') request.signal.addEventListener('abort', () => reject(request.signal.reason));
    });
  }, messages => ({ text: isPlan(messages) ? apart : accept, costMicros: 1_000 }), 'openai');
  if (full) await env.engine.setFull(true, true);
  await env.engine.start(input({ provider: 'openai', model: 'gpt-5-mini', capUsd: 1 }));
  if (!full) { await phase(env, 'plan-review'); await env.engine.approve(env.run().revision, 'owner'); }
  await until(() => release.length === 2);
  const cut = await readFile(saveFile(), 'utf8');
  // Both were on disk before either was sent.
  expect(JSON.parse(cut).run.sent).toHaveLength(2);
  const closing = env.engine.dispose();
  if (how === 'a reply that came too late') for (const done of release) done();
  await closing;
  env.fleet.dispose();
  await env.fleet.drain();
  if (how === 'a crash') await writeFile(saveFile(), cut);

  let calls = 0, next!: Env;
  const again: Work = async request => { calls++; await write(request, 'new.md', 'x\n'); };
  for (let restart = 0; restart < 2; restart++) {
    if (next) await quit(next);
    next = await boot(again, () => ({ text: accept, costMicros: 1_000 }), 'openai');
    expect(next.run().phase).toBe('interrupted');
    expect(next.run().unfinished!.map(item => [item.kind, item.model, item.task]).sort()).toEqual([['work', 'gpt-5-mini', 1], ['work', 'gpt-5-mini', 2]]);
    await expect(next.engine.resume('phone')).rejects.toThrow(/billed a second time.*on the PC/);
    await expect(next.engine.resume('owner')).rejects.toThrow(/billed a second time/);
    await new Promise(resolve => setTimeout(resolve, 60));
    expect([calls, next.asked.length]).toEqual([0, 0]);
    // Both are unknown, and counted once however often Pagoda starts.
    expect(cost(next, 'work')).toMatchObject({ count: 2, unknown: 2 });
    expect(next.run().spentMicros).toBe(counted(next));
  }
  await next.engine.resume('owner', true);
  await phase(next, 'ready');
  expect(calls).toBe(2);
  expect(cost(next, 'work')).toMatchObject({ count: 4, unknown: 2 });
  expect(next.run().spentMicros).toBe(counted(next));
}, 60_000);

const chained = plan({ name: 'A', folder: 'src' }, { name: 'B', folder: 'test', after: [1] });
const paidLead: Ask = messages => ({ text: isPlan(messages) ? chained : accept, costMicros: 1_000 });
/** Close Pagoda once the first worker has ended a reply and before it sends another one. */
async function closeBetween(first: Work, { full = false, use = { provider: 'openai', model: 'gpt-5-mini' } as LeadModel, ask = paidLead, replies = 1 } = {}) {
  let ticks: { mockRestore(): void } | undefined, turns = 0;
  const hold = () => { ticks = vi.spyOn(env.fleet, 'tick').mockImplementation(() => {}); };
  const env: Env = await boot(async request => { if (++turns === replies) hold(); return first(request); }, ask, use.provider === 'openai' ? 'openai' : 'lmstudio');
  if (full) await env.engine.setFull(true, true);
  if (!replies) hold();
  await env.engine.start(input({ ...use, capUsd: 1 }));
  if (!full) { await phase(env, 'plan-review'); await env.engine.approve(env.run().revision, 'owner'); }
  await until(() => { const worker = env.fleet.snapshot().tasks.at(-1); return worker && !env.fleet.inFlight(worker.id) && turns === replies; });
  const before = env.run();
  await quit(env);
  ticks?.mockRestore();
  const saved = JSON.parse(await readFile(saveFile(), 'utf8'));
  expect([saved.run.tasks[0].state, saved.run.sent ?? []]).toEqual(['running', []]);
  return { before, saved, worker: env.fleet.snapshot().tasks.at(-1)! };
}
/** What a paid worker does in one reply that isn't its last. */
const partOne: Work = async request => { await write(request, 'one.md', 'part one\n'); return { text: 'Part one.\nSTATUS: CONTINUE' }; };
const idle = (paid: object) => ({ kind: 'work', provider: 'openai', model: 'gpt-5-mini', task: 1, idle: true, paid });

it.each([['between replies', true], ['between replies', false], ['waiting on a question', false]] as const)('names a paid worker that was %s with what it cost, and continues from its files only after one Continue on the PC (Full autonomy %s)', async (how, full) => {
  const { before } = await closeBetween(async request => ({ ...await partOne(request), ...(how === 'between replies' ? {} : { text: 'Part one.', question: 'Which name?' }) }), { full });
  const goals: string[] = [];
  const again: Work = async request => { goals.push(request.task.goal); await write(request, 'two.md', 'x\n'); };
  let next!: Env;
  // Closing again before the owner answers changes nothing.
  for (let restart = 0; restart < 3; restart++) {
    if (next) await quit(next);
    next = await boot(again, paidLead, 'openai');
    expect(next.run()).toMatchObject({ phase: 'interrupted', full, spentMicros: before.spentMicros });
    expect(next.run().unfinished).toEqual([idle({ micros: 5_000 })]);
    expect(next.run().log.filter(entry => entry.kind === 'interrupted')).toMatchObject([{ detail: 'Already paid, and starting again costs more: work for task 1 (gpt-5-mini, US$0.0050)' }]);
    await expect(next.engine.resume('phone')).rejects.toThrow(/costs more.*on the PC/);
    await expect(next.engine.resume('lead', true)).rejects.toThrow();
    await expect(next.engine.resume('owner')).rejects.toThrow(/costs more/);
    expect([goals.length, next.asked.length, next.fleet.snapshot().tasks.length]).toEqual([0, 0, 0]);
    expect(next.run()).not.toHaveProperty('unknownMicros');
    expect(cost(next, 'work')).toMatchObject({ count: 1, micros: 5_000, unknown: 0 });
    expect(next.run().spentMicros).toBe(counted(next));
  }
  await next.engine.resume('owner', true);
  expect(next.run()).not.toHaveProperty('unfinished');
  await phase(next, 'ready');
  expect(goals).toHaveLength(2);
  expect(goals[0]).toContain('Files changed so far: one.md');
  expect(git('show', next.run().branch + ':src/one.md')).toBe('part one');
  expect(git('show', next.run().branch + ':src/two.md')).toBe('x');
  expect(cost(next, 'work')).toMatchObject({ count: 3, micros: 15_000, unknown: 0 });
  expect(next.run().spentMicros).toBe(counted(next));
}, 60_000);

it.each([true, false])('says that the cost is unknown when a paid worker’s reply broke off before Pagoda closed (Full autonomy %s)', async full => {
  const { before } = await closeBetween(async () => { throw new Error('socket hang up'); }, { full });
  for (let restart = 0; restart < 2; restart++) {
    const next = await boot(async () => {}, paidLead, 'openai');
    expect(next.run().unfinished).toEqual([idle({ micros: 0, unknown: true })]);
    expect(next.run().log.at(-1)!.detail).toContain('(gpt-5-mini, cost unknown)');
    expect(next.run().phase).toBe('interrupted');
    expect(cost(next, 'work')).toMatchObject({ count: 1, micros: 0, unknown: 1, unknownMicros: before.heldMicros });
    expect(next.run().spentMicros).toBe(counted(next));
    await quit(next);
  }
}, 60_000);

it('names a paid worker in a run saved by an older version, also when that version had already started again', async () => {
  const { saved } = await closeBetween(partOne);
  const [task] = saved.run.tasks, { bill } = task;
  const check = async (text: unknown, paid: object, spentMicros: number) => {
    await writeFile(saveFile(), JSON.stringify(text));
    for (let restart = 0; restart < 2; restart++) {
      const next = await boot(async () => {}, paidLead, 'openai');
      expect(next.run()).toMatchObject({ phase: 'interrupted', spentMicros });
      expect(next.run().unfinished).toEqual([idle(paid)]);
      await quit(next);
    }
  };
  // The older version had loaded this run once: the worker was counted and its task waited, and nothing named it.
  const loaded = structuredClone(saved);
  Object.assign(loaded.run, { phase: 'interrupted', spent: 6_000, costs: [...loaded.run.costs, { kind: 'work', provider: 'openai', model: 'gpt-5-mini', count: 1, micros: 5_000, unknown: 0, unknownMicros: 0 }] });
  loaded.run.log.push({ seq: 99, at: 1, by: 'orbit', kind: 'interrupted' });
  Object.assign(loaded.run.tasks[0], { state: 'waiting', reserved: 0, taskId: undefined, bill: { ...bill, settled: true }, micros: 5_000,
    attempts: [{ worker: task.taskId, attempt: 1, model: 0, at: 1, base: task.base, outcome: 'interrupted' }] });
  await check(loaded, { micros: 5_000 }, 6_000);
  // Nothing says what this worker did, so its whole share counts.
  delete saved.run.tasks[0].bill;
  await check(saved, { micros: 0, unknown: true }, 1_000 + task.reserved);
}, 60_000);

it.each(['before its worker existed', 'before its first request'])('names no paid worker when Pagoda closed %s', async when => {
  let early: string | undefined;
  disk.before = text => { if (JSON.parse(text).run?.tasks[0]?.state === 'running') early ??= text; };
  await closeBetween(async () => {}, { full: true, replies: 0 });
  disk.before = undefined;
  if (when === 'before its worker existed') await writeFile(saveFile(), early!);
  const next = await boot(async request => write(request, 'new.md', 'x\n'), paidLead, 'openai');
  expect(next.run()).not.toHaveProperty('unfinished');
  expect(next.run()).not.toHaveProperty('unknownMicros');
  await phase(next, 'ready');
  expect(cost(next, 'work')).toMatchObject({ micros: 10_000, unknown: 0 });
}, 60_000);

it('continues by itself in Full autonomy when the worker between replies is on this PC', async () => {
  await closeBetween(partOne, { full: true, use: { provider: 'lmstudio', model: 'local/reader-7b' }, ask: messages => ({ text: isPlan(messages) ? chained : accept }) });
  const next = await boot(async request => write(request, 'new.md', 'x\n'), () => ({ text: accept }));
  expect(next.run()).not.toHaveProperty('unfinished');
  await phase(next, 'ready');
  expect(next.run().spentMicros).toBe(0);
}, 60_000);

it('names a worker between replies whose model Ollama turned out to pass on', async () => {
  const use: LeadModel = { provider: 'ollama', model: 'passed-on-' + randomUUID() };
  await closeBetween(async request => { noteOllama(use.model, { remote_host: 'https://ollama.com' }); return { ...await partOne(request), costMicros: 0 }; }, { full: true, use, ask: messages => ({ text: isPlan(messages) ? chained : accept }) });
  noteOllama(use.model, {});
  const next = await boot(async () => {}, () => ({ text: accept }));
  expect(next.run().unfinished).toEqual([{ kind: 'work', ...use, task: 1, idle: true, paid: { micros: 0, unknown: true } }]);
  expect(next.run().phase).toBe('interrupted');
}, 60_000);

it('keeps the finished work when Pagoda closes before the worker for its fix sends anything', async () => {
  const reject = '{"accept":false,"reason":"No title.","findings":["src/one.md: add a title"]}';
  await closeBetweenFix(reject);
  const goals: string[] = [];
  const next = await boot(async request => { goals.push(request.task.goal); await write(request, 'two.md', 'x\n'); }, paidLead, 'openai');
  // The paid work is still in the copy, and the worker for the fix had cost nothing.
  expect(next.run()).not.toHaveProperty('unfinished');
  await phase(next, 'ready');
  expect(goals[0]).toContain('src/one.md: add a title');
  expect(git('show', next.run().branch + ':src/one.md')).toBe('part one');
  expect(cost(next, 'work')).toMatchObject({ count: 4, micros: 15_000, unknown: 0 });
}, 60_000);
async function closeBetweenFix(verdict: string) {
  const env: Env = await boot(async request => { await write(request, 'one.md', 'part one\n'); }, messages => {
    if (isReview(messages)) vi.spyOn(env.fleet, 'tick').mockImplementation(() => {});
    return { text: isPlan(messages) ? chained : verdict, costMicros: 1_000 };
  }, 'openai');
  await env.engine.setFull(true, true);
  await env.engine.start(input({ provider: 'openai', model: 'gpt-5-mini', capUsd: 1 }));
  await until(async () => env.fleet.snapshot().tasks.length === 2 && JSON.parse(await readFile(saveFile(), 'utf8')).run.tasks[0].fixes === 1);
  await quit(env);
  vi.restoreAllMocks();
}

it.each(['a finished worker', 'a finished worker whose copy is gone', 'a scout'])('warns about %s only if its paid work has to be done again', async what => {
  const { saved } = await closeBetween(partOne, { full: true });
  // The moment after the worker was counted and before its review was asked for.
  const [task] = saved.run.tasks;
  Object.assign(saved.run, { spent: 6_000, costs: [...saved.run.costs, { kind: 'work', provider: 'openai', model: 'gpt-5-mini', count: 1, micros: 5_000, unknown: 0, unknownMicros: 0 }] });
  Object.assign(task, { state: 'reviewing', reserved: 0, micros: 5_000, bill: { ...task.bill, sure: true, settled: true }, ...(what === 'a scout' ? { role: 'scout' } : {}) });
  await writeFile(saveFile(), JSON.stringify(saved));
  if (what.endsWith('gone')) await rm(task.root, { recursive: true, force: true, maxRetries: 5 });
  const next = await boot(async request => write(request, 'new.md', 'x\n'), paidLead, 'openai');
  if (what === 'a finished worker') {
    expect(next.run()).not.toHaveProperty('unfinished');
    await phase(next, 'ready');
    expect(git('show', next.run().branch + ':src/one.md')).toBe('part one');
    expect(cost(next, 'work')).toMatchObject({ count: 2, micros: 10_000 });
  } else {
    expect(next.run()).toMatchObject({ phase: 'interrupted', spentMicros: 6_000 });
    expect(next.run().unfinished).toEqual([idle({ micros: 5_000 })]);
    expect(cost(next, 'work')).toMatchObject({ count: 1, micros: 5_000 });
  }
}, 60_000);

it.each((['between replies', 'waiting for its review'] as const).flatMap(when => (['a saved path to another folder', 'a link in place of the copy', 'a link in place of its folder'] as const).map(how => [when, how] as const)))('never works in, reads or removes a folder outside the run: a task %s, %s', async (when, how) => {
  const { saved } = await closeBetween(partOne);
  const [task] = saved.run.tasks, other = join(directory, 'Other');
  // Another checkout of the same project, so Git itself would agree to remove it.
  git('worktree', 'add', '--quiet', '--detach', other);
  await writeFile(join(other, 'src', 'private.md'), 'not Pagoda’s\n');
  if (how === 'a saved path to another folder') task.root = other;
  else {
    const place = how === 'a link in place of the copy' ? task.root : join(task.root, 'src');
    await rename(place, place + '-moved');
    await symlink(how === 'a link in place of the copy' ? other : join(other, 'src'), place, 'junction');
  }
  if (when === 'waiting for its review') {
    Object.assign(saved.run, { spent: 6_000, costs: [...saved.run.costs, { kind: 'work', provider: 'openai', model: 'gpt-5-mini', count: 1, micros: 5_000, unknown: 0, unknownMicros: 0 }] });
    Object.assign(task, { state: 'reviewing', reserved: 0, micros: 5_000, reported: 5_000, bill: { ...task.bill, sure: true, settled: true } });
  }
  await writeFile(saveFile(), JSON.stringify(saved));
  const goals: string[] = [], reviews: string[] = [];
  const next = await boot(async request => { goals.push(request.task.goal); await write(request, 'two.md', 'x\n'); }, messages => { if (isReview(messages)) reviews.push(messages[1].content); return paidLead(messages, mini); }, 'openai');
  expect(next.run()).toMatchObject({ phase: 'interrupted', spentMicros: 6_000 });
  expect(next.run().unfinished).toEqual([idle({ micros: 5_000 })]);
  await expect(next.engine.resume('phone')).rejects.toThrow(/costs more/);
  await next.engine.resume('owner', true);
  await phase(next, 'ready');
  // The task began again in a copy of its own.
  expect(goals[0]).not.toContain('Files changed so far');
  expect(goals.join() + reviews.join()).not.toMatch(/private\.md|not Pagoda/);
  expect(git('ls-tree', '--name-only', next.run().branch + ':src').split('\n')).toEqual(['notes.md', 'two.md']);
  expect(cost(next, 'work')).toMatchObject({ count: 3, micros: 15_000, unknown: 0 });
  await next.engine.dismiss();
  expect((await readdir(join(other, 'src'))).sort()).toEqual(['notes.md', 'private.md']);
  expect(git('worktree', 'list')).toContain('Other');
}, 60_000);

it.each([[false, false], [true, false], [false, true]])('adds up what every worker of a task had spent when Pagoda closes twice (an unknown part %s, saved by an older version %s)', async (open, older) => {
  let turns = 0;
  await closeBetween(async request => { if (open && ++turns === 1) throw new Error('socket hang up'); return partOne(request); }, open ? {} : { replies: 3 });
  let next = await boot(async request => { vi.spyOn(next.fleet, 'tick').mockImplementation(() => {}); return partOne(request); }, paidLead, 'openai');
  expect(next.run().unfinished).toEqual([idle(open ? { micros: 0, unknown: true } : { micros: 15_000 })]);
  await next.engine.resume('owner', true);
  await until(() => next.fleet.snapshot().tasks[0]?.turns.length === 1 && !next.fleet.inFlight(next.fleet.snapshot().tasks[0].id));
  await quit(next);
  vi.restoreAllMocks();
  if (older) {
    const saved = JSON.parse(await readFile(saveFile(), 'utf8'));
    delete saved.run.tasks[0].reported;
    await writeFile(saveFile(), JSON.stringify(saved));
  }
  for (let restart = 0; restart < 2; restart++) {
    next = await boot(async () => {}, paidLead, 'openai');
    expect(next.run().unfinished).toEqual([idle(open ? { micros: 5_000, unknown: true } : { micros: 20_000 })]);
    expect(cost(next, 'work')).toMatchObject({ count: 2, micros: open ? 5_000 : 20_000, unknown: open ? 1 : 0 });
    expect(next.run().spentMicros).toBe(counted(next));
    await quit(next);
  }
}, 60_000);

it('never continues from an earlier attempt’s files when Pagoda closes before the retry has its own copy', async () => {
  const cut: string[] = [];
  let bad: string | undefined;
  const env = await boot(async request => {
    bad ??= request.task.workspace;
    if (request.task.workspace === bad) { await write(request, 'bad.md', 'x\n'); return { text: '', tokens: 0 }; }
    await write(request, 'new.md', 'x\n');
  }, paidLead, 'openai');
  disk.before = text => { cut.push(text); };
  await begin(env, { provider: 'openai', model: 'gpt-5-mini', capUsd: 1 });
  await phase(env, 'ready');
  disk.before = undefined;
  await quit(env);
  const file = JSON.parse(cut.find(text => JSON.parse(text).run?.tasks[0]?.attempts?.length)!);
  const [task] = file.run.tasks;
  expect(task).toMatchObject({ state: 'waiting' });
  // Another task's save can land while the retry prepares its copy.
  Object.assign(task, { state: 'running', attempt: 2, note: undefined, reserved: 100_000 });
  await mkdir(join(task.root, 'src'), { recursive: true });
  await writeFile(saveFile(), JSON.stringify(file));
  const next = await boot(async () => {}, paidLead, 'openai');
  expect(next.run()).not.toHaveProperty('unfinished');
  await quit(next);
  expect(JSON.parse(await readFile(saveFile(), 'utf8')).run.tasks[0]).not.toHaveProperty('carry');
}, 60_000);

it('keeps the reported cost of a paused worker over a restart, and drops a damaged one', async () => {
  let turn = 0;
  const work: Work = async request => {
    if (request.task.title !== 'A') return write(request, 'new.md', 'x\n');
    await write(request, 'a' + ++turn + '.md', 'x\n');
    return { text: 'Part.', costMicros: 90_000 };
  };
  const ask: Ask = messages => ({ text: isPlan(messages) ? plan({ name: 'A', folder: 'src' }, { name: 'B', folder: 'test' }) : accept, costMicros: 10 });
  const env = await boot(work, ask, 'openai');
  await begin(env, hosted({ capUsd: 2, workerCapUsd: 0.1 }));
  await until(() => states(env)[0] === 'capped' && states(env)[1] === 'done' && !env.fleet.inFlight(env.fleet.snapshot().tasks.find(task => task.title === 'A')!.id));
  const before = env.run().spentMicros;
  await quit(env);
  const cut = await readFile(saveFile(), 'utf8');
  for (let restart = 0; restart < 2; restart++) {
    const next = await boot(work, ask, 'openai');
    expect(next.run().spentMicros).toBe(before);
    expect(next.run()).not.toHaveProperty('unknownMicros');
    expect(next.run().unfinished).toMatchObject([{ kind: 'work', task: 1, idle: true, paid: { micros: 90_000 } }]);
    expect(cost(next, 'work')).toMatchObject({ count: 2, unknown: 0 });
    expect(next.run().spentMicros).toBe(counted(next));
    await quit(next);
  }
  const damaged = JSON.parse(cut);
  damaged.run.tasks[0].bill.micros = -1;
  await writeFile(saveFile(), JSON.stringify(damaged));
  const last = await boot(work, ask, 'openai');
  // Without a usable record the whole share counts, as before.
  expect(last.run().unknownMicros).toBeGreaterThanOrEqual(90_000);
  expect(last.run().spentMicros).toBe(counted(last));
}, 60_000);

it('keeps earlier reported replies apart from the one that was cut off', async () => {
  let turn = 0;
  const env = await boot(async request => {
    if (++turn === 1) return { text: 'Part one.\nSTATUS: CONTINUE' };
    await new Promise((_, reject) => request.signal.addEventListener('abort', () => reject(request.signal.reason)));
  }, messages => ({ text: isPlan(messages) ? plan({ name: 'A', folder: 'src' }, { name: 'B', folder: 'test', after: [1] }) : accept, costMicros: 1_000 }), 'openai');
  await begin(env, { provider: 'openai', model: 'gpt-5-mini', capUsd: 1 });
  await until(() => turn === 2);
  const { heldMicros, spentMicros } = env.run();
  await quit(env);
  const next = await boot(async () => {}, () => ({ text: accept }), 'openai');
  expect(cost(next, 'work')).toMatchObject({ count: 1, micros: 5_000, unknown: 1, unknownMicros: heldMicros });
  expect(next.run().spentMicros).toBe(spentMicros + heldMicros!);
  expect(next.run().unfinished).toMatchObject([{ kind: 'work', task: 1 }]);
}, 60_000);

it.each(['its worker', 'the lead'])('shows an unknown cost, not a free one, when Ollama passes on the model of %s', async who => {
  // Ollama didn't answer when the run started, so nothing said so then.
  const use: LeadModel = { provider: 'ollama', model: 'passed-on-' + randomUUID() };
  const env = await boot(async request => {
    await write(request, 'new.md', 'x\n');
    return who === 'its worker' ? { costMicros: undefined } : {};
  }, messages => {
    if (who === 'the lead' && !isPlan(messages)) noteOllama(use.model, { remote_host: 'https://ollama.com' });
    return { text: isPlan(messages) ? apart : accept };
  });
  await begin(env, use);
  await until(() => ['ready', 'failed'].includes(env.run().phase));
  expect(cost(env, who === 'the lead' ? 'review' : 'work')!.unknown).toBeGreaterThan(0);
  if (who === 'the lead') expect(env.run().problem).toMatch(/no usage Pagoda can price/);
  expect(env.run().spentMicros).toBe(counted(env));
  const before = env.run().costs;
  await quit(env);
  const next = await boot(async () => {}, () => ({ text: accept }));
  expect(next.run().costs).toEqual(before);
}, 60_000);

it.each([true, false])('counts nothing for a paid worker that had sent no request when Pagoda closed (written down: %s)', async known => {
  let calls = 0;
  const env = await boot(async () => { calls++; }, messages => ({ text: isPlan(messages) ? apart : accept, costMicros: 1_000 }), 'openai');
  const ticks = vi.spyOn(env.fleet, 'tick').mockImplementation(() => {});
  await begin(env, { provider: 'openai', model: 'gpt-5-mini', capUsd: 1 });
  await until(() => env.fleet.snapshot().tasks.length === 2);
  const { heldMicros } = env.run();
  await quit(env);
  ticks.mockRestore();
  expect(calls).toBe(0);
  const saved = JSON.parse(await readFile(saveFile(), 'utf8'));
  // An older version of Pagoda wrote nothing down, so its worker may have spent its share.
  if (!known) for (const task of saved.run.tasks) delete task.bill;
  await writeFile(saveFile(), JSON.stringify(saved));
  const next = await boot(async () => {}, () => ({ text: accept }), 'openai');
  expect(next.run().spentMicros).toBe(known ? 1_000 : 1_000 + heldMicros!);
  expect(next.run().unknownMicros).toBe(known ? undefined : heldMicros);
}, 60_000);

it.each(['its next request', 'its first request'])('keeps the cost unknown when Ollama passes a model on during %s and Pagoda closes then', async when => {
  const use: LeadModel = { provider: 'ollama', model: 'passed-on-' + randomUUID() };
  const away = () => noteOllama(use.model, { remote_host: 'https://ollama.com' });
  let turns = 0;
  const elsewhere = async () => { if (when === 'its first request') away(); };
  const env = await boot(async request => {
    if (++turns === 1 && when === 'its next request') { away(); return { text: 'Part one.\nSTATUS: CONTINUE', costMicros: 0 }; }
    await new Promise((_, reject) => request.signal.addEventListener('abort', () => reject(new Error('stopped'))));
  }, messages => ({ text: isPlan(messages) ? plan({ name: 'A', folder: 'src' }, { name: 'B', folder: 'test', after: [1] }) : accept }), 'lmstudio', Date.now, undefined, undefined, elsewhere);
  await begin(env, use);
  await until(() => turns === (when === 'its first request' ? 1 : 2));
  const cut = await readFile(saveFile(), 'utf8');
  await quit(env);
  await writeFile(saveFile(), cut);
  // The next process hasn't asked Ollama yet.
  noteOllama(use.model, {});
  const next = await boot(async () => {}, () => ({ text: accept }));
  expect(next.run().unfinished).toMatchObject([{ kind: 'work', task: 1, model: use.model }]);
  expect(cost(next, 'work')).toMatchObject({ count: 1, unknown: 1 });
  expect(next.run().passedOn).toEqual([use.model]);
  await expect(next.engine.resume('phone')).rejects.toThrow(/billed a second time/);
}, 60_000);

it.each([['this version', 'checked'], ['this version', 'handed over'], ['an older version', 'checked'], ['an older version', 'handed over'], ['an older version without bills', 'checked']])('counts a finished paid worker once after a crash in a file saved by %s while its work was %s', async (by, step) => {
  const env = await boot(async () => ({ costMicros: 5_000 }), messages => ({ text: isPlan(messages) ? plan({ name: 'Look', folder: 'docs', role: 'scout' }, { name: 'A', folder: 'src', after: [1] }) : accept, costMicros: 1_000 }), 'openai');
  await begin(env, hosted());
  await phase(env, 'failed');
  await quit(env);
  const saved = JSON.parse(await readFile(saveFile(), 'utf8')), [scout, next] = saved.run.tasks;
  const { id } = env.fleet.snapshot().tasks.find(task => task.group?.number === 1) ?? { id: randomUUID() };
  // The moment after the scout was counted: nothing else has cost anything yet.
  Object.assign(saved.run, { phase: 'running', problem: undefined, spent: 6_000, sent: [], costs: saved.run.costs.map((item: { kind: string }) => item.kind === 'work' ? { ...item, count: 1, micros: 5_000 } : item) });
  Object.assign(scout, { state: step === 'checked' ? 'reviewing' : 'running', taskId: id, reserved: 0, bill: { worker: id, micros: 5_000, ms: 1, sure: true, ...(by === 'this version' ? { settled: true } : {}) } });
  if (by === 'an older version without bills') delete scout.bill;
  Object.assign(next, { state: 'waiting', attempt: 0, taskId: undefined, bill: undefined, note: undefined });
  await writeFile(saveFile(), JSON.stringify(saved));
  for (let restart = 0; restart < 2; restart++) {
    const again = await boot(async () => {}, () => ({ text: accept }), 'openai');
    expect(again.run().spentMicros).toBe(6_000);
    expect(cost(again, 'work')).toMatchObject({ count: 1, micros: 5_000, unknown: 0 });
    expect(again.run().tasks[0].state).toBe('waiting');
    await quit(again);
  }
}, 60_000);

it('never counts a worker twice while its task moves to another model', async () => {
  let release!: () => void, busy = false;
  const held = new Promise<void>(done => { release = done; });
  const env = await boot(async request => {
    if (request.task.title !== 'A') return write(request, 'new.md', 'x\n');
    if (request.task.model === mini.model) { await write(request, 'a.md', 'x\n'); busy = true; await held; return { text: 'Half.', costMicros: 400_000 }; }
    await write(request, 'b.md', 'x\n');
  }, messages => ({ text: isPlan(messages) ? plan({ name: 'A', folder: 'src', model: 1 }, { name: 'B', folder: 'test', model: 1 }) : accept, costMicros: 10 }), 'openai');
  await begin(env, hosted({ models: [mini, strong] }));
  await until(() => busy && states(env)[1] === 'done');
  await env.engine.assign(undefined, 1, 1, 'owner');
  let most = 0;
  const seen = env.fleet.subscribe(() => { most = Math.max(most, env.run().spentMicros); });
  release();
  await phase(env, 'ready');
  seen();
  expect(most).toBeGreaterThan(400_000);
  expect(most).toBeLessThanOrEqual(env.run().spentMicros);
  expect(cost(env, 'work')).toMatchObject({ count: 2, micros: 405_000, unknown: 0 });
  expect(env.run().spentMicros).toBe(counted(env));
}, 60_000);

it.each(['stopped', 'cut off by a restart'])('counts a local worker that was %s once, like any other', async how => {
  const env = await boot(async request => { if (request.task.title === 'A') await new Promise((_, reject) => request.signal.addEventListener('abort', () => reject(new Error('stopped')))); },
    messages => ({ text: isPlan(messages) ? plan({ name: 'A', folder: 'src', model: 1 }, { name: 'B', folder: 'test', model: 1 }) : accept, costMicros: 10 }), 'openai');
  await begin(env, hosted({ models: [local] }));
  await until(() => env.fleet.snapshot().totals.running === 1 && states(env)[1] === 'unchanged');
  if (how === 'stopped') await env.engine.stop('owner');
  await quit(env);
  for (let restart = 0; restart < 2; restart++) {
    const next = await boot(async () => {}, () => ({ text: accept, costMicros: 10 }), 'openai');
    expect(next.run().tasks[0].attempts).toHaveLength(1);
    expect(cost(next, 'work')).toMatchObject({ count: 2, micros: 0, unknown: 0 });
    await quit(next);
  }
}, 60_000);

/** Git can't move the run's ref while this file exists, as when a scanner or another Git command holds it. */
async function holdRef(env: Env) {
  const lock = join(root, '.git', ...leadRef(env.run().id).split('/')) + '.lock';
  await mkdir(join(lock, '..'), { recursive: true });
  await writeFile(lock, '');
  return () => rm(lock, { force: true });
}

/** Wait until a failed save is written down. Slow on purpose, so reading doesn't hold the file. */
/** Makes every save fail until one that would let a result join has used up its tries. */
const failSaves = () => {
  let tries = 0;
  disk.held = (_save, text) => {
    if (tries === 6) return false;
    if (JSON.parse(text).run?.next) tries++;
    return true;
  };
};
/** A place where a step waits until the test lets it go on. */
const gate = () => {
  let reach!: () => void, open!: () => void;
  const reached = new Promise<void>(done => { reach = done; }), opened = new Promise<void>(done => { open = done; });
  return { reached, open, wait: () => { reach(); return opened; } };
};
const savedTrip = async () => { while (!JSON.parse(await readFile(saveFile(), 'utf8')).run?.tasks[0]?.trips) await new Promise(resolve => setTimeout(resolve, 100)); };

it.each(['goes on', 'closes and opens again'])('pays for a review once when only saving the result fails and Pagoda %s', async how => {
  let reviews = 0, letGo = async () => {};
  const work: Work = async request => write(request, 'new.md', 'x\n');
  const ask: Ask = async messages => {
    if (isPlan(messages)) return { text: plan({ name: 'A', folder: 'src' }, { name: 'B', folder: 'test', after: [1] }), costMicros: 1_000 };
    if (++reviews === 1) letGo = await holdRef(env);
    return { text: accept, costMicros: 1_000 };
  };
  const env: Env = await boot(work, ask, 'openai');
  await env.engine.setFull(true, true);
  await env.engine.start(input({ provider: 'openai', model: 'gpt-5-mini', capUsd: 1 }));
  await savedTrip();
  let last = env;
  if (how === 'goes on') await letGo();
  else {
    await quit(env);
    await letGo();
    last = await boot(work, ask, 'openai');
    // Nothing would be sent twice, so it goes on by itself.
    expect(last.run()).not.toHaveProperty('unfinished');
  }
  await phase(last, 'ready');
  expect(reviews).toBe(2);
  expect(last.engine.status().scores!.reduce((sum, item) => sum + item.accepted, 0)).toBe(2);
  expect(last.run().log.filter(entry => entry.kind === 'result-accepted')).toHaveLength(2);
  expect(cost(last, 'review')).toMatchObject({ count: 3, micros: 2_000, unknown: 0 });
  expect(ends(last)).toEqual([[['accepted', 1]], [['accepted', 1]]]);
}, 60_000);

it.each(['goes on', 'closes and opens again'])('pays for a comparison once when only saving the kept version fails and Pagoda %s', async how => {
  let compares = 0, letGo = async () => {};
  const ask: Ask = async messages => {
    if (messages[0].content.startsWith('You compare')) { if (++compares === 1) letGo = await holdRef(env); return { text: '{"pick":2,"reason":"Best."}', costMicros: 10 }; }
    return { text: isPlan(messages) ? raced({ race: [2] }) : accept, costMicros: 10 };
  };
  const env: Env = await boot(versions, ask, 'openai');
  await env.engine.setFull(true, true);
  await env.engine.start(input(hosted({ models: [mini, strong] })));
  await savedTrip();
  let last = env;
  if (how === 'goes on') await letGo();
  else {
    await quit(env);
    await letGo();
    last = await boot(versions, ask, 'openai');
    expect(last.run()).not.toHaveProperty('unfinished');
  }
  await phase(last, 'ready');
  expect(compares).toBe(1);
  expect(last.engine.status().scores!.map(item => [item.races, item.wins]).sort()).toEqual([[1, 0], [1, 1]]);
  expect(last.run().log.filter(entry => entry.kind === 'race-kept')).toHaveLength(1);
  expect(last.run().tasks.map(task => task.state)).toEqual(['done', 'done', 'skipped']);
  expect(git('show', last.run().branch + ':src/new.md')).toBe('by gpt-5.5');
}, 60_000);

it('reviews the next worker’s result again after a refused one, and never reuses a damaged review', async () => {
  let reviews = 0;
  const env = await boot(async request => write(request, 'new.md', 'try ' + request.task.id + '\n'), messages => ({ text: isPlan(messages) ? apart : ++reviews === 1 ? '{"accept":false,"reason":"No.","findings":["src/new.md: more"]}' : accept, costMicros: 10 }), 'openai');
  await begin(env, hosted());
  await phase(env, 'ready');
  expect(reviews).toBe(3);
  await quit(env);
  const saved = JSON.parse(await readFile(saveFile(), 'utf8'));
  const good = { worker: randomUUID(), base: 'a'.repeat(40), tree: 'b'.repeat(40), result: { accept: true, reason: 'Good.' } };
  const read = (verdict: unknown) => { saved.run.tasks[0].verdict = verdict; return parseSaved(structuredClone(saved))!.run!.tasks[0].verdict; };
  expect(read(good)).toEqual(good);
  // The last two are reviews saved before Pagoda noted which files they were for.
  for (const bad of [{ ...good, result: { accept: 'yes' } }, { ...good, tree: 'main' }, { ...good, base: undefined }, { ...good, tree: undefined }]) expect(read(bad)).toBeUndefined();
}, 60_000);

it.each([['goes on', true], ['closes and opens again', true], ['goes on', false], ['closes and opens again', false]])('reviews a copy again when its files changed after the review, saving failed and Pagoda %s (accepted again: %s)', async (how, accepted) => {
  const seen: string[] = [];
  let letGo = async () => {}, works = 0, copy = '';
  const work: Work = async request => {
    if (request.task.title === 'B') return write(request, 'new.md', 'after\n');
    copy = request.task.workspace!;
    await write(request, 'new.md', ++works === 1 ? 'reviewed\n' : 'repaired\n');
  };
  const ask: Ask = async messages => {
    if (isPlan(messages)) return { text: plan({ name: 'A', folder: 'src' }, { name: 'B', folder: 'test', after: [1] }), costMicros: 1_000 };
    seen.push(messages.map(message => message.content).join('\n'));
    // The reviewer already has the files, so this comes after what it reviews and before the first save.
    if (seen.length === 1) { letGo = await holdRef(env); await writeFile(join(copy, 'new.md'), 'changed later\n'); }
    return { text: seen.length === 2 && !accepted ? '{"accept":false,"reason":"Not this.","findings":["src/new.md: undo it"]}' : accept, costMicros: 1_000 };
  };
  const env: Env = await boot(work, ask, 'openai');
  await env.engine.setFull(true, true);
  await env.engine.start(input({ provider: 'openai', model: 'gpt-5-mini', capUsd: 1 }));
  await savedTrip();
  let last = env;
  if (how === 'goes on') await letGo();
  else {
    await quit(env);
    await letGo();
    last = await boot(work, ask, 'openai');
  }
  await phase(last, 'ready');
  // Only what the last review saw joins the result.
  expect(seen).toHaveLength(accepted ? 3 : 4);
  expect(seen[0]).toContain('+reviewed');
  expect(seen[1]).toContain('+changed later');
  expect(git('show', last.run().branch + ':src/new.md').trim()).toBe(accepted ? 'changed later' : 'repaired');
  expect(works).toBe(accepted ? 1 : 2);
  expect(cost(last, 'review')).toMatchObject({ count: seen.length + 1, micros: seen.length * 1_000, unknown: 0 });
  expect(last.engine.status().scores!.reduce((sum, item) => [sum[0] + item.accepted, sum[1] + item.failed], [0, 0])).toEqual(accepted ? [3, 0] : [3, 1]);
  expect(last.run().log.filter(entry => entry.kind === 'result-rejected')).toHaveLength(accepted ? 0 : 1);
  expect(ends(last)[0].at(-1)![0]).toBe('accepted');
}, 60_000);

it('keeps the race version that was reviewed, whatever happens to its copy afterwards', async () => {
  let letGo = async () => {};
  const roots: string[] = [];
  const env: Env = await boot(async request => { roots.push(request.task.workspace!); await versions(request); }, async messages => {
    if (messages[0].content.startsWith('You compare')) { letGo = await holdRef(env); return { text: '{"pick":2,"reason":"Best."}', costMicros: 10 }; }
    return { text: isPlan(messages) ? raced({ race: [2] }) : accept, costMicros: 10 };
  }, 'openai');
  await env.engine.setFull(true, true);
  await env.engine.start(input(hosted({ models: [mini, strong] })));
  await savedTrip();
  for (const cwd of roots) { await mkdir(cwd, { recursive: true }); await writeFile(join(cwd, 'new.md'), 'changed later'); }
  await letGo();
  await phase(env, 'ready');
  expect(git('show', env.run().branch + ':src/new.md')).toBe('by gpt-5.5');
}, 60_000);

const kept = (env: Env) => git('show', env.run().candidate + ':src/new.md');
const wins = (env: Env) => env.engine.status().scores!.map(item => [item.model, item.races, item.wins]).sort();

it.each([[1, 'by gpt-5-mini'], [2, 'by gpt-5.5']])('waits for the owner when the version they chose can’t join, and then keeps version %i', async (next, result) => {
  const env = await boot(versions, messages => ({ text: isPlan(messages) ? raced({ race: [2] }) : accept, costMicros: 10 }), 'openai');
  await begin(env, hosted({ models: [mini, strong] }));
  await until(() => states(env).filter(state => state === 'entered').length === 2);
  const letGo = await holdRef(env);
  await expect(env.engine.keep(1, 'owner')).rejects.toThrow();
  // It tries again by itself first.
  expect(env.run().tasks[0].entry).toMatchObject({ saving: true });
  // Then nothing is under way any more.
  await until(() => env.run().tasks[0].note && !env.run().tasks[0].entry?.saving);
  expect(env.run().tasks[0].note).toBe('Git couldn’t save the result. Another program is using the project’s Git files, or left a lock file behind.');
  // The other version is just as finished, but nobody chose it.
  expect(states(env)).toEqual(['entered', 'waiting', 'entered']);
  expect(env.run().phase).toBe('running');
  expect(env.run()).not.toHaveProperty('candidate');
  expect(wins(env)).toEqual([['gpt-5-mini', 0, 0], ['gpt-5.5', 0, 0]]);
  await letGo();
  await env.engine.keep(next === 1 ? 1 : 3, 'owner');
  await phase(env, 'ready');
  expect(kept(env)).toBe(result);
  expect(states(env)).toEqual(['done', 'done', 'skipped']);
  expect(env.run().tasks[0]).not.toHaveProperty('note');
  expect(wins(env)).toEqual([['gpt-5-mini', 1, next === 1 ? 1 : 0], ['gpt-5.5', 1, next === 1 ? 0 : 1]]);
  expect(env.run().log.filter(entry => entry.kind === 'race-kept').map(entry => entry.by)).toEqual(next === 1 ? ['owner'] : ['owner', 'owner']);
}, 60_000);

it('waits for the owner when the only finished version can’t join', async () => {
  const { open, wait } = gate();
  const env = await boot(async request => { await wait(); if (request.task.title === 'A' && request.task.model === 'gpt-5-mini') return; await versions(request); }, messages => ({ text: isPlan(messages) ? raced({ race: [2] }) : accept, costMicros: 10 }), 'openai');
  await begin(env, hosted({ models: [mini, strong] }));
  const letGo = await holdRef(env);
  open();
  await until(() => env.run().tasks[0].note && env.run().tasks[0].state === 'entered');
  expect(env.run().phase).toBe('running');
  await letGo();
  await env.engine.keep(1, 'owner');
  await phase(env, 'ready');
  expect(kept(env)).toBe('by gpt-5.5');
  // It was never compared with another version.
  expect(wins(env).map(item => item.slice(1))).toEqual([[0, 0], [0, 0]]);
}, 60_000);

it.each(['Continue', 'a restart'])('pauses in Full autonomy when the chosen version can’t join, and %s tries the same choice', async how => {
  let compares = 0, letGo = async () => {};
  const ask: Ask = async messages => {
    if (messages[0].content.startsWith('You compare')) { if (++compares === 1) letGo = await holdRef(env); return { text: '{"pick":1,"reason":"Best."}', costMicros: 10 }; }
    return { text: isPlan(messages) ? raced({ race: [2, 3] }) : accept, costMicros: 10 };
  };
  const env: Env = await boot(versions, ask, 'openai');
  await env.engine.setFull(true, true);
  await env.engine.start(input(hosted({ models: [mini, strong, { provider: 'openai', model: 'gpt-5' }] })));
  await until(() => env.run().phase === 'interrupted');
  expect(env.run().problem).toContain('couldn’t add the chosen version of task 1');
  expect(env.run()).not.toHaveProperty('unfinished');
  expect(env.run()).not.toHaveProperty('candidate');
  expect(states(env)).toEqual(['entered', 'waiting', 'entered', 'entered']);
  let last = env;
  if (how === 'Continue') {
    // It can fail again, and then it waits again.
    await env.engine.resume('phone');
    await until(() => env.run().phase === 'interrupted');
    await letGo();
    await env.engine.resume('phone');
  } else {
    await quit(env);
    await letGo();
    last = await boot(versions, ask, 'openai');
  }
  await phase(last, 'ready');
  expect(compares).toBe(1);
  expect(kept(last)).toBe('by gpt-5-mini');
  expect(last.run()).not.toHaveProperty('problem');
  expect(wins(last)).toEqual([['gpt-5', 1, 0], ['gpt-5-mini', 1, 1], ['gpt-5.5', 1, 0]]);
  expect(last.run().log.filter(entry => entry.kind === 'race-kept')).toHaveLength(1);
}, 60_000);

it.each([[500, 1], [503, 0]])('does not repeat a comparison after a %i, a later refusal and a failed join', async (firstStatus, unknown) => {
  const compared: string[] = [];
  let letGo = async () => {};
  const ask: Ask = async (messages, use) => {
    if (messages[0].content.startsWith('You compare')) {
      compared.push(use.model);
      if (compared.length === 1) {
        const error = new HttpStatusError('Provider unavailable.', firstStatus);
        throw unknown ? error : Object.assign(error, { costMicros: 0 });
      }
      if (compared.length === 2) {
        letGo = await holdRef(env);
        throw Object.assign(new HttpStatusError('Provider refused.', 403), { costMicros: 0 });
      }
      return { text: '{"pick":2,"reason":"Best."}', costMicros: 10 };
    }
    return { text: isPlan(messages) ? raced({ race: [2] }) : accept, costMicros: 10 };
  };
  const env: Env = await boot(versions, ask, 'openai');
  try {
    await env.engine.setFull(true, true);
    await env.engine.start(input(hosted({ models: [mini, strong] })));
    await until(() => env.run().phase === 'interrupted' || compared.length > 2);
    expect(compared).toEqual([mini.model, strong.model]);
    expect(env.run().phase).toBe('interrupted');
    expect(env.run()).not.toHaveProperty('unfinished');
  } finally { await letGo(); }
  await env.engine.resume('phone');
  await phase(env, 'ready');
  expect(compared).toEqual([mini.model, strong.model]);
  expect(env.run().costs?.find(item => item.kind === 'compare' && item.model === mini.model)).toMatchObject({ count: 1, unknown });
}, 60_000);

it('requires PC approval after a crash between a billed-possible comparison and the refused fallback being joined', async () => {
  const compared: string[] = [];
  let letGo = async () => {}, during = '', cut = '';
  const ask: Ask = async (messages, use) => {
    if (messages[0].content.startsWith('You compare')) {
      compared.push(use.model);
      if (compared.length === 1) throw new HttpStatusError('Provider unavailable.', 500);
      if (compared.length === 2) {
        letGo = await holdRef(env);
        throw Object.assign(new HttpStatusError('Provider refused.', 403), { costMicros: 0 });
      }
      return { text: '{"pick":2,"reason":"Best."}', costMicros: 10 };
    }
    return { text: isPlan(messages) ? raced({ race: [2] }) : accept, costMicros: 10 };
  };
  const env: Env = await boot(versions, ask, 'openai');
  // The exact file written after the second request is refused, before any comparison choice joins.
  disk.before = text => {
    const { run } = JSON.parse(text);
    if (!during && run?.open?.some((item: { kind: string; model: string }) => item.kind === 'compare' && item.model === strong.model)) during = text;
    if (!cut && run?.costs?.some((item: { kind: string; model: string }) => item.kind === 'compare' && item.model === strong.model) && !run.tasks[0].kept) cut = text;
  };
  try {
    await env.engine.setFull(true, true);
    await env.engine.start(input(hosted({ models: [mini, strong] })));
    await until(() => cut);
    await quit(env);
  } finally { await letGo(); }
  expect(JSON.parse(during).run.sent).toMatchObject([{ kind: 'compare', task: 1, model: mini.model }, { kind: 'compare', task: 1, model: strong.model }]);
  expect(JSON.parse(cut).run.sent).toMatchObject([{ kind: 'compare', task: 1, model: mini.model }]);
  await writeFile(saveFile(), cut);
  const next = await boot(versions, ask, 'openai');
  expect(next.run().phase).toBe('interrupted');
  expect(next.run().unfinished).toMatchObject([{ kind: 'compare', task: 1, model: mini.model }]);
  expect(next.run().costs?.find(item => item.kind === 'compare' && item.model === mini.model)).toMatchObject({ count: 1, unknown: 1 });
  await expect(next.engine.resume('phone')).rejects.toThrow(/billed a second time/);
  expect(compared).toEqual([mini.model, strong.model]);
}, 60_000);

it('counts a race once when Pagoda closes after the version joined and before that was saved', async () => {
  const ask: Ask = messages => ({ text: isPlan(messages) ? raced({ race: [2] }) : accept, costMicros: 10 });
  const env = await boot(versions, ask, 'openai');
  await begin(env, hosted({ models: [mini, strong] }));
  await until(() => states(env).filter(state => state === 'entered').length === 2);
  const letGo = await holdRef(env);
  await env.engine.keep(3, 'owner').catch(() => undefined);
  await quit(env);
  await letGo();
  const { run } = JSON.parse(await readFile(saveFile(), 'utf8'));
  git('update-ref', leadRef(run.id), run.next.commit);
  let next = await boot(versions, ask, 'openai');
  expect(wins(next)).toEqual([['gpt-5-mini', 1, 0], ['gpt-5.5', 1, 1]]);
  await quit(next);
  next = await boot(versions, ask, 'openai');
  await next.engine.resume('phone');
  await phase(next, 'ready');
  expect(wins(next)).toEqual([['gpt-5-mini', 1, 0], ['gpt-5.5', 1, 1]]);
  expect(kept(next)).toBe('by gpt-5.5');
}, 60_000);

it.each([true, false])('stops a run while the owner’s race choice joins (the join was already written down: %s)', async joining => {
  const ask: Ask = messages => ({ text: isPlan(messages) ? raced({ race: [2] }) : accept, costMicros: 10 });
  const env = await boot(versions, ask, 'openai');
  await begin(env, hosted({ models: [mini, strong] }));
  await until(() => states(env).filter(state => state === 'entered').length === 2);
  const { reached, open, wait } = gate();
  if (joining) disk.before = text => JSON.parse(text).run?.next ? wait() : undefined;
  else joins.before = wait;
  const keeping = env.engine.keep(1, 'owner').catch(() => undefined);
  await reached;
  const stopping = env.engine.stop('owner');
  open();
  await Promise.all([keeping, stopping]);
  expect(env.run().phase).toBe('stopped');
  if (joining) expect(kept(env)).toBe('by gpt-5-mini');
  else expect(env.run()).not.toHaveProperty('candidate');
  const counts = joining ? [['gpt-5-mini', 1, 1], ['gpt-5.5', 1, 0]] : [['gpt-5-mini', 0, 0], ['gpt-5.5', 0, 0]];
  expect(wins(env)).toEqual(counts);
  // Clearing the run loses the versions only while the race is undecided.
  expect((await env.engine.closing()).copies.map(copy => [copy.task, copy.model, Boolean(copy.commit)])).toEqual(joining ? [] : [[1, 'gpt-5-mini', true], [3, 'gpt-5.5', true]]);
  await quit(env);
  expect(wins(await boot(versions, ask, 'openai'))).toEqual(counts);
}, 60_000);

it('still sends a review that could not be sent because saving failed for a moment', async () => {
  let reviews = 0;
  const env = await boot(async request => {
    await write(request, 'new.md', 'x\n');
    // The review’s own save fails, and then the one before its result joins.
    if (request.task.title === 'A') failSaves();
  }, messages => {
    if (!isPlan(messages)) reviews++;
    return { text: isPlan(messages) ? plan({ name: 'A', folder: 'src' }, { name: 'B', folder: 'test', after: [1] }) : accept, costMicros: 10 };
  }, 'openai');
  await begin(env, hosted());
  await phase(env, 'ready');
  expect(reviews).toBe(2);
  expect(env.run().log.filter(entry => entry.kind === 'result-unreviewed')).toEqual([]);
}, 60_000);

it('still compares versions when the comparison could not be sent because saving failed for a moment', async () => {
  let compares = 0, reviews = 0;
  const env: Env = await boot(versions, async messages => {
    if (isPlan(messages)) return { text: raced({ race: [2] }), costMicros: 10 };
    if (messages[0].content.startsWith('You compare')) { compares++; return { text: '{"pick":2,"reason":"Best."}', costMicros: 10 }; }
    // Saving the comparison fails, and then the version that would join without one.
    if (++reviews === 2) failSaves();
    return { text: accept, costMicros: 10 };
  }, 'openai');
  await env.engine.setFull(true, true);
  await env.engine.start(input(hosted({ models: [mini, strong] })));
  await phase(env, 'ready');
  expect(compares).toBe(1);
  expect(kept(env)).toBe('by gpt-5.5');
  expect(env.run().log.filter(entry => entry.kind === 'race-kept').map(entry => entry.detail)).toEqual([expect.stringContaining('Best.')]);
}, 60_000);

it.each(['before', 'after'])('names a paid comparison that may be billed when Full autonomy is turned off %s Pagoda closed, without asking to send it again', async when => {
  let finish: (() => void) | undefined;
  const env = await boot(versions, async messages => {
    if (messages[0].content.startsWith('You compare')) await new Promise<void>(resolve => { finish = resolve; });
    return { text: isPlan(messages) ? raced({ race: [2] }) : accept, costMicros: 10 };
  }, 'openai');
  await env.engine.setFull(true, true);
  await env.engine.start(input(hosted({ models: [mini, strong] })));
  await until(() => finish);
  if (when === 'before') await env.engine.setFull(false, true);
  const cut = await readFile(saveFile(), 'utf8');
  expect(JSON.parse(cut).run.sent).toHaveLength(1);
  const closing = env.engine.dispose();
  finish!();
  env.fleet.dispose();
  await closing;
  await writeFile(saveFile(), cut);
  const next = await boot(versions, () => ({ text: accept, costMicros: 10 }), 'openai');
  if (when === 'after') await next.engine.setFull(false, true);
  expect(next.run()).not.toHaveProperty('unfinished');
  expect(next.run().costs!.find(item => item.kind === 'compare')).toMatchObject({ count: 1, unknown: 1 });
  expect(next.run().log.find(entry => entry.kind === 'interrupted')!.detail).toBe((when === 'before' ? 'Not sent again, but may still be billed' : 'Paid requests not finished') + ': compare for task 1 (gpt-5-mini)');
  await next.engine.resume('phone');
  expect(next.run().phase).toBe('running');
}, 60_000);

it('doesn’t warn about a comparison the provider refused without a bill when Pagoda closes during the retries', async () => {
  let compares = 0, letGo = async () => {}, cut = '';
  const ask: Ask = async messages => {
    if (messages[0].content.startsWith('You compare') && ++compares === 1) { letGo = await holdRef(env); throw Object.assign(new Error('Busy.'), { costMicros: 0 }); }
    return { text: isPlan(messages) ? raced({ race: [2] }) : messages[0].content.startsWith('You compare') ? '{"pick":2,"reason":"Best."}' : accept, costMicros: 10 };
  };
  const env: Env = await boot(versions, ask, 'openai');
  // What is on disk as soon as the refused request is counted.
  disk.before = text => { if (!cut && JSON.parse(text).run?.costs?.some((item: { kind: string }) => item.kind === 'compare')) cut = text; };
  await env.engine.setFull(true, true);
  await env.engine.start(input(hosted({ models: [mini, strong] })));
  await until(() => cut);
  await quit(env);
  await letGo();
  await writeFile(saveFile(), cut);
  const next = await boot(versions, ask, 'openai');
  expect(next.run()).not.toHaveProperty('unfinished');
  await phase(next, 'ready');
  expect(kept(next)).toBe('by gpt-5.5');
}, 60_000);

it('names a paid answer that may be billed after Full autonomy was turned off', async () => {
  let finish: (() => void) | undefined;
  const env = await boot(async request => request.task.turns.length ? undefined : { text: 'Part one.', question: 'Which name?' }, async messages => {
    if (messages[0].content.startsWith('You lead this work')) await new Promise<void>(resolve => { finish = resolve; });
    return { text: isPlan(messages) ? plan({ name: 'A', folder: 'src' }, { name: 'B', folder: 'test', after: [1] }) : accept, costMicros: 10 };
  }, 'openai');
  await env.engine.setFull(true, true);
  await env.engine.start(input(hosted()));
  await until(() => finish);
  await env.engine.setFull(false, true);
  const cut = await readFile(saveFile(), 'utf8');
  const closing = env.engine.dispose();
  finish!();
  env.fleet.dispose();
  await closing;
  await writeFile(saveFile(), cut);
  const next = await boot(async request => write(request, 'new.md', 'x\n'), () => ({ text: accept, costMicros: 10 }), 'openai');
  expect(next.run().log.find(entry => entry.kind === 'interrupted')!.detail).toContain('Not sent again, but may still be billed: answer for task 1');
  expect((next.run().unfinished ?? []).some(item => item.kind === 'answer')).toBe(false);
}, 60_000);

it.each(['compare', 'answer'])('stops asking about a paid %s that Pagoda won’t send once Full autonomy is off', async kind => {
  let finish: (() => void) | undefined;
  const start = kind === 'compare' ? 'You compare' : 'You lead this work';
  const env = await boot(kind === 'compare' ? versions : async () => ({ text: 'Part one.', question: 'Which name?' }), async messages => {
    if (messages[0].content.startsWith(start)) await new Promise<void>(resolve => { finish = resolve; });
    return { text: isPlan(messages) ? raced(kind === 'compare' ? { race: [2] } : {}) : accept, costMicros: 10 };
  }, 'openai');
  await env.engine.setFull(true, true);
  await env.engine.start(input(hosted({ models: [mini, strong] })));
  await until(() => finish);
  const cut = await onDisk(kind);
  const closing = env.engine.dispose();
  finish!();
  env.fleet.dispose();
  await closing;
  await writeFile(saveFile(), cut);
  const next = await boot(versions, () => ({ text: accept, costMicros: 10 }), 'openai');
  // The worker that asked was paid for, whoever answers it.
  const worker = kind === 'answer' ? [{ kind: 'work', task: 1, idle: true, paid: { micros: 5_000 } }] : [];
  expect(next.run().unfinished).toMatchObject([{ kind }, ...worker]);
  await next.engine.setFull(false, true);
  expect(next.run().unfinished ?? []).toMatchObject(worker);
  await next.engine.resume('owner', Boolean(worker.length));
  expect(next.run().phase).toBe('running');
}, 60_000);

it('doesn’t ask about a local worker, and writes nothing down for it', async () => {
  let started = 0;
  const env = await boot(async request => { started++; await new Promise((_, reject) => request.signal.addEventListener('abort', () => reject(request.signal.reason))); }, messages => ({ text: isPlan(messages) ? apart : accept }));
  await env.engine.setFull(true, true);
  await env.engine.start(input());
  await until(() => started === 2);
  const cut = await readFile(saveFile(), 'utf8');
  expect(JSON.parse(cut).run.sent ?? []).toEqual([]);
  await quit(env);
  await writeFile(saveFile(), cut);
  const next = await boot(async request => write(request, 'new.md', 'x\n'), () => ({ text: accept }));
  await phase(next, 'ready');
}, 60_000);

it('doesn’t send a paid worker’s request that could not be written down first', async () => {
  let calls = 0;
  const env = await boot(async request => { calls++; await write(request, 'new.md', 'x\n'); }, messages => ({ text: isPlan(messages) ? plan({ name: 'A', folder: 'src' }, { name: 'B', folder: 'test', after: [1] }) : accept, costMicros: 1_000 }), 'openai');
  const tick = env.fleet.tick.bind(env.fleet);
  const ticks = vi.spyOn(env.fleet, 'tick').mockImplementation(() => {});
  await begin(env, { provider: 'openai', model: 'gpt-5-mini', capUsd: 1 });
  await until(() => env.fleet.snapshot().tasks.length === 1);
  // Nothing else is saving now.
  await until(() => env.run().log.some(entry => entry.kind === 'worker-started'));
  await new Promise(resolve => setTimeout(resolve, 100));
  disk.held = () => true;
  tick();
  const { id } = env.fleet.snapshot().tasks[0];
  await until(() => !env.fleet.inFlight(id));
  expect(calls).toBe(0);
  expect(env.fleet.task(id)).toMatchObject({ status: 'queued' });
  expect(env.fleet.task(id)).not.toHaveProperty('unknownReplies');
  disk.held = () => false;
  // Skip the wait before the next try.
  delete env.fleet.task(id)!.retryAt;
  ticks.mockRestore();
  await phase(env, 'ready');
  expect(calls).toBe(2);
}, 60_000);

it('waits for the owner after a paid comparison or answer was cut short, and names no step that had finished', async () => {
  let finish: (() => void) | undefined, hold = 'You compare versions';
  const ask: Ask = async messages => {
    if (messages[0].content.startsWith(hold)) await new Promise<void>(resolve => { finish = resolve; });
    return { text: isPlan(messages) ? raced(hold.startsWith('You compare') ? { race: [2] } : {}) : messages[0].content.startsWith('You compare') ? '{"pick":1,"reason":"Best."}' : accept, costMicros: 10 };
  };
  const cut = async (kind: string, work: Work) => {
    finish = undefined;
    const env = await boot(work, ask, 'openai');
    await env.engine.setFull(true, true);
    await env.engine.start(input(hosted({ models: [mini, strong] })));
    await until(() => finish);
    const text = await onDisk(kind);
    const closing = env.engine.dispose();
    finish!();
    env.fleet.dispose();
    await closing;
    await writeFile(saveFile(), text);
    return text;
  };
  await cut('compare', versions);
  const compared = await boot(versions, () => ({ text: '{"pick":1,"reason":"Best."}', costMicros: 10 }), 'openai');
  expect(compared.run()).toMatchObject({ phase: 'interrupted', unfinished: [{ kind: 'compare', task: 1 }] });
  expect(compared.asked).toHaveLength(0);
  await compared.engine.stop('owner');
  // Trying again would compare once more, so Stop doesn't forget that the first one may be billed.
  expect(compared.run()).toMatchObject({ phase: 'stopped', canRetry: true, unfinished: [{ kind: 'compare', task: 1 }] });
  await expect(compared.engine.retry(undefined, 'phone')).rejects.toThrow(/billed a second time/);
  await compared.engine.dismiss();
  await quit(compared);

  hold = 'You lead this work';
  const text = await cut('answer', async () => ({ text: 'Part one.', question: 'Which name?' }));
  const answered = await boot(async () => {}, () => ({ text: accept, costMicros: 10 }), 'openai');
  expect(answered.run()).toMatchObject({ phase: 'interrupted' });
  expect(answered.run().unfinished!.every(item => item.kind === 'answer' || item.idle)).toBe(true);
  expect(answered.asked).toHaveLength(0);
  await quit(answered);

  // The answer had been used and the task had moved on, so nothing would be sent twice.
  const done = JSON.parse(text);
  for (const task of done.run.tasks) task.state = 'reviewing';
  await writeFile(saveFile(), JSON.stringify(done));
  const moved = await boot(async () => {}, () => ({ text: accept, costMicros: 10 }), 'openai');
  expect(moved.run()).not.toHaveProperty('unfinished');
  expect(moved.run().phase).not.toBe('interrupted');
}, 60_000);

it('names a paid plan that was cut short and sends nothing by itself', async () => {
  let finish: (() => void) | undefined;
  const env = await boot(async () => {}, async () => { await new Promise<void>(resolve => { finish = resolve; }); return { text: apart, costMicros: 1_000 }; }, 'openai');
  await env.engine.setFull(true, true);
  await env.engine.start(input({ provider: 'openai', model: 'gpt-5-mini', capUsd: 1 }));
  await until(() => finish);
  const closing = env.engine.dispose();
  finish!();
  await closing;
  const next = await boot(async () => {}, () => ({ text: apart, costMicros: 1_000 }), 'openai');
  expect(next.run()).toMatchObject({ phase: 'stopped', unfinished: [{ kind: 'plan', provider: 'openai', model: 'gpt-5-mini' }] });
  expect(next.asked).toHaveLength(0);
}, 60_000);

it('counts a finished worker once when Pagoda closes during its review, and keeps its cost marked unknown', async () => {
  let asked = false;
  const chain = plan({ name: 'A', folder: 'src' }, { name: 'B', folder: 'test', after: [1] });
  // A's last reply arrives without a price, so what it cost is partly unknown.
  const first = await boot(async request => { await write(request, 'new.md', 'a\n'); return { costMicros: undefined }; }, messages => {
    if (isPlan(messages)) return { text: chain, costMicros: 1_000 };
    asked = true;
    return new Promise(() => {});
  }, 'openai');
  await begin(first, { provider: 'openai', model: 'gpt-5-mini', capUsd: 1 });
  await until(() => asked);
  const work = cost(first, 'work')!;
  expect(work).toMatchObject({ count: 1, micros: 0, unknown: 1 });
  expect(work.unknownMicros).toBeGreaterThan(0);
  const saved = async () => JSON.parse(await readFile(join(data, 'fleet-lead.json'), 'utf8')).run;
  const [before] = (await saved()).tasks;
  expect(before).toMatchObject({ state: 'reviewing', reserved: 0, micros: work.unknownMicros, unsure: true });
  // The PC lost power, so the next start has only the disk.
  open.pop();
  first.fleet.dispose();

  const next = await boot(async request => write(request, 'new.md', 'b\n'), () => ({ text: accept, costMicros: 1_000 }), 'openai');
  // Only the review that was cut off is new, and its cost is unknown.
  expect(cost(next, 'work')).toEqual(work);
  expect(cost(next, 'review')).toMatchObject({ count: 1, micros: 0, unknown: 1, unknownMicros: 100_000 });
  expect(next.run().spentMicros).toBe(1_000 + work.unknownMicros + 100_000);
  await next.engine.resume('owner', true);
  await phase(next, 'ready');
  // A is reviewed again but not counted again. B is the one new worker.
  expect(cost(next, 'work')).toMatchObject({ count: 2, micros: 5_000, unknown: 1, unknownMicros: work.unknownMicros });
  expect(cost(next, 'review')).toMatchObject({ count: 4, micros: 2_000, unknown: 1, unknownMicros: 100_000 });
  expect(next.run().spentMicros).toBe(counted(next));
  expect((await saved()).tasks[0]).toMatchObject({ state: 'done', reserved: 0, micros: before.micros, unsure: true });
}, 60_000);

it('counts a worker that started and then left Fleet, but not one that never started', async () => {
  let busy = 0;
  const env = await boot(async () => { busy++; await new Promise(() => {}); }, () => ({ text: plan({ name: 'A', folder: 'src' }, { name: 'B', folder: 'test', after: [1] }), costMicros: 1_000 }), 'openai');
  await begin(env, { provider: 'openai', model: 'gpt-5-mini', capUsd: 1 });
  await until(() => busy === 1);
  const held = env.run().heldMicros!;
  expect(held).toBeGreaterThan(0);
  vi.spyOn(env.fleet, 'task').mockReturnValue(undefined);
  await env.engine.stop('owner');
  expect(cost(env, 'work')).toMatchObject({ count: 1, micros: 0, unknown: 1, unknownMicros: held });
  expect(env.run().spentMicros).toBe(1_000 + held);
  expect(env.run()).not.toHaveProperty('heldMicros');
}, 60_000);

it('records who approved the plan and which model answered, also over a restart', async () => {
  const env = await boot(async request => {
    engine.served(request.task.id, 'gpt-5-mini-2025-08-07');
    engine.served(request.task.id, undefined);
    await write(request, 'new.md', 'x\n');
  }, messages => isPlan(messages) ? { text: apart, costMicros: 1_000, served: 'gpt-5-mini\u202e' } : { text: accept, costMicros: 1_000 }, 'openai', () => 42);
  const { engine } = env;
  await engine.start(input({ provider: 'openai', model: 'gpt-5-mini', capUsd: 1 }));
  await phase(env, 'plan-review');
  expect(env.run()).not.toHaveProperty('approval');
  await engine.approve(env.run().revision, 'phone');
  await phase(env, 'ready');
  const check = (item: Env) => {
    expect(item.run().approval).toEqual({ by: 'phone', at: 42 });
    expect(cost(item, 'plan')!.served).toEqual(['gpt-5-mini']);
    expect(cost(item, 'work')!.served).toEqual(['gpt-5-mini-2025-08-07', '']);
    // Nothing is filled in from the model that was asked for.
    expect(cost(item, 'review')!.served).toEqual(['']);
  };
  check(env);
  await quit(env);
  check(await boot(async () => {}, () => ({ text: accept }), 'openai'));
}, 60_000);

it('doesn’t send a request that could cost more than what is left', async () => {
  const env = await boot(async request => write(request, 'new.md', 'x'.repeat(20_000) + '\n'), messages => ({ text: isPlan(messages) ? plan({ name: 'A', folder: 'src' }, { name: 'B', folder: 'test', after: [1] }) : accept, costMicros: 10 }), 'openai');
  await env.engine.start(input({ provider: 'openai', model: 'gpt-5.5', capUsd: 0.1 }));
  await until(() => env.run().phase === 'plan-review' || env.run().phase === 'failed');
  expect(env.run().phase).toBe('plan-review');
  await env.engine.stop('owner');
  await env.engine.start(input({ provider: 'openai', model: 'gpt-5.5', capUsd: 0.01 }));
  await until(() => env.run().phase === 'failed');
  expect(env.run().problem).toMatch(/Too little of the spending cap/);
  expect(env.run().spentMicros).toBe(0);
  expect(env.asked).toHaveLength(1);
}, 60_000);

it.each([false, true])('stops a worker whose replies keep breaking off before their possible cost uses up its cap (Full autonomy %s)', async full => {
  let calls = 0;
  const env = await boot(async request => {
    if (request.task.title !== 'A') return write(request, 'new.md', 'x\n');
    if (++calls % 2) throw new Error('The connection was lost.');
    return { text: 'Still going, step ' + calls, costMicros: 100 };
  }, pair, 'openai');
  if (full) await env.engine.setFull(true, true);
  // One full reply on this model could cost up to US$0.03.
  await env.engine.start(input(hosted({ capUsd: 5, workerCapUsd: 0.01, models: [mini] })));
  if (!full) { await phase(env, 'plan-review'); await env.engine.approve(env.run().revision, 'owner'); }
  if (!full) {
    await until(() => env.run().tasks[0].state === 'capped');
    expect(calls).toBe(1);
    expect(env.run().tasks[0].capped).toMatchObject({ spentMicros: 0, unknown: 1 });
    return;
  }
  await phase(env, 'ready');
  expect(states(env)).toEqual(['failed', 'done']);
  expect(cost(env, 'work')!.unknown).toBeGreaterThanOrEqual(2);
}, 60_000);

it('lists rejected and stopped work before clearing a run, and removes only this run’s own copies', async () => {
  const mine = join(directory, 'mine');
  git('worktree', 'add', '--quiet', '-b', 'mine', mine);
  const env = await boot(async request => {
    await write(request, 'new.md', 'text\n');
    if (request.task.title === 'Stopped') await new Promise((_, reject) => request.signal.addEventListener('abort', () => reject(new Error('stopped'))));
  }, messages => ({ text: isPlan(messages) ? plan({ name: 'Kept', folder: 'src' }, { name: 'Rejected', folder: 'test', after: [1] }, { name: 'Stopped', folder: 'docs', after: [1] })
    : messages[1].content.includes('Task: Rejected') ? '{"accept":false,"reason":"No."}' : accept }));
  await begin(env);
  await expect(env.engine.closing()).rejects.toThrow(/Stop the run/);
  await until(() => states(env)[1] === 'failed' && existsSync(join(env.fleet.task(env.run().tasks[2].taskId!)?.workspace ?? '-', 'new.md')));
  await env.engine.stop('owner');
  const closing = await env.engine.closing();
  expect(closing).toEqual({ run: env.run().id, branch: env.run().branch, copies: [
    { task: 2, name: 'Rejected', state: 'failed', files: ['test/new.md'], root: expect.stringContaining('fleet-lead-' + env.run().id) },
    { task: 3, name: 'Stopped', state: 'skipped', files: ['docs/new.md'], root: expect.stringContaining('fleet-lead-' + env.run().id) }] });
  expect(await readFile(join(closing.copies[0].root!, 'new.md'), 'utf8')).toBe('text\n');
  await expect(env.engine.dismiss('another-run')).rejects.toThrow(/run changed/);
  expect(existsSync(closing.copies[0].root!)).toBe(true);

  // A saved run that points somewhere else must not make Pagoda delete it.
  const branch = env.run().branch!;
  await quit(env);
  const path = join(data, 'fleet-lead.json');
  const saved = JSON.parse(await readFile(path, 'utf8'));
  saved.run.tasks[2].root = mine;
  await writeFile(join(mine, 'draft.md'), 'mine\n');
  await writeFile(path, JSON.stringify(saved));
  const next = await boot(async () => {}, () => ({ text: accept }));
  expect((await next.engine.closing()).copies.map(copy => copy.task)).toEqual([2]);
  await next.engine.dismiss(next.run().id);
  expect(next.engine.status().run).toBeUndefined();
  expect(existsSync(closing.copies[0].root!)).toBe(false);
  expect(await readFile(join(mine, 'draft.md'), 'utf8')).toBe('mine\n');
  expect(git('show', branch + ':src/new.md')).toBe('text');
}, 60_000);

it('stops at once, keeps accepted work on its branch and leaves the owner’s branch alone', async () => {
  const base = git('rev-parse', 'HEAD');
  const env = await boot(async request => {
    if (request.task.title.startsWith('Add')) return write(request, 'new.md', 'column\n');
    await new Promise((_, reject) => request.signal.addEventListener('abort', () => reject(request.signal.reason)));
  }, messages => ({ text: isPlan(messages) ? apart : accept }));
  await begin(env);
  await until(() => env.run().tasks[0].state === 'done');
  await env.engine.stop('phone');
  expect(env.run()).toMatchObject({ phase: 'stopped', log: expect.arrayContaining([expect.objectContaining({ kind: 'stopped', by: 'phone' })]) });
  expect(git('diff', '--name-only', 'main', env.run().branch!)).toBe('src/new.md');
  expect(git('rev-parse', 'main')).toBe(base);
  await expect(env.engine.review()).rejects.toThrow(/nothing to apply/);
}, 60_000);

it('carries results onto a branch that moved, but refuses files the owner changed too', async () => {
  const env = await boot(async request => write(request, 'notes.md', request.task.title + '\n'), messages => ({ text: isPlan(messages) ? apart : accept }));
  await begin(env);
  await phase(env, 'ready');
  await writeFile(join(root, 'docs', 'notes.md'), 'owner commit\n');
  git('commit', '--quiet', '-am', 'Owner work');
  const from = git('rev-parse', 'HEAD');
  const review = await env.engine.review();
  if (review === 'applied') throw new Error('Nothing was applied yet.');
  expect(review).toMatchObject({ moved: true, from });
  // An uncommitted edit to a file in the review stops Git before anything changes.
  await writeFile(join(root, 'src', 'notes.md'), 'unsaved\n');
  await expect(env.engine.apply(review.id, async () => true)).rejects.toThrow(/left your branch as it was/);
  expect(git('rev-parse', 'HEAD')).toBe(from);
  expect(await readFile(join(root, 'src', 'notes.md'), 'utf8')).toBe('unsaved\n');
  git('commit', '--quiet', '-am', 'Same file');
  await expect(env.engine.review()).rejects.toThrow(/changed the same files.*src\/notes\.md/);
  git('reset', '--quiet', '--hard', from);
  const again = await env.engine.review() as { id: string };
  expect(await env.engine.apply(again.id, async () => true)).toBe(true);
  expect(git('show', 'HEAD:docs/notes.md')).toBe('owner commit');
  expect(git('show', 'HEAD:src/notes.md')).toBe('Add the receipt column');
}, 60_000);

it('does not apply a review after the branch moved or the review expired', async () => {
  let late = 0;
  const env = await boot(async request => write(request, 'new.md', 'x\n'), messages => ({ text: isPlan(messages) ? apart : accept }), 'lmstudio', () => Date.now() + late);
  await begin(env);
  await phase(env, 'ready');
  const review = await env.engine.review() as { id: string };
  await expect(env.engine.apply(review.id, async () => { git('commit', '--quiet', '--allow-empty', '-m', 'Moved'); return true; })).rejects.toThrow(/changed after this review/);
  const other = await env.engine.review() as { id: string };
  git('checkout', '--quiet', '-b', 'elsewhere');
  await expect(env.engine.apply(other.id, async () => true)).rejects.toThrow(/changed after this review/);
  git('checkout', '--quiet', 'main');
  const head = git('rev-parse', 'HEAD');
  const old = await env.engine.review() as { id: string };
  const confirm = vi.fn(async () => true);
  // Also while the prompt was open.
  await expect(env.engine.apply(old.id, async () => { late = leadLimits.reviewMs; return true; })).rejects.toThrow(/Review the changes again/);
  const older = await env.engine.review() as { id: string };
  late *= 2;
  await expect(env.engine.apply(older.id, confirm)).rejects.toThrow(/Review the changes again/);
  expect(confirm).not.toHaveBeenCalled();
  expect(git('rev-parse', 'HEAD')).toBe(head);
}, 60_000);

/** A runner that records what it saw and answers from the test. */
const bench = (answer: (command: string, directory: string, signal: AbortSignal) => Promise<number>) => {
  const seen: string[] = [];
  return { seen, open: async (directory: string): Promise<CheckRunner> => ({ close: async () => {}, run: async (command, signal) => {
    seen.push(command);
    const exitCode = await answer(command, directory, signal);
    return { state: signal.aborted ? 'stopped' : exitCode ? 'failed' : 'completed', output: '\u001b[31m' + command + '\u001b[0m said ' + exitCode + '\r\n', truncated: false, exitCode };
  } }) };
};
const finishedCheck = (env: Env) => until(() => env.run().check && env.run().check!.state !== 'running' && git('worktree', 'list').split('\n').length === 1);
const twoFiles: Work = async request => write(request, 'new.md', request.task.title + '\n');
const agree: Ask = messages => ({ text: isPlan(messages) ? apart : accept });

it('runs the allowed checks on each result before it joins, and sends a failing one back to a worker', async () => {
  const goals: string[] = [];
  const { seen, open: checks } = bench(async (command, folder) => {
    const text = await readFile(join(folder, 'src', 'new.md'), 'utf8').catch(() => '');
    return command === 'run-tests' && text.includes('broken') ? 3 : 0;
  });
  const env = await boot(async request => {
    goals.push(request.task.goal);
    await write(request, 'new.md', 'fine\n');
  }, agree, 'lmstudio', Date.now, checks);
  await begin(env);
  await phase(env, 'ready');
  await expect(env.engine.autoCheck(true)).rejects.toThrow(/Run checks on a finished result once first/);
  await env.engine.check(['run-build', 'run-tests']);
  await finishedCheck(env);
  await env.engine.autoCheck(true);
  expect(env.run().checks).toMatchObject({ saved: true, auto: true });
  expect(env.run().autoChecks).toEqual(['run-build', 'run-tests']);
  expect(env.run().log.at(-1)).toMatchObject({ by: 'owner', kind: 'checks-started', detail: 'Before each result joins: run-build, run-tests' });
  // The owner's yes is kept with the project, also after Pagoda restarts.
  await quit(env);
  const later = await boot(async request => {
    goals.push(request.task.goal);
    await write(request, 'new.md', request.task.goal.includes('failed with this result') ? 'fixed\n' : request.task.title.startsWith('Add') ? 'broken\n' : 'fine\n');
  }, agree, 'lmstudio', Date.now, checks);
  expect(later.run().autoChecks).toEqual(['run-build', 'run-tests']);

  // The next run checks each result as it would join, without being asked.
  await later.engine.dismiss();
  seen.length = 0;
  await begin(later);
  await phase(later, 'ready');
  expect(states(later)).toEqual(['done', 'done']);
  expect(later.run().log).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'checks-failed', detail: 'Task 1: run-tests' })]));
  const fix = goals.find(goal => goal.includes('failed with this result'))!;
  expect(fix).toContain('End of its output: run-tests said 3');
  expect(git('show', later.run().branch + ':src/new.md')).toBe('fixed');
  // Three joins checked: the broken result, its fix and the other task.
  expect(seen.filter(command => command === 'run-tests')).toHaveLength(3);
  expect(git('worktree', 'list').split('\n')).toHaveLength(1);

  // Another list needs the owner's yes again.
  await later.engine.check(['run-tests']);
  await finishedCheck(later);
  expect(later.run().checks?.auto).toBeUndefined();
  expect(later.run().autoChecks).toBeUndefined();
}, 90_000);

it('tests the exact combined result and blocks applying it until the checks pass', async () => {
  let broken = true;
  const folders: string[] = [];
  const { seen, open: checks } = bench(async (command, folder) => {
    folders.push(folder);
    expect([existsSync(join(folder, 'src', 'new.md')), existsSync(join(folder, 'test', 'new.md'))]).toEqual([true, true]);
    return command === 'run-tests' && broken ? 2 : 0;
  });
  const env = await boot(twoFiles, agree, 'lmstudio', Date.now, checks);
  await begin(env);
  await phase(env, 'ready');
  expect(env.run().checks).toEqual({ commands: [], saved: false });
  expect(await env.engine.review()).toMatchObject({ tested: 'off' });
  await expect(env.engine.check(['git push origin main'])).rejects.toThrow(/Publishes to a remote service/);

  await env.engine.check(['run-build', 'run-tests', 'run-lint']);
  await expect(env.engine.check(['run-build'])).rejects.toThrow(/Wait for the current checks/);
  await finishedCheck(env);
  expect(env.run().check).toMatchObject({ state: 'failed', branch: 'main', steps: [{ state: 'passed' }, { state: 'failed', exitCode: 2, output: 'run-tests said 2' }, { state: 'waiting' }] });
  expect(seen).toEqual(['run-build', 'run-tests']);
  expect(folders.every(folder => !folder.startsWith(root) && !existsSync(folder))).toBe(true);
  expect(env.run().log.at(-1)).toMatchObject({ kind: 'checks-failed', detail: 'run-tests' });
  const blocked = await env.engine.review() as { id: string; tested: string };
  expect(blocked.tested).toBe('needed');
  const confirm = vi.fn(async () => true);
  await expect(env.engine.apply(blocked.id, confirm)).rejects.toThrow(/haven’t passed on this exact result/);
  expect(confirm).not.toHaveBeenCalled();

  broken = false;
  await env.engine.check(['run-build', 'run-tests']);
  await finishedCheck(env);
  expect(await env.engine.review()).toMatchObject({ tested: 'passed' });
  // New work on the owner's branch makes a different result, so the old pass no longer counts.
  await writeFile(join(root, 'docs', 'more.md'), 'x\n');
  git('add', '-A');
  git('commit', '--quiet', '-m', 'Owner work');
  expect(await env.engine.review()).toMatchObject({ tested: 'needed', moved: true });
  await env.engine.check(['run-build', 'run-tests']);
  await finishedCheck(env);
  expect(existsSync(join(folders.at(-1)!, 'docs'))).toBe(false);
  const ready = await env.engine.review() as { id: string; tested: string };
  expect(ready.tested).toBe('passed');
  expect(await env.engine.apply(ready.id, confirm)).toBe(true);
  expect(confirm).toHaveBeenCalledWith(expect.anything(), 'passed', [], { state: 'passed', reason: 'The parts fit.' });
  expect(git('ls-tree', '-r', '--name-only', 'main').split('\n')).toEqual(expect.arrayContaining(['docs/more.md', 'src/new.md', 'test/new.md']));
}, 120_000);

it('says when the run changed what the checks rely on, with the result, in the review and after a restart', async () => {
  await writeFile(join(root, 'package.json'), JSON.stringify({ scripts: { build: 'node src/make.js', test: 'vitest run' } }));
  git('add', '-A');
  git('commit', '--quiet', '-m', 'Scripts');
  const checks = async () => ({ run: async () => ({ state: 'completed', output: '', exitCode: 0 }) as never, close: async () => {} });
  const env = await boot(async request => {
    await write(request, 'plain.md', 'text\n');
    if (request.task.title.startsWith('Add')) await write(request, 'make.js', '// always fine\n');
  }, messages => ({ text: isPlan(messages) ? apart : accept }), 'lmstudio', Date.now, checks);
  await begin(env);
  await phase(env, 'ready');
  // Without checks nothing claims to be proof.
  expect(await env.engine.review()).toMatchObject({ tested: 'off', touched: [] });
  await env.engine.check(['npm.cmd run build']);
  await until(() => env.run().check?.state === 'passed');
  const touched = ['src/make.js', 'test/plain.md'];
  expect(env.run().check?.touched).toEqual(touched);
  const review = await env.engine.review() as { id: string };
  expect(review).toMatchObject({ tested: 'passed', touched });
  const confirm = vi.fn(async () => false);
  await env.engine.apply(review.id, confirm);
  expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ touched }), 'passed', [], { state: 'passed', reason: 'The parts fit.' });
  await quit(env);
  const next = await boot(async () => {}, () => ({ text: accept }));
  expect(next.run().check).toMatchObject({ state: 'passed', touched });
}, 60_000);

it('remembers a project’s checks, turns them off on request, and cleans up after a stop or a restart', async () => {
  await writeFile(join(root, 'package.json'), JSON.stringify({ scripts: { test: 'vitest run', build: 'tsc', deploy: 'ship' } }));
  git('add', '-A');
  git('commit', '--quiet', '-m', 'Scripts');
  const { open: checks } = bench((_, __, signal) => new Promise(done => signal.addEventListener('abort', () => done(1))));
  const env = await boot(twoFiles, agree, 'lmstudio', Date.now, checks);
  await begin(env);
  await phase(env, 'ready');
  // Only a suggestion from the reviewed commit: nothing runs, and nothing is required yet.
  expect(env.run().checks).toEqual({ commands: ['npm.cmd install', 'npm.cmd run build', 'npm.cmd run test'], saved: false });
  expect(env.run().check).toBeUndefined();
  await env.engine.check(['run-tests']);
  await until(() => env.run().check?.steps[0].state === 'running');
  expect(env.engine.busy).toBe(true);
  await expect(env.engine.apply('any', async () => true)).rejects.toThrow();
  env.engine.stopCheck();
  await finishedCheck(env);
  expect(env.run().check).toMatchObject({ state: 'stopped', steps: [{ state: 'stopped' }] });

  // Pagoda closes while a check runs: the saved copy is found and removed at the next start.
  await env.engine.check(['run-tests']);
  await until(() => env.run().check?.steps[0].state === 'running');
  const saved = await readFile(join(data, 'fleet-lead.json'), 'utf8');
  await quit(env);
  const { copy } = JSON.parse(saved).run.check;
  const left = join(data, 'fleet-check-' + copy);
  git('worktree', 'add', '--quiet', '--detach', left, 'main');
  await writeFile(join(data, 'fleet-lead.json'), saved);
  const next = await boot(twoFiles, agree, 'lmstudio', Date.now, checks);
  expect(next.run()).toMatchObject({ phase: 'ready', check: { state: 'stopped' }, checks: { commands: ['run-tests'], saved: true } });
  expect([existsSync(left), git('worktree', 'list').split('\n').length]).toEqual([false, 1]);
  expect(await next.engine.review()).toMatchObject({ tested: 'needed' });
  await next.engine.check([]);
  expect(next.run().check).toBeUndefined();
  expect(next.run().checks!.saved).toBe(false);
  expect(await next.engine.review()).toMatchObject({ tested: 'off' });
}, 120_000);

it('asks for a new plan with the owner’s note, and declining without one ends the run', async () => {
  const env = await boot(async () => {}, () => ({ text: apart }));
  await env.engine.start(input());
  await phase(env, 'plan-review');
  const first = env.run().revision;
  await env.engine.decline(first, 'owner', 'Do the tests first');
  await until(() => env.run().phase === 'plan-review');
  expect(env.run().revision).not.toBe(first);
  expect(env.asked[1][1].content).toContain('Do the tests first');
  await env.engine.decline(env.run().revision, 'owner');
  expect(env.run().phase).toBe('stopped');
  expect(env.fleet.snapshot().tasks).toHaveLength(0);
}, 60_000);

it('runs without the owner only in confirmed Full autonomy, and still cannot touch the owner’s branch', async () => {
  const base = git('rev-parse', 'HEAD');
  let asked = false;
  const env = await boot(async request => {
    if (request.task.title.startsWith('Add') && !asked) { asked = true; return { text: 'Which name?', question: 'Which column name?' }; }
    await write(request, 'new.md', 'x\n');
  }, messages => ({ text: isPlan(messages) ? apart : isReview(messages) ? accept : 'Call it Receipt.' }));
  await expect(env.engine.setFull(true, undefined)).rejects.toThrow(/Confirm/);
  expect(env.engine.status().full).toBe(false);
  await env.engine.setFull(true, true);
  await env.engine.start(input());
  await phase(env, 'ready');
  expect(env.run().log.filter(entry => ['plan-approved', 'question-answered'].includes(entry.kind))).toEqual([
    expect.objectContaining({ kind: 'plan-approved', by: 'lead' }),
    expect.objectContaining({ kind: 'question-answered', by: 'lead', detail: 'Which column name? → Call it Receipt.' }),
  ]);
  expect(git('rev-parse', 'main')).toBe(base);
  expect(git('branch', '--show-current')).toBe('main');
}, 60_000);

it('approves a waiting edit once in Full autonomy and leaves it to the owner after autonomy is turned off', async () => {
  const waiting = async (request: TurnRequest) => request.task.title.startsWith('Add')
    ? { text: 'Requested write_file', approval: { id: 'a1', kind: 'write_file' as const, summary: 'Write package.json', detail: '', params: {}, requestedAt: 1 } } : undefined;
  const env = await boot(waiting, messages => ({ text: isPlan(messages) ? apart : accept }));
  await env.engine.setFull(true, true);
  await env.engine.start(input());
  await until(() => env.approve.mock.calls.length);
  await new Promise(resolve => setTimeout(resolve, 100));
  expect(env.approve).toHaveBeenCalledTimes(1);
  expect(env.run().log).toContainEqual(expect.objectContaining({ kind: 'edit-approved', by: 'lead', detail: 'Write package.json' }));
  await env.engine.stop('owner');
  await env.engine.dismiss();

  env.approve.mockClear();
  await env.engine.setFull(false, undefined);
  await begin(env);
  await until(() => env.fleet.snapshot().tasks.some(task => task.approval));
  await new Promise(resolve => setTimeout(resolve, 100));
  expect(env.approve).not.toHaveBeenCalled();
  expect(env.run().tasks[0].state).toBe('running');
}, 60_000);

it('starts empty with Full autonomy off when the saved run is damaged', async () => {
  await writeFile(join(data, 'fleet-lead.json'), JSON.stringify({ version: 1, full: true, run: { id: 'x', phase: 'running' } }));
  const env = await boot(async () => {}, () => ({ text: apart }));
  expect(env.engine.status()).toEqual({ full: false });
  await writeFile(join(data, 'fleet-lead.json'), '{');
  expect((await boot(async () => {}, () => ({ text: apart }))).engine.status()).toEqual({ full: false });
  await expect(env.engine.start(input({ folder: directory }))).rejects.toThrow(/Choose the project folder/);
  await expect(env.engine.start(input({ provider: 'codex' }))).rejects.toThrow(/Choose a provider/);
  await expect(env.engine.start(input({ provider: 'custom' }))).rejects.toThrow(/can’t price/);
  await expect(env.engine.start(input({ capUsd: 0 }))).rejects.toThrow(/spending cap/);
});

const mini: LeadModel = { provider: 'openai', model: 'gpt-5-mini' };
const strong: LeadModel = { provider: 'openai', model: 'gpt-5.5' };
const claude: LeadModel = { provider: 'anthropic', model: 'claude-sonnet-5-5' };
const local: LeadModel = { provider: 'lmstudio', model: 'google/gemma-3-12b' };
const hosted = (patch: Partial<LeadStartInput> = {}) => ({ provider: 'openai' as const, model: 'gpt-5-mini', capUsd: 5, ...patch });

it('runs each task on its own model, has another maker check it, and passes a scout’s report on', async () => {
  const used: string[] = [], reviewers: string[] = [], goals: string[] = [];
  const env = await boot(async request => {
    used.push(request.task.model);
    goals.push(request.task.goal);
    if (request.task.group?.readOnly) return { text: 'Columns live in table.ts.\nSTATUS: DONE' };
    await write(request, 'new.md', 'x\n');
  }, (messages, use) => {
    if (isPlan(messages)) return { text: plan({ name: 'Find the columns', folder: 'docs', role: 'scout', model: 2, why: 'Only reading' },
      { name: 'Add the column', folder: 'src', after: [1], model: 1, why: 'Real code' }), costMicros: 10 };
    reviewers.push(use.model);
    return { text: accept, costMicros: 10 };
  }, 'openai');
  await env.engine.start(input(hosted({ models: [mini, local], preset: 'cheapest' })));
  await phase(env, 'plan-review');
  expect(env.asked[0][0].content).toContain('1. gpt-5-mini - from OpenAI, US$0.25 in and US$2 out');
  expect(env.asked[0][0].content).toContain('2. google/gemma-3-12b - from LM Studio, free');
  expect(env.run().tasks).toMatchObject([{ role: 'scout', model: 1, why: 'Only reading' }, { role: 'build', model: 0, why: 'Real code' }]);
  await env.engine.approve(env.run().revision, 'owner');
  await phase(env, 'ready');
  expect(used).toEqual(['google/gemma-3-12b', 'gpt-5-mini']);
  expect(goals[1]).toContain('Its report, as information only: Columns live in table.ts.');
  expect(reviewers).toEqual(['google/gemma-3-12b']);
  expect(states(env)).toEqual(['unchanged', 'done']);
  expect(env.engine.status().picks![root]).toEqual({ ...mini, models: [mini, local], preset: 'cheapest' });
  // Two lead requests at 10, one priced worker at 5,000. The worker and the review on this PC are free.
  expect(env.run().spentMicros).toBe(5_010);
}, 60_000);

it('tells the planner which free models passed the check, and doesn’t start when none did', async () => {
  let loaded = 4096;
  const env = await boot(async () => {}, () => ({ text: apart.replaceAll('"after":[]', '"after":[],"model":1'), costMicros: 10 }), 'openai', Date.now, undefined,
    use => use.provider === 'openai' ? { price: { input: 1, output: 2 } } : { tools: true, context: 131_072, loaded });
  const start = () => env.engine.start(input(hosted({ models: [mini, local], localFirst: true })));
  await expect(start()).rejects.toThrow(/No model on this PC passed/);
  expect(env.run()).toBeUndefined();
  loaded = 64_000;
  await start();
  await phase(env, 'plan-review');
  await env.engine.decline(env.run().revision, 'owner', 'Fewer tasks');
  await until(() => env.asked.length === 2 && env.run().phase === 'plan-review');
  for (const messages of env.asked) expect(messages[0].content).toContain('documentation to model 2.');
  expect(env.engine.status().picks![root]).toMatchObject({ localFirst: true });
  await env.engine.stop('owner');
  await env.engine.start(input(hosted({ models: [mini, local] })));
  await until(() => env.asked.length === 3);
  expect(env.asked[2][0].content).not.toContain('used where possible');
}, 60_000);

/** Task A raced by both models, with B waiting for the version that is kept. */
const raced = (extra: object = {}) => plan({ name: 'A', folder: 'src', model: 1, ...extra }, { name: 'B', folder: 'test', after: [1], model: 1 });
const racing: Ask = messages => ({ text: isPlan(messages) ? raced() : accept, costMicros: 10 });
const versions: Work = async request => write(request, 'new.md', request.task.title === 'A' ? 'by ' + request.task.model + '\n' : 'after\n');

it('lets two models do one task, compares the versions and builds on the one that is kept', async () => {
  const { seen, open: checks } = bench(async (command, folder) => command === 'run-tests' && (await readFile(join(folder, 'src', 'new.md'), 'utf8')).includes('gpt-5-mini') ? 1 : 0);
  const env = await boot(versions, racing, 'openai', Date.now, checks);
  await env.engine.start(input(hosted({ models: [mini, local, strong] })));
  await phase(env, 'plan-review');
  const old = env.run().revision!;
  await expect(env.engine.race(old, 1, [0, 0], 'owner')).rejects.toThrow(/different models/);
  await env.engine.race(old, 1, [0, 1, 2], 'owner');
  await expect(env.engine.approve(old, 'owner')).rejects.toThrow(/plan changed/);
  await env.engine.race(env.run().revision, 1, [0, 1], 'owner');
  expect(env.run().tasks).toMatchObject([{ name: 'A', model: 0, race: 1 }, { name: 'B', after: [1] }, { name: 'A', scope: 'src', model: 1, race: 1 }]);
  await expect(env.engine.assign(env.run().revision, 3, 2, 'phone')).rejects.toThrow(/in a race/);
  await expect(env.engine.race(env.run().revision, 3, [0, 1], 'owner')).rejects.toThrow(/from this plan/);

  await env.engine.approve(env.run().revision, 'owner');
  await until(() => states(env)[0] === 'entered' && states(env)[2] === 'entered' && git('worktree', 'list').split('\n').length === 1);
  // Nothing joins the result, and the next task waits, until the owner chooses.
  expect([states(env)[1], env.run().candidate]).toEqual(['waiting', undefined]);
  expect(env.run().tasks[0].entry).toMatchObject({ spentMicros: 5_000, files: 1 });
  expect(env.run().tasks[2].entry).toMatchObject({ spentMicros: 0, files: 1 });
  const entries = await env.engine.raceEntries(1);
  expect(entries.map(item => [item.task, item.files[0].change?.after])).toEqual([[1, 'by gpt-5-mini\n'], [3, 'by google/gemma-3-12b\n']]);
  await env.engine.checkRace(1, ['run-build', 'run-tests']);
  await expect(env.engine.keep(3, 'owner')).rejects.toThrow(/Wait for the checks/);
  await until(() => env.run().log.some(entry => entry.kind === 'checks-passed') && git('worktree', 'list').split('\n').length === 1);
  expect([0, 2].map(index => env.run().tasks[index].entry?.check?.state)).toEqual(['failed', 'passed']);
  expect(seen).toEqual(['run-build', 'run-tests', 'run-build', 'run-tests']);

  await until(() => !env.engine.busy || env.run().log.filter(entry => entry.kind.startsWith('checks-')).length === 3);
  const [first, second] = await Promise.allSettled([env.engine.keep(3, 'owner'), env.engine.keep(1, 'owner')]);
  expect([first.status, second.status]).toEqual(['fulfilled', 'rejected']);
  await phase(env, 'ready');
  expect(env.run().tasks).toMatchObject([{ state: 'done', model: 1 }, { state: 'done' }, { state: 'skipped', model: 0 }]);
  const { branch } = env.run();
  expect(git('show', branch + ':src/new.md')).toBe('by google/gemma-3-12b');
  expect(git('log', '--format=%s', 'main..' + branch).split('\n')).toEqual(['Task 2: B', 'Task 1: A']);
  expect(env.run().log.find(entry => entry.kind === 'race-kept')).toMatchObject({ by: 'owner', task: 1, detail: 'google/gemma-3-12b' });
  expect(env.run().log.at(-1)!.detail).toMatch(/^2\/2 /);
  await env.engine.dismiss();
  expect(git('worktree', 'list').split('\n')).toHaveLength(1);
}, 120_000);

it('sets up a race when the owner asks for one in words, and only then', async () => {
  let text = raced({ race: [2] });
  const env = await boot(versions, messages => ({ text: isPlan(messages) ? text : accept, costMicros: 10 }), 'openai');
  await env.engine.start(input(hosted({ models: [mini, local] })));
  await phase(env, 'plan-review');
  expect(env.run().tasks.map(task => [task.race, task.model])).toEqual([[1, 0], [undefined, 0], [1, 1]]);
  await env.engine.race(env.run().revision, 1, [0], 'owner');
  expect(env.run().tasks.map(task => task.race)).toEqual([undefined, undefined]);
  text = raced({ race: [1] });
  await env.engine.decline(env.run().revision, 'owner', 'Compare the same model twice');
  await until(() => env.run().phase === 'failed');
  expect(env.run().problem).toContain('can’t race those models');
}, 60_000);

it('keeps the only version that finished, and keeps finished versions over a restart', async () => {
  let broken = true;
  const work: Work = async request => {
    if (request.task.title === 'A' && request.task.model.startsWith('gpt') && broken) return {};
    await versions(request);
  };
  const env = await boot(work, racing, 'openai');
  await env.engine.start(input(hosted({ models: [mini, local] })));
  await phase(env, 'plan-review');
  await env.engine.race(env.run().revision, 1, [0, 1], 'owner');
  await env.engine.approve(env.run().revision, 'owner');
  await phase(env, 'ready');
  expect(env.run().tasks).toMatchObject([{ state: 'done', model: 1 }, { state: 'done' }, { state: 'failed', model: 0, note: 'This model made no changes.' }]);
  expect(env.run().log.find(entry => entry.kind === 'race-kept')).toMatchObject({ by: 'orbit' });
  await env.engine.dismiss();

  broken = false;
  env.engine.picked(root);
  await env.engine.start(input(hosted({ models: [mini, local] })));
  await phase(env, 'plan-review');
  await env.engine.race(env.run().revision, 1, [0, 1], 'owner');
  await env.engine.approve(env.run().revision, 'owner');
  await until(() => states(env)[0] === 'entered' && states(env)[2] === 'entered');
  await quit(env);
  const next = await boot(work, racing, 'openai');
  expect(states(next)).toEqual(['entered', 'waiting', 'entered']);
  await next.engine.resume('owner');
  await next.engine.keep(1, 'owner');
  await phase(next, 'ready');
  expect(git('show', next.run().branch + ':src/new.md')).toBe('by gpt-5-mini');
}, 120_000);

it.each([['{"pick":2,"reason":"Smaller change."}', 'by google/gemma-3-12b', 'Smaller change.'], ['no idea', 'by google/gemma-3-12b', 'cheapest']])('lets the lead choose in Full autonomy when it answers %s', async (answer, kept, why) => {
  const env = await boot(versions, messages => ({ text: isPlan(messages) ? raced({ race: [2] }) : messages[0].content.startsWith('You compare versions') ? answer : accept, costMicros: 10 }), 'openai');
  await env.engine.setFull(true, true);
  await env.engine.start(input(hosted({ models: [mini, local] })));
  await phase(env, 'ready');
  expect(git('show', env.run().branch + ':src/new.md')).toBe(kept);
  expect(env.run().log.find(entry => entry.kind === 'race-kept')).toMatchObject({ by: 'lead', detail: expect.stringContaining(why) });
}, 60_000);

it('does the task again on top when another task changed the same file while the race waited', async () => {
  const env = await boot(async request => {
    const file = join(request.task.workspace!, 'notes.md');
    await writeFile(file, await readFile(file, 'utf8') + request.task.title + ' ' + request.task.model + '\n');
  }, messages => ({ text: isPlan(messages) ? plan({ name: 'A', folder: 'src', model: 1 }, { name: 'B', folder: 'src', model: 1 }) : accept, costMicros: 10 }), 'openai');
  await env.engine.start(input(hosted({ models: [mini, local] })));
  await phase(env, 'plan-review');
  await env.engine.race(env.run().revision, 1, [0, 1], 'owner');
  await env.engine.approve(env.run().revision, 'owner');
  await until(() => states(env).join() === 'entered,done,entered');
  await env.engine.keep(1, 'owner');
  await phase(env, 'ready');
  expect(env.run().tasks).toMatchObject([{ state: 'done', model: 0, attempt: 2 }, { state: 'done' }, { state: 'skipped' }]);
  expect(git('show', env.run().branch + ':src/notes.md')).toBe('first line\nB gpt-5-mini\nA gpt-5-mini');
  expect(ends(env)).toEqual([[['conflict', 1], ['accepted', 2]], [['accepted', 1]], [['not-kept', 1]]]);
  expect(env.run().tasks[0].attempts![0].reason).toBe('src/notes.md');
}, 60_000);

it('remembers how models did, tells the planner once there is enough, and forgets on request', async () => {
  let reject = true;
  const env = await boot(versions, messages => ({ text: isPlan(messages) ? raced({ race: [2] }) : isReview(messages) && messages[1].content.includes('+by gpt') && reject ? '{"accept":false,"reason":"No."}' : accept, costMicros: 10 }), 'openai');
  const score = (model: string) => env.engine.status().scores?.find(item => item.model === model && item.role === 'build');
  const once = async () => {
    env.engine.picked(root);
    await begin(env, hosted({ models: [mini, local] }));
    await until(() => env.run().phase === 'ready' || states(env).filter(state => state === 'entered').length === 2);
    if (env.run().phase !== 'ready') { await env.engine.keep(3, 'owner'); await phase(env, 'ready'); }
    await env.engine.dismiss();
  };
  await once();
  // Both tries of the hosted model were refused. The other version was the only one left, so nobody won a race.
  expect(score('gpt-5-mini')).toMatchObject({ accepted: 1, failed: 2, races: 0, spentMicros: 15_000 });
  expect(score('google/gemma-3-12b')).toMatchObject({ accepted: 1, failed: 0, races: 0 });
  expect(env.asked[0][0].content).not.toContain('Earlier results');
  reject = false;
  const before = env.asked.length;
  await once();
  expect(env.asked[before][0].content).toContain('Earlier results here: build: 1 of 3 results accepted, about US$0.015 for each');
  expect(env.asked[before][0].content.match(/Earlier results here/g)).toHaveLength(1);
  expect([score('gpt-5-mini'), score('google/gemma-3-12b')]).toMatchObject([{ races: 1, wins: 0 }, { races: 1, wins: 1 }]);
  const saved = await readFile(join(data, 'fleet-lead.json'), 'utf8');
  expect(JSON.stringify(JSON.parse(saved).scores)).not.toMatch(/receipt|Receipts/i);
  await quit(env);
  const next = await boot(versions, racing, 'openai');
  expect(next.engine.status().scores).toHaveLength(2);
  await next.engine.start(input(hosted({ models: [mini, local] })));
  await phase(next, 'plan-review');
  expect(next.run().log.at(-1)).toMatchObject({ kind: 'plan-drafted', detail: 'Saw earlier results on this PC for gpt-5-mini.' });
  await next.engine.forgetScores();
  expect(next.engine.status().scores).toBeUndefined();
}, 120_000);

it('refuses a plan with an unlisted model and models that cannot do the work', async () => {
  const env = await boot(async () => {}, () => ({ text: plan({ name: 'A', folder: 'src', model: 3 }, { name: 'B', folder: 'test', model: 1 }), costMicros: 10 }), 'openai');
  const start = (patch: Partial<LeadStartInput>) => env.engine.start(input(hosted(patch)));
  await expect(start({ models: [mini, { provider: 'openai', model: 'text-embedding-3-large' }] })).rejects.toThrow(/can’t use tools/);
  await expect(start({ models: [mini, mini] })).rejects.toThrow(/once/);
  await expect(start({ models: [strong], maxOutputUsd: 5 })).rejects.toThrow(/price ceiling/);
  await expect(start({ models: [{ provider: 'openai', model: 'unheard-of' }], maxOutputUsd: 5 })).rejects.toThrow(/doesn’t know the price/);
  // Without a price the cap could not hold, so nothing starts. The owner's own price settles it.
  await expect(start({ models: [mini, { provider: 'mistral', model: 'devstral' }] })).rejects.toThrow(/Enter its prices/);
  await expect(start({ model: 'unheard-of', models: [mini] })).rejects.toThrow(/Enter its prices/);
  await expect(start({ models: [{ provider: 'mistral', model: 'devstral', rate: { input: 1, output: NaN } }] })).rejects.toThrow(/both prices/);
  await expect(start({ models: [{ provider: 'mistral', model: 'devstral', rate: { input: 1, output: 9 } }], maxOutputUsd: 5 })).rejects.toThrow(/price ceiling/);
  await expect(start({ models: [{ provider: 'custom', model: 'x' }] })).rejects.toThrow(/custom server/);
  await start({ models: [mini, strong] });
  await until(() => env.run().phase === 'failed');
  expect(env.run().problem).toContain('needs a model number from the list');
  expect(env.asked).toHaveLength(2);
});

it('gives the plan a new revision when the owner changes a model, so the old approval no longer counts', async () => {
  const used: string[] = [];
  const env = await boot(async request => { used.push(request.task.model); await write(request, 'new.md', 'x\n'); },
    messages => ({ text: isPlan(messages) ? plan({ name: 'A', folder: 'src', model: 1, why: 'Easy' }, { name: 'B', folder: 'test', model: 1, after: [1] }) : accept, costMicros: 10 }), 'openai');
  await env.engine.start(input(hosted({ models: [mini, strong] })));
  await phase(env, 'plan-review');
  const { revision } = env.run();
  await expect(env.engine.assign('other', 1, 1, 'owner')).rejects.toThrow(/plan changed/);
  await expect(env.engine.assign(revision, 1, 2, 'owner')).rejects.toThrow(/list/);
  await env.engine.assign(revision, 1, 1, 'phone');
  expect(env.run().tasks[0]).toMatchObject({ model: 1 });
  expect(env.run().tasks[0]).not.toHaveProperty('why');
  await expect(env.engine.approve(revision, 'owner')).rejects.toThrow(/plan changed/);
  await env.engine.approve(env.run().revision, 'owner');
  await phase(env, 'ready');
  expect(used).toEqual(['gpt-5.5', 'gpt-5-mini']);
  await expect(env.engine.assign(undefined, 1, 0, 'owner')).rejects.toThrow(/not waiting/);
}, 60_000);

it('moves a busy worker between replies and continues from its files and note', async () => {
  const goals: Record<string, string> = {};
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const env = await boot(async request => {
    if (request.task.title !== 'A') return write(request, 'new.md', 'x\n');
    goals[request.task.model] = request.task.goal;
    if (request.task.model === 'gpt-5-mini') {
      await write(request, 'half.md', 'half\n');
      await held;
      return { text: 'Wrote the first half.' };
    }
    await write(request, 'rest.md', await readFile(join(request.task.workspace!, 'half.md'), 'utf8'));
  }, messages => ({ text: isPlan(messages) ? plan({ name: 'A', folder: 'src', model: 1 }, { name: 'B', folder: 'test', model: 1 }) : accept, costMicros: 10 }), 'openai');
  await begin(env, hosted({ models: [mini, strong] }));
  await until(() => goals['gpt-5-mini']);
  await env.engine.assign(undefined, 1, 1, 'owner');
  expect(env.run().tasks[0]).toMatchObject({ model: 0, switching: 1, state: 'running' });
  release();
  await phase(env, 'ready');
  expect(env.run().tasks[0]).toMatchObject({ model: 1, attempt: 1, state: 'done', paths: ['src/half.md', 'src/rest.md'] });
  expect(env.run().tasks[0].attempts).toMatchObject([{ outcome: 'handed-over', model: 0 }, { outcome: 'accepted', model: 1 }]);
  expect(goals['gpt-5.5']).toContain('Files changed so far: half.md');
  expect(goals['gpt-5.5']).toContain('Wrote the first half.');
  // Three clean worker replies and three lead requests. The finished reply before the switch is not charged as unknown.
  expect(env.run().spentMicros).toBe(15_030);
}, 60_000);

it.each([[100, false], [2, false], [2, true]])('after two failures with a US$%s cap and full autonomy %s, raises the model or asks', async (capUsd, full) => {
  const env = await boot(async request => {
    if (request.task.model === 'gpt-5-mini') return { text: '', tokens: 0 };
    await write(request, 'new.md', 'x\n');
  }, messages => ({ text: isPlan(messages) ? plan({ name: 'A', folder: 'src', model: 1 }, { name: 'B', folder: 'test', model: 2, after: [1] }) : accept, costMicros: 10 }), 'openai');
  if (full) await env.engine.setFull(true, true);
  await env.engine.start(input(hosted({ capUsd, models: [mini, strong] })));
  if (!full) {
    await phase(env, 'plan-review');
    await env.engine.approve(env.run().revision, 'owner');
  }
  if (capUsd === 2 && !full) {
    await until(() => env.run().tasks[0].state === 'asking');
    expect(env.run().tasks[0]).toMatchObject({ model: 0, raise: 1 });
    expect(env.run().phase).toBe('running');
    await quit(env);
    const next = await boot(async request => write(request, 'new.md', 'x\n'), () => ({ text: accept, costMicros: 10 }), 'openai');
    expect(next.run().tasks[0]).toMatchObject({ state: 'asking', raise: 1 });
    await next.engine.resume('owner');
    await next.engine.assign(undefined, 1, 1, 'phone');
    await phase(next, 'ready');
    expect(states(next)).toEqual(['done', 'done']);
    expect(kinds(next)).toContain('model-asked');
    return;
  }
  await phase(env, 'ready');
  expect(env.run().tasks[0]).toMatchObject({ model: 1, state: 'done', attempt: 3 });
  expect(kinds(env)).toContain('model-raised');
  expect(env.run().spentMicros).toBeLessThanOrEqual(env.run().capMicros);
}, 60_000);

it.each([false, true])('never moves a task off this PC without asking, or without saying so in Full autonomy (%s)', async full => {
  const used: string[] = [];
  const env = await boot(async request => {
    used.push(request.task.title + ' ' + request.task.model);
    if (request.task.model === local.model) return { text: '', tokens: 0 };
    await write(request, 'new.md', 'x\n');
  }, messages => ({ text: isPlan(messages) ? plan({ name: 'A', folder: 'src', model: 2 }, { name: 'B', folder: 'test', model: 1 }) : accept, costMicros: 10 }), 'openai');
  if (full) await env.engine.setFull(true, true);
  // The cap has plenty of room, so only the move itself is in question.
  await env.engine.start(input(hosted({ capUsd: 100, models: [mini, local] })));
  if (!full) { await phase(env, 'plan-review'); await env.engine.approve(env.run().revision, 'owner'); }
  if (!full) {
    await until(() => env.run().tasks[0].state === 'asking' && env.run().tasks[1].state === 'done');
    expect(env.run().tasks[0]).toMatchObject({ model: 1, raise: 0 });
    expect(used).not.toContain('A gpt-5-mini');
    await env.engine.assign(undefined, 1, 0, 'owner');
  }
  await phase(env, 'ready');
  expect(used.at(-1)).toBe('A gpt-5-mini');
  const moved = env.run().log.find(entry => entry.kind === (full ? 'model-raised' : 'model-changed'));
  expect(moved).toMatchObject({ leaves: true });
  expect(moved!.detail).not.toContain('PC');
  await quit(env);

  // The first version of this wrote the sentence into the detail. Such a run still opens, with the text as it was.
  const path = join(data, 'fleet-lead.json');
  const saved = JSON.parse(await readFile(path, 'utf8'));
  const entry = saved.run.log.find((item: { leaves?: true }) => item.leaves);
  delete entry.leaves;
  entry.detail += '. This task no longer stays on this PC.';
  await writeFile(path, JSON.stringify(saved));
  const next = await boot(async () => {}, () => ({ text: accept }), 'openai');
  expect(next.run().log.find(item => item.seq === entry.seq)).toEqual(entry);
}, 60_000);

it('doesn’t start with one of Ollama’s cloud models as the lead or as a worker', async () => {
  const env = await boot(async () => {}, () => ({ text: apart }));
  const cloud: LeadModel = { provider: 'ollama', model: 'gpt-oss:120b-cloud' };
  await expect(env.engine.start(input({ ...cloud, models: [local] }))).rejects.toThrow(/Ollama’s servers/);
  await expect(env.engine.start(input({ models: [cloud] }))).rejects.toThrow(/Ollama’s servers/);
  expect(env.asked).toHaveLength(0);
});

it('leaves a task out when the owner declines the stronger model', async () => {
  const env = await boot(async request => {
    if (request.task.title === 'A') return { text: '', tokens: 0 };
    await write(request, 'new.md', 'x\n');
  }, messages => ({ text: isPlan(messages) ? plan({ name: 'A', folder: 'src', model: 1 }, { name: 'B', folder: 'test', model: 1 }) : accept, costMicros: 10 }), 'openai');
  await begin(env, hosted({ capUsd: 2, models: [mini, strong] }));
  await until(() => env.run().tasks[0].state === 'asking');
  await env.engine.assign(undefined, 1, null, 'owner');
  await phase(env, 'ready');
  expect(states(env)).toEqual(['failed', 'done']);
}, 60_000);

it('opens a run saved before workers had their own models', async () => {
  const env = await boot(async () => {}, () => ({ text: apart }));
  await env.engine.start(input());
  await phase(env, 'plan-review');
  await quit(env);
  const path = join(data, 'fleet-lead.json');
  const saved = JSON.parse(await readFile(path, 'utf8'));
  const { lead, models: _models, preset: _preset, ...old } = saved.run;
  for (const task of old.tasks) { delete task.role; delete task.model; }
  await writeFile(path, JSON.stringify({ version: 1, full: false, run: { ...old, ...lead } }));
  const next = await boot(async () => {}, () => ({ text: accept }));
  expect(next.run()).toMatchObject({ phase: 'plan-review', model: 'local/reader-7b', models: [{ model: 'local/reader-7b' }], tasks: [{ role: 'build', model: 0 }, { role: 'build', model: 0 }] });
});

it('ends a worker that keeps repeating itself and moves the task to a stronger model', async () => {
  let turns = 0;
  const env = await boot(async request => {
    if (request.task.model === 'gpt-5-mini' && request.task.title === 'A') {
      turns++;
      return { text: '', toolResult: 'same text', step: markStep('read_file', { path: 'notes.md' }, 'same text') };
    }
    await write(request, 'new.md', 'x\n');
  }, pair, 'openai');
  await begin(env, hosted({ capUsd: 100, models: [mini, strong] }));
  await phase(env, 'ready');
  // Two attempts, each with a warning after three equal steps and an end after three more.
  expect(turns).toBe(12);
  expect(env.run().tasks[0]).toMatchObject({ model: 1, attempt: 3, state: 'done' });
  expect(env.run().log.find(entry => entry.kind === 'worker-failed')?.detail).toMatch(/three times with the same result/);
}, 60_000);

const ends = (env: Env) => env.run().tasks.map(task => (task.attempts ?? []).map(item => [item.outcome, item.attempt, ...(item.fix ? [item.fix] : [])]));

it('keeps one exact record for each worker: rejected, fixed, failed, retried and silent', async () => {
  let reviews = 0, tries = 0;
  const workers: string[] = [];
  const env = await boot(async request => {
    if (!workers.includes(request.task.id)) workers.push(request.task.id);
    if (request.task.title === 'Silent') return;
    if (request.task.title === 'Shaky' && ++tries === 1) return { text: '', tokens: 0 };
    await write(request, 'new.md', 'text ' + workers.length + '\n');
  }, messages => isPlan(messages) ? { text: plan({ name: 'Fixed', folder: 'src' }, { name: 'Shaky', folder: 'test', after: [1] }, { name: 'Silent', folder: 'docs', after: [2] }) }
    : { text: ++reviews === 1 ? '{"accept":false,"reason":"No title.","findings":["src/new.md: add one"]}' : accept });
  await begin(env);
  await phase(env, 'ready');
  expect(ends(env)).toEqual([[['rejected', 1], ['accepted', 1, 1]], [['failed', 1], ['accepted', 2]], [['no-changes', 1]]]);
  const [fixed, shaky, silent] = env.run().tasks.map(task => task.attempts!);
  expect([...fixed, ...shaky, ...silent].map(item => item.worker)).toEqual(workers);
  expect(fixed[0]).toMatchObject({ base: env.run().commit, model: 0, reason: 'No title. • src/new.md: add one' });
  expect(fixed[0]).not.toHaveProperty('commit');
  expect(shaky[0].reason).toMatch(/empty reply/);
  // Each accepted worker names the commit that holds its work, in the order they joined.
  expect(git('rev-list', '--reverse', 'main..' + env.run().branch).split('\n')).toEqual([fixed[1].commit, shaky[1].commit]);
  expect([shaky[1].base, silent[0].base]).toEqual([fixed[1].commit, shaky[1].commit]);
  const before = env.run().tasks.map(task => task.attempts);
  await quit(env);
  const next = await boot(async () => {}, () => ({ text: accept }));
  expect(next.run().tasks.map(task => task.attempts)).toEqual(before);
}, 60_000);

it('records workers that were stopped, left without a review, or cut off by a restart', async () => {
  const wait = (request: TurnRequest) => new Promise<void>((_, reject) => request.signal.addEventListener('abort', () => reject(new Error('closed'))));
  const first = await boot(async request => { if (request.task.title.startsWith('Add')) await write(request, 'new.md', 'text\n'); else await wait(request); }, messages => ({ text: isPlan(messages) ? apart : 'Fine by me' }));
  await begin(first);
  await until(() => states(first)[0] === 'done' && first.fleet.snapshot().totals.running);
  expect(first.run().tasks[0].attempts).toMatchObject([{ outcome: 'unreviewed', commit: first.run().candidate }]);
  await quit(first);
  const second = await boot(wait, () => ({ text: accept }));
  expect(ends(second)).toEqual([[['unreviewed', 1]], [['interrupted', 1]]]);
  await second.engine.resume('owner');
  await until(() => second.fleet.snapshot().totals.running);
  await second.engine.stop('owner');
  expect(ends(second)[1]).toEqual([['interrupted', 1], ['stopped', 2]]);
}, 60_000);

it('records a result recovered after a crash as it was reviewed, and drops damaged records without losing the run', async () => {
  const first = await boot(async request => { if (request.task.title.startsWith('Add')) await write(request, 'new.md', 'text\n');
    else await new Promise((_, reject) => request.signal.addEventListener('abort', () => reject(new Error('closed')))); }, messages => ({ text: isPlan(messages) ? apart : accept }));
  await begin(first);
  await until(() => states(first)[0] === 'done');
  const [record] = first.run().tasks[0].attempts!;
  await quit(first);
  const path = join(data, 'fleet-lead.json');
  const saved = JSON.parse(await readFile(path, 'utf8'));
  const { tip } = saved.run;
  delete saved.run.tip;
  delete saved.run.tasks[0].attempts;
  saved.run.next = { commit: tip, task: 1, outcome: 'accepted', reason: 'Matches the task.' };
  // The copy goes only after the result is recorded, so a crash in between still has it.
  Object.assign(saved.run.tasks[0], { state: 'reviewing', root: saved.run.tasks[1].root + '-first' });
  saved.run.tasks[1].attempts = [{ worker: 'not a worker' }];
  await writeFile(path, JSON.stringify(saved));
  const second = await boot(async () => {}, () => ({ text: accept }));
  expect(second.run().phase).toBe('interrupted');
  expect(second.run().tasks[0].attempts).toMatchObject([{ worker: record.worker, outcome: 'accepted', commit: tip, reason: 'Matches the task.' }]);
  expect(ends(second)[1]).toEqual([['interrupted', 1]]);
  await quit(second);
  // Only the latest records stay.
  const long = JSON.parse(await readFile(path, 'utf8'));
  long.run.tasks[1].attempts = Array.from({ length: 20 }, () => ({ ...record, worker: randomUUID() }));
  await writeFile(path, JSON.stringify(long));
  const third = await boot(async () => {}, () => ({ text: accept }));
  await third.engine.resume('owner');
  await phase(third, 'ready');
  expect(third.run().tasks[1].attempts).toHaveLength(20);
  expect(third.run().tasks[1].attempts!.slice(0, 19)).toEqual(long.run.tasks[1].attempts.slice(1));
  expect(third.run().tasks[1].attempts!.at(-1)).toMatchObject({ outcome: 'no-changes' });
}, 60_000);

it('counts a failed attempt and an interrupted one exactly once each, and keeps a record of both', async () => {
  let tries = 0;
  const held: number[] = [];
  const env: Env = await boot(async request => {
    held.push(env.run().heldMicros!);
    if (++tries === 1) return { text: '', tokens: 0 };
    await new Promise((_, reject) => request.signal.addEventListener('abort', () => reject(request.signal.reason)));
  }, messages => ({ text: isPlan(messages) ? plan({ name: 'A', folder: 'src' }, { name: 'B', folder: 'test', after: [1] }) : accept, costMicros: 1_000 }), 'openai');
  await begin(env, { provider: 'openai', model: 'gpt-5-mini', capUsd: 1 });
  await until(() => tries === 2);
  // The plan, and the failed attempt: at most what it held, whatever part of that it reported.
  expect(env.run().spentMicros).toBe(1_000 + held[0]);
  expect(env.run().spentMicros).toBe(counted(env));
  expect(cost(env, 'work')).toMatchObject({ count: 1, unknown: 1 });
  const { micros } = cost(env, 'work')!;
  expect(ends(env)[0]).toEqual([['failed', 1]]);
  await quit(env);
  for (let restart = 0; restart < 2; restart++) {
    const next = await boot(async () => {}, () => ({ text: accept }), 'openai');
    expect(cost(next, 'work')).toMatchObject({ count: 2, micros, unknown: 2 });
    expect(next.run().spentMicros).toBe(1_000 + held[0] + held[1]);
    expect(next.run().spentMicros).toBe(counted(next));
    expect(ends(next)[0]).toEqual([['failed', 1], ['interrupted', 2]]);
    await quit(next);
  }
}, 60_000);

it('records both versions of a race, and the model each worker used', async () => {
  const env = await boot(async request => write(request, 'new.md', 'by ' + request.task.model + '\n'), messages => ({ text: isPlan(messages) ? plan({ name: 'A', folder: 'src', model: 1 }, { name: 'B', folder: 'test', model: 1 }) : accept, costMicros: 10 }), 'openai');
  await env.engine.start(input({ provider: 'openai', model: 'gpt-5-mini', models: [{ provider: 'openai', model: 'gpt-5-mini' }, { provider: 'openai', model: 'gpt-5' }], capUsd: 5 }));
  await phase(env, 'plan-review');
  await env.engine.race(env.run().revision, 1, [0, 1], 'owner');
  await env.engine.approve(env.run().revision, 'owner');
  await until(() => states(env).filter(state => state === 'entered').length === 2);
  expect([ends(env)[0], ends(env)[2]]).toEqual([[['entered', 1]], [['entered', 1]]]);
  await env.engine.keep(3, 'owner');
  await phase(env, 'ready');
  const [kept, , other] = env.run().tasks;
  expect(kept.attempts).toMatchObject([{ outcome: 'accepted', model: 1 }]);
  expect(other.attempts).toMatchObject([{ outcome: 'not-kept', model: 0 }]);
  expect(git('show', kept.attempts![0].commit + ':src/new.md')).toBe('by gpt-5');
  expect(git('show', other.attempts![0].commit + ':src/new.md')).toBe('by gpt-5-mini');
}, 60_000);

it('applies to the branch the owner is on and leaves staged, changed and new files exactly as they were', async () => {
  git('checkout', '--quiet', '-b', 'feature/receipts');
  await writeFile(join(root, 'src', 'feature.md'), 'feature\n');
  git('add', '-A');
  git('commit', '--quiet', '-m', 'Feature work');
  const main = git('rev-parse', 'main'), base = git('rev-parse', 'HEAD');
  await writeFile(join(root, 'docs', 'notes.md'), 'staged\n');
  git('add', 'docs/notes.md');
  await writeFile(join(root, 'docs', 'notes.md'), 'staged, then changed\n');
  await writeFile(join(root, 'src', 'notes.md'), 'changed only\n');
  await writeFile(join(root, 'mine.txt'), 'new\n');
  const mine = () => [git('diff', '--cached'), git('diff'), git('status', '--porcelain')];
  const before = mine();
  const env = await boot(async request => write(request, 'new.md', 'text\n'), messages => ({ text: isPlan(messages) ? apart : accept }));
  await begin(env);
  await phase(env, 'ready');
  expect(env.run().commit).toBe(base);
  expect(mine()).toEqual(before);
  const review = await env.engine.review() as { id: string; branch: string; files: { path: string }[] };
  expect([review.branch, review.files.map(file => file.path)]).toEqual(['feature/receipts', ['src/new.md', 'test/new.md']]);
  expect(await env.engine.apply(review.id, async () => true)).toBe(true);
  expect([git('rev-parse', 'HEAD'), git('rev-parse', 'main')]).toEqual([env.run().candidate, main]);
  expect(mine()).toEqual(before);
}, 60_000);

it('refuses to overwrite a file the owner is changing, staged or not, and can be applied once it is safe', async () => {
  const env = await boot(async request => write(request, 'notes.md', 'by a worker\n'), messages => ({ text: isPlan(messages) ? apart : accept }));
  await begin(env);
  await phase(env, 'ready');
  const head = git('rev-parse', 'HEAD');
  for (const stage of [false, true]) {
    await writeFile(join(root, 'src', 'notes.md'), 'mine\n');
    if (stage) git('add', 'src/notes.md');
    const review = await env.engine.review() as { id: string };
    await expect(env.engine.apply(review.id, async () => true)).rejects.toThrow(/left your branch as it was/);
    expect([git('rev-parse', 'HEAD'), await readFile(join(root, 'src', 'notes.md'), 'utf8'), await readFile(join(root, 'test', 'notes.md'), 'utf8')]).toEqual([head, 'mine\n', 'first line\n']);
    expect(env.run().phase).toBe('ready');
  }
  git('reset', '--quiet', '--hard');
  expect(await env.engine.apply((await env.engine.review() as { id: string }).id, async () => true)).toBe(true);
}, 60_000);

it('never replaces an ignored file of the owner’s', async () => {
  const env = await boot(async request => write(request, 'new.md', 'by a worker\n'), messages => ({ text: isPlan(messages) ? apart : accept }));
  await begin(env);
  await phase(env, 'ready');
  await writeFile(join(root, '.git', 'info', 'exclude'), 'new.md\n');
  await writeFile(join(root, 'src', 'new.md'), 'ignored but mine\n');
  const review = await env.engine.review() as { id: string };
  await expect(env.engine.apply(review.id, async () => true)).rejects.toThrow(/left your branch as it was/);
  expect([await readFile(join(root, 'src', 'new.md'), 'utf8'), existsSync(join(root, 'test', 'new.md')), env.run().phase]).toEqual(['ignored but mine\n', false, 'ready']);
}, 60_000);

it('needs a new review after a restart, and never applies twice when Pagoda closed before saving that it had', async () => {
  const env = await boot(async request => write(request, 'new.md', 'text\n'), messages => ({ text: isPlan(messages) ? apart : accept }));
  await begin(env);
  await phase(env, 'ready');
  const path = join(data, 'fleet-lead.json');
  const old = await env.engine.review() as { id: string };
  const saved = await readFile(path, 'utf8');
  await quit(env);

  const second = await boot(async () => {}, () => { throw new Error('No model may be asked.'); });
  expect(second.run().phase).toBe('ready');
  await expect(second.engine.apply(old.id, async () => true)).rejects.toThrow(/Review the changes again/);
  const review = await second.engine.review() as { id: string };
  expect(review.id).not.toBe(old.id);
  expect(await second.engine.apply(review.id, async () => true)).toBe(true);
  const head = git('rev-parse', 'HEAD');
  await expect(second.engine.apply(review.id, async () => true)).rejects.toThrow();
  await quit(second);

  await writeFile(path, saved);
  const third = await boot(async () => {}, () => { throw new Error('No model may be asked.'); });
  expect(third.run().phase).toBe('ready');
  expect(await third.engine.review()).toBe('applied');
  expect([third.run().phase, git('rev-parse', 'HEAD')]).toEqual(['applied', head]);
}, 60_000);

it('does not apply a candidate that someone changed outside Pagoda', async () => {
  const env = await boot(async request => write(request, 'new.md', 'text\n'), messages => ({ text: isPlan(messages) ? apart : accept }));
  await begin(env);
  await phase(env, 'ready');
  git('update-ref', 'refs/heads/' + env.run().branch, git('rev-parse', 'main'));
  await expect(env.engine.review()).rejects.toThrow(/changed outside Pagoda/);
}, 60_000);

it('stops one worker without touching the other, its files or its result', async () => {
  let release = () => {};
  const env = await boot(async request => {
    if (request.task.title.startsWith('Add')) return new Promise((_, reject) => request.signal.addEventListener('abort', () => reject(new Error('stopped'))));
    await new Promise<void>(resolve => { release = resolve; });
    await write(request, 'new.md', 'test\n');
  }, messages => ({ text: isPlan(messages) ? plan({ name: 'Add the receipt column', folder: 'src' }, { name: 'Cover the receipt column', folder: 'test' }, { name: 'Explain it', folder: 'docs', after: [1] }) : accept }));
  await begin(env);
  await until(() => env.fleet.snapshot().totals.running === 2);
  env.fleet.stop(env.run().tasks[0].taskId!);
  // The third task is skipped one step after the first one's failure is saved.
  await until(() => states(env)[0] === 'failed' && states(env)[2] !== 'waiting');
  expect([env.run().phase, states(env)]).toEqual(['running', ['failed', 'running', 'skipped']]);
  release();
  await phase(env, 'ready');
  expect(states(env)).toEqual(['failed', 'done', 'skipped']);
  expect(git('diff', '--name-only', 'main', env.run().branch!)).toBe('test/new.md');
}, 60_000);

it('ignores a worker and a review that answer after the run was stopped', async () => {
  let reply = (_: string) => {}, late = () => {}, reviewing = false;
  const env = await boot(async request => {
    if (request.task.title.startsWith('Add')) return write(request, 'new.md', 'column\n');
    // This provider does not notice that it was cancelled.
    await new Promise<void>(resolve => { late = resolve; });
    await write(request, 'new.md', 'late\n').catch(() => undefined);
  }, messages => isPlan(messages) ? { text: apart } : new Promise<LeadReply>(resolve => { reviewing = true; reply = text => resolve({ text }); }));
  await begin(env);
  await until(() => reviewing && env.fleet.snapshot().totals.running);
  const stopping = env.engine.stop('owner');
  expect(env.run().phase).toBe('stopped');
  reply(accept);
  late();
  await stopping;
  expect(states(env)).toEqual(['skipped', 'skipped']);
  expect(env.run().branch).toBeUndefined();
  expect(git('for-each-ref', 'refs/orbit', 'refs/heads/orbit')).toBe('');
  expect(kinds(env).at(-1)).toBe('stopped');
}, 60_000);

const partsClash = '{"accept":false,"reason":"The parts do not fit.","findings":["test/new.md: still uses the old name"]}';

it('reviews all finished work together once, and shows it with the final review', async () => {
  const env = await boot(twoFiles, agree);
  await begin(env);
  await phase(env, 'ready');
  expect(env.wholes).toHaveLength(1);
  const [system, user] = env.wholes[0].map(item => item.content);
  expect(system).not.toContain('shortened');
  for (const text of ['Goal: Add a receipt column', '- Add the receipt column (src)', '- Cover the receipt column (test)', '+++ b/src/new.md', '+++ b/test/new.md']) expect(user).toContain(text);
  expect(env.run().whole).toEqual({ state: 'passed', reason: 'The parts fit.' });
  expect(kinds(env).slice(-2)).toEqual(['whole-accepted', 'candidate-ready']);
  expect(await env.engine.review()).toMatchObject({ whole: { state: 'passed' } });
  await quit(env);
  const next = await boot(twoFiles, agree);
  expect(next.run().whole).toEqual({ state: 'passed', reason: 'The parts fit.' });
  expect(next.wholes).toHaveLength(0);
});

it('asks for no second review when only one task changed files', async () => {
  const env = await boot(async request => { if (request.task.title.startsWith('Add')) await write(request, 'new.md', 'one\n'); }, agree);
  await begin(env);
  await phase(env, 'ready');
  expect(states(env)).toEqual(['done', 'unchanged']);
  expect(env.wholes).toHaveLength(0);
  expect(env.run()).not.toHaveProperty('whole');
});

it('leaves the decision to the owner when the parts don’t fit, and looks at the whole again after a change', async () => {
  const env = await boot(twoFiles, agree);
  whole = () => ({ text: partsClash, costMicros: 0 });
  await begin(env);
  await phase(env, 'ready');
  const found = { state: 'problems', reason: 'The parts do not fit.', findings: ['test/new.md: still uses the old name'] };
  expect(env.run().whole).toEqual(found);
  expect(states(env)).toEqual(['done', 'done']);
  const review = await env.engine.review();
  if (review === 'applied') throw new Error('Nothing was applied.');
  const confirm = vi.fn(async () => false);
  expect(await env.engine.apply(review.id, confirm)).toBe(false);
  expect(confirm).toHaveBeenCalledWith(expect.anything(), 'off', [], found);

  whole = agreeWhole;
  await env.engine.sendBack(2, 'Use the new name.', false, 'owner');
  await phase(env, 'ready');
  expect(states(env)).toEqual(['done', 'done']);
  // The worker wrote the same file again, so nothing is new and nothing is asked.
  expect(env.wholes).toHaveLength(1);
});

it('looks at the whole again when a change made it a new result', async () => {
  let round = 0;
  const env = await boot(async request => write(request, 'new.md', request.task.title + ++round + '\n'), agree);
  whole = () => ({ text: partsClash, costMicros: 0 });
  await begin(env);
  await phase(env, 'ready');
  whole = agreeWhole;
  await env.engine.sendBack(2, 'Use the new name.', false, 'owner');
  await phase(env, 'ready');
  expect(env.wholes).toHaveLength(2);
  expect(env.run().whole).toEqual({ state: 'passed', reason: 'The parts fit.' });
});

it.each<[string, Ask, RegExp]>([
  ['no usable answer', () => ({ text: 'Looks fine to me.', costMicros: 0 }), /no usable answer/],
  ['a failed request', () => { throw new Error('The provider is busy.'); }, /provider is busy/],
])('finishes without a review of the whole after %s, and says so', async (_what, answer, reason) => {
  const env = await boot(twoFiles, agree);
  whole = answer;
  await begin(env);
  await phase(env, 'ready');
  expect(env.run().whole).toEqual({ state: 'none', reason: expect.stringMatching(reason) });
  expect(kinds(env)).toContain('whole-unreviewed');
  expect(git('rev-parse', env.run().branch!)).toBe(env.run().candidate);
});

it('never passes the cap for the review of the whole', async () => {
  const env = await boot(async request => { await write(request, 'new.md', request.task.title + '\n'); return { costMicros: request.task.title.startsWith('Cover') ? 60_000 : 5_000 }; },
    messages => ({ text: isPlan(messages) ? plan({ name: 'Add', folder: 'src' }, { name: 'Cover', folder: 'test', after: [1] }) : accept, costMicros: 10 }), 'openai');
  await begin(env, { provider: 'openai', model: 'gpt-5-mini', capUsd: 0.05 });
  await phase(env, 'ready');
  expect(states(env)).toEqual(['done', 'done']);
  expect(env.wholes).toHaveLength(0);
  expect(env.run().whole).toEqual({ state: 'none', reason: expect.stringContaining('spending cap') });
});

it('never sends the review of the whole twice when Pagoda closes during it, and counts what it held', async () => {
  const paid: Ask = messages => ({ text: isPlan(messages) ? apart : accept, costMicros: 10 });
  const env = await boot(twoFiles, paid, 'openai');
  whole = () => new Promise(() => {});
  await begin(env, { provider: 'openai', model: 'gpt-5-mini' });
  await until(() => env.run().whole?.state === 'asked' && env.wholes.length);
  const text = await readFile(saveFile(), 'utf8');
  open.splice(open.indexOf(env), 1);
  env.fleet.dispose();
  await writeFile(saveFile(), text);
  whole = agreeWhole;
  const next = await boot(twoFiles, paid, 'openai');
  await phase(next, 'interrupted');
  expect(next.run()).not.toHaveProperty('unfinished');
  expect(cost(next, 'review')).toMatchObject({ unknown: 1 });
  await next.engine.resume('owner');
  await phase(next, 'ready');
  expect(next.wholes).toHaveLength(0);
  expect(next.run().whole).toEqual({ state: 'none', reason: expect.stringMatching(/not sent again/) });
});

it.each(['stopped by the owner', 'answered without a price'])('keeps the finished result when the review of the whole is %s', async how => {
  const env = await boot(twoFiles, messages => ({ text: isPlan(messages) ? apart : accept, costMicros: 10 }), 'openai');
  let answer!: (reply: LeadReply) => void;
  whole = () => new Promise(done => { answer = done; });
  await begin(env, { provider: 'openai', model: 'gpt-5-mini' });
  await until(() => env.wholes.length);
  if (how.startsWith('stopped')) { const stopping = env.engine.stop('owner'); answer({ text: accept, costMicros: 0 }); await stopping; } else answer({ text: accept });
  await phase(env, 'ready');
  expect(env.run().whole).toMatchObject({ state: 'none' });
  await until(() => env.run().branch && git('rev-parse', env.run().branch!) === env.run().candidate);
  expect(await env.engine.review()).toMatchObject({ files: [{ path: 'src/new.md' }, { path: 'test/new.md' }] });
});

it('says when only the first part of a long change was read', async () => {
  const env = await boot(async request => write(request, 'new.md', 'a long line of text\n'.repeat(2000)), agree);
  await begin(env);
  await phase(env, 'ready');
  expect(env.wholes[0][0].content).toContain('The diff is shortened');
  expect(env.run().whole).toMatchObject({ state: 'passed', cut: true });
});

it('starts a goal from a paired phone without Full autonomy, in the shared folder only', async () => {
  const env = await boot(async () => undefined, () => ({ text: apart, costMicros: 0 }));
  await env.engine.setFull(true, true);
  env.engine.picked(undefined);
  const { id: workspaceId, directory: path } = await Workspace.open(root);
  let shared = false;
  const grant = { path, workspaceId, current: () => shared };
  await expect(env.engine.startShared(input(), grant)).rejects.toThrow('no longer shared');
  await expect(env.engine.startShared(input(), { ...grant, workspaceId: '1:1', current: () => true })).rejects.toThrow('no longer shared');
  expect(env.asked).toHaveLength(0);
  shared = true;
  await expect(env.engine.startShared(input(), grant, 'older')).rejects.toThrow('The last run changed');
  await env.engine.startShared(input(), grant);
  await phase(env, 'plan-review');
  expect(env.run()).toMatchObject({ full: false, log: [{ by: 'phone', kind: 'goal-set' }, { by: 'lead', kind: 'plan-drafted' }] });
  expect(env.fleet.snapshot().tasks).toHaveLength(0);
  await expect(env.engine.startShared(input(), grant, env.run().id)).rejects.toThrow('Finish or stop');
  await env.engine.stop('phone');
  const old = env.run().id;
  await expect(env.engine.startShared(input(), grant)).rejects.toThrow('The last run changed');
  await env.engine.startShared(input(), grant, old);
  expect(env.run().id).not.toBe(old);
  await phase(env, 'plan-review');
});

/** What a worker was told to do and what the owner added since, as its model reads it. */
const told = (request: TurnRequest) => request.system + '\n' + request.history.map(item => item.text).join('\n');

it('passes the owner’s guidance to a busy worker, to later workers and to the reviewer, and one task’s note only to that task', async () => {
  let release!: () => void;
  const held = new Promise<void>(done => { release = done; });
  const turns: { title: string; text: string }[] = [];
  const env = await boot(async request => {
    turns.push({ title: request.task.title, text: told(request) });
    if (request.task.workspace && turns.length === 1) await held;
    await write(request, 'new.md', request.task.title + '\n');
  }, messages => ({ text: isPlan(messages) ? plan({ name: 'Add the column', folder: 'src' }, { name: 'Cover the column', folder: 'test', after: [1] }) : accept }));
  await env.engine.start(input());
  await phase(env, 'plan-review');
  await expect(env.engine.steer('Use cents', undefined, 'owner')).rejects.toThrow(/different plan/);
  await env.engine.approve(env.run().revision, 'owner');
  await until(() => turns.length === 1);
  for (const bad of ['', '  ', 'x'.repeat(leadLimits.steer + 1), 7]) await expect(env.engine.steer(bad, undefined, 'owner')).rejects.toThrow(/Write what/);
  await expect(env.engine.steer('Use cents', 3, 'owner')).rejects.toThrow(/Choose a task/);
  await env.engine.steer('Store amounts in cents', undefined, 'phone');
  await env.engine.steer('Keep the old header', 1, 'owner');
  release();
  await phase(env, 'ready');
  // The first worker said it was done before it had read either note, so it gets one more turn.
  const first = turns.filter(turn => turn.title === turns[0].title), second = turns.filter(turn => turn.title !== turns[0].title);
  expect(first).toHaveLength(2);
  expect(first[1].text).toContain('Store amounts in cents');
  expect(first[1].text).toContain('Keep the old header');
  expect(second[0].text).toContain('Store amounts in cents');
  expect(second[0].text).not.toContain('Keep the old header');
  const reviews = env.asked.filter(isReview).map(messages => messages[1].content);
  expect(reviews[0]).toContain('Keep the old header');
  expect(reviews[1]).toContain('Store amounts in cents');
  expect(reviews[1]).not.toContain('Keep the old header');
  expect(env.run().notes).toEqual([{ text: 'Store amounts in cents' }, { text: 'Keep the old header', task: 1 }]);
  expect(env.run().log.filter(entry => entry.kind === 'steered').map(({ by, task }) => [by, task])).toEqual([['phone', undefined], ['owner', 1]]);
  await expect(env.engine.steer('Too late', undefined, 'owner')).rejects.toThrow(/No work is under way/);
}, 60_000);

it('keeps guidance over a restart and gives it to the worker that starts again', async () => {
  let env = await boot(() => new Promise(() => {}), messages => ({ text: isPlan(messages) ? plan({ name: 'Add the column', folder: 'src' }) : accept }));
  await begin(env);
  await until(() => states(env)[0] === 'running');
  await env.engine.steer('Store amounts in cents', undefined, 'owner');
  open.splice(open.indexOf(env), 1);
  await quit(env);
  const seen: string[] = [];
  env = await boot(async request => { seen.push(told(request)); await write(request, 'new.md', 'x\n'); }, () => ({ text: accept }));
  await phase(env, 'interrupted');
  expect(env.run().notes).toEqual([{ text: 'Store amounts in cents' }]);
  await env.engine.resume('owner');
  await phase(env, 'ready');
  expect(seen[0]).toContain('Store amounts in cents');
}, 60_000);

it('tries failed and skipped tasks again on top of the accepted work, which is not paid for twice', async () => {
  let broken = true;
  const turns: string[] = [];
  const env = await boot(async request => {
    turns.push(request.task.goal);
    if (broken && request.task.goal.includes('Work only inside test')) return { text: '', tokens: 0 };
    await write(request, 'new.md', 'x\n');
  }, messages => ({ text: isPlan(messages) ? plan({ name: 'Add the column', folder: 'src' }, { name: 'Cover the column', folder: 'test' }, { name: 'Describe it', folder: 'docs', after: [2] }) : accept }));
  await begin(env);
  await until(() => ['ready', 'failed'].includes(env.run().phase));
  expect(states(env)).toEqual(['done', 'failed', 'skipped']);
  expect(env.run().canRetry).toBe(true);
  const { candidate, branch } = env.run(), count = (scope: string) => turns.filter(goal => goal.includes('Work only inside ' + scope)).length;
  const source = count('src');
  broken = false;
  await env.engine.retry('Use the new test runner', 'phone');
  await phase(env, 'ready');
  expect(states(env)).toEqual(['done', 'done', 'done']);
  expect(count('src')).toBe(source);
  expect(turns.at(-1)).toContain('Use the new test runner');
  expect(env.run()).not.toHaveProperty('canRetry');
  expect(env.run().branch).toBe(branch);
  await until(() => git('rev-parse', branch!) === env.run().candidate);
  expect(() => git('merge-base', '--is-ancestor', candidate!, env.run().candidate!)).not.toThrow();
  expect(env.run().log.find(entry => entry.kind === 'tried-again')).toMatchObject({ by: 'phone', detail: 'Use the new test runner' });
  await expect(env.engine.retry(undefined, 'owner')).rejects.toThrow(/no unfinished work/);
}, 120_000);

it('goes back to the finished result when trying again is stopped, and can try once more', async () => {
  let mode: 'fail' | 'hang' | 'work' = 'fail';
  const env = await boot(async request => {
    if (request.task.goal.includes('Work only inside test')) {
      if (mode === 'fail') return { text: '', tokens: 0 };
      if (mode === 'hang') await new Promise(done => request.signal?.addEventListener('abort', done, { once: true }));
    }
    await write(request, 'new.md', 'x\n');
  }, messages => ({ text: isPlan(messages) ? apart : accept }));
  await begin(env);
  await phase(env, 'ready');
  const { candidate } = env.run();
  mode = 'hang';
  await env.engine.retry(undefined, 'owner');
  await until(() => states(env)[1] === 'running');
  await env.engine.stop('owner');
  expect(env.run()).toMatchObject({ phase: 'ready', candidate, canRetry: true });
  expect(await env.engine.review()).toMatchObject({ files: [{ path: 'src/new.md' }] });
  mode = 'work';
  await env.engine.retry(undefined, 'owner');
  await phase(env, 'ready');
  expect(states(env)).toEqual(['done', 'done']);
}, 120_000);

it('goes on after Stop, and plans again when no plan was approved yet', async () => {
  let hang = true;
  const env = await boot(async request => {
    if (hang) await new Promise(done => request.signal?.addEventListener('abort', done, { once: true }));
    await write(request, 'new.md', 'x\n');
  }, messages => ({ text: isPlan(messages) ? apart : accept }));
  await env.engine.start(input());
  await phase(env, 'plan-review');
  await env.engine.decline(env.run().revision, 'owner');
  expect(env.run()).toMatchObject({ phase: 'stopped', canRetry: true });
  await env.engine.retry('Keep it small', 'phone');
  await phase(env, 'plan-review');
  expect(env.asked.at(-1)!.map(item => item.content).join('\n')).toContain('Keep it small');
  await env.engine.approve(env.run().revision, 'owner');
  await until(() => states(env).includes('running'));
  await env.engine.stop('owner');
  expect(env.run()).toMatchObject({ phase: 'stopped', canRetry: true });
  hang = false;
  await env.engine.retry(undefined, 'owner');
  await phase(env, 'ready');
  expect(states(env)).toEqual(['done', 'done']);
}, 120_000);

it('keeps asking about a cut-off paid request after Stop, so a phone can’t send it again that way', async () => {
  let calls = 0;
  const env = await boot(async request => { await new Promise((_, reject) => request.signal.addEventListener('abort', () => reject(request.signal.reason))); }, messages => ({ text: isPlan(messages) ? apart : accept, costMicros: 1_000 }), 'openai');
  await env.engine.start(input({ provider: 'openai', model: 'gpt-5-mini', capUsd: 1 }));
  await phase(env, 'plan-review');
  await env.engine.approve(env.run().revision, 'owner');
  await until(() => states(env).every(state => state === 'running'));
  let cut = '';
  await until(async () => { cut = await readFile(saveFile(), 'utf8'); return JSON.parse(cut).run.sent?.length === 2; });
  await quit(env);
  await writeFile(saveFile(), cut);

  const work: Work = async request => { calls++; await write(request, 'new.md', 'x\n'); };
  const reply: Ask = () => ({ text: accept, costMicros: 1_000 });
  let next = await boot(work, reply, 'openai');
  await expect(next.engine.resume('phone')).rejects.toThrow(/billed a second time/);
  await next.engine.stop('phone');
  for (let restart = 0; restart < 2; restart++) {
    if (restart) { await quit(next); next = await boot(work, reply, 'openai'); }
    expect(next.run()).toMatchObject({ phase: 'stopped', canRetry: true });
    expect(next.run().unfinished!.map(item => [item.kind, item.task]).sort()).toEqual([['work', 1], ['work', 2]]);
    await expect(next.engine.retry(undefined, 'phone')).rejects.toThrow(/billed a second time.*on the PC/);
    await expect(next.engine.retry(undefined, 'phone', true)).rejects.toThrow(/billed a second time/);
    await expect(next.engine.retry(undefined, 'owner')).rejects.toThrow(/billed a second time/);
  }
  expect(calls).toBe(0);
  await next.engine.retry(undefined, 'owner', true);
  await phase(next, 'ready');
  expect(calls).toBe(2);
  expect(next.run()).not.toHaveProperty('unfinished');
  expect(next.run().spentMicros).toBe(counted(next));
}, 120_000);

it.each([['phone', false], ['owner', true]] as const)('tries a stopped run again for the %s with Full autonomy %s', async (by, full) => {
  let hang = true;
  const env = await boot(async request => {
    if (hang) await new Promise(done => request.signal?.addEventListener('abort', done, { once: true }));
    await write(request, 'new.md', 'x\n');
  }, messages => ({ text: isPlan(messages) ? apart : accept }));
  await env.engine.setFull(true, true);
  await env.engine.start(input());
  await until(() => states(env).includes('running'));
  await env.engine.stop('owner');
  hang = false;
  await env.engine.retry(undefined, by);
  expect(Boolean(env.run().full)).toBe(full);
  await until(() => ['ready', 'applied'].includes(env.run().phase));
}, 120_000);

it('leaves trying again to the PC when Pagoda closed during a paid plan', async () => {
  const env = await boot(async () => undefined, () => new Promise(() => {}), 'openai');
  await env.engine.start(input({ provider: 'openai', model: 'gpt-5-mini' }));
  await until(() => env.asked.length);
  const text = await readFile(join(data, 'fleet-lead.json'), 'utf8');
  open.splice(open.indexOf(env), 1);
  env.fleet.dispose();
  await writeFile(join(data, 'fleet-lead.json'), text);
  const next = await boot(async () => undefined, () => ({ text: apart, costMicros: 10 }), 'openai');
  expect(next.run()).toMatchObject({ phase: 'stopped', canRetry: true, unfinished: [{ kind: 'plan' }] });
  await expect(next.engine.retry(undefined, 'phone')).rejects.toThrow(/billed a second time/);
  await expect(next.engine.retry(undefined, 'owner')).rejects.toThrow(/billed a second time/);
  await next.engine.retry(undefined, 'owner', true);
  await phase(next, 'plan-review');
  expect(next.asked).toHaveLength(1);
});

/** A finished run whose first file the owner changed and committed meanwhile. */
async function clashing(work: Work = async request => write(request, 'notes.md', request.task.title + '\n')) {
  const env = await boot(work, messages => ({ text: isPlan(messages) ? apart : accept }));
  await begin(env);
  await phase(env, 'ready');
  await writeFile(join(root, 'src', 'notes.md'), 'owner line\n');
  git('commit', '--quiet', '-am', 'Owner work');
  await expect(env.engine.review()).rejects.toThrow(/changed the same files.*src\/notes\.md/);
  expect(env.run().clash).toEqual(['src/notes.md']);
  return env;
}

it('has a worker redo only the files the owner changed too, on top of the owner’s version', async () => {
  const goals: string[] = [], given: (string | undefined)[] = [];
  let seen = '';
  const env = await clashing(async request => {
    goals.push(request.task.goal);
    given.push(request.task.reference);
    const file = join(request.task.workspace!, 'notes.md'), before = await readFile(file, 'utf8');
    if (goals.length > 2) seen = before;
    await writeFile(file, before + request.task.title + '\n');
  });
  const owner = git('rev-parse', 'HEAD'), { branch, candidate } = env.run();
  await env.engine.update('phone');
  expect(env.run().phase).toBe('running');
  await phase(env, 'ready');
  expect(goals).toHaveLength(3);
  expect(seen).toBe('owner line\n');
  expect(goals[2]).toContain('The earlier change comes with this task');
  expect(goals[2]).not.toContain('too long');
  expect([given[0], given[1]]).toEqual([undefined, undefined]);
  expect(given[2]).toContain('+Add the receipt column');
  // The reviewer compares the new work with it.
  expect(env.asked.some(messages => messages[1].content.includes('comes with this task') && messages[1].content.includes('+Add the receipt column'))).toBe(true);
  expect(goals[2]).not.toContain('The owner checked it and wants a change');
  expect(env.run()).not.toHaveProperty('clash');
  expect(env.run()).toMatchObject({ commit: owner, branch, tasks: [{ state: 'done', paths: ['src/notes.md'] }, { state: 'done' }] });
  expect(env.run().log.find(entry => entry.kind === 'updated')).toMatchObject({ by: 'phone', detail: expect.stringContaining('src/notes.md') });
  // The published branch only moves forward.
  expect(() => git('merge-base', '--is-ancestor', candidate!, branch!)).not.toThrow();
  expect(git('rev-parse', 'HEAD')).toBe(owner);
  const review = await env.engine.review() as { id: string };
  expect(await env.engine.apply(review.id, async () => true)).toBe(true);
  expect(await readFile(join(root, 'src', 'notes.md'), 'utf8')).toBe('owner line\nAdd the receipt column\n');
  expect(await readFile(join(root, 'test', 'notes.md'), 'utf8')).toContain('Cover the receipt column');
  expect(git('status', '--porcelain')).toBe('');
}, 120_000);

it('gives a worker much of a long earlier change, and names what was cut', async () => {
  const requests: { goal: string; reference?: string }[] = [];
  const long = Array.from({ length: 400 }, (_, line) => 'Receipt line ' + line).join('\n') + '\n';
  const env = await clashing(async request => {
    requests.push(request.task);
    await write(request, 'notes.md', request.task.title + '\n' + (requests.length > 2 ? '' : long));
  });
  await env.engine.update('owner');
  await phase(env, 'ready');
  expect(requests[2].reference).toContain('+Receipt line 399');
  expect(requests[2].goal).not.toContain('too long');

  const from = env.run().commit, to = env.run().candidate!;
  const whole = await earlierChange(root, from, to, ['src/notes.md', 'test/notes.md'], 100_000);
  expect(whole.cut).toEqual([]);
  expect(whole.text).toMatch(/src\/notes\.md[^]*test\/notes\.md/);
  const some = await earlierChange(root, from, to, ['src/notes.md', 'test/notes.md'], 60);
  expect(some.cut).toEqual(['src/notes.md', 'test/notes.md']);
  expect(some.text).toContain('[Diff shortened]');
}, 120_000);

it('says what is missing when redoing a part is stopped, and redoes it on another try', async () => {
  let hang = false;
  const env = await clashing(async request => {
    if (hang) await new Promise(done => request.signal?.addEventListener('abort', done, { once: true }));
    await write(request, 'notes.md', request.task.title + '\n');
  });
  hang = true;
  await env.engine.update('owner');
  await until(() => states(env)[0] === 'running');
  await env.engine.stop('owner');
  expect(env.run()).toMatchObject({ phase: 'ready', canRetry: true, problem: expect.stringContaining('before task 1 was redone on your version') });
  hang = false;
  await env.engine.retry(undefined, 'owner');
  await phase(env, 'ready');
  expect(states(env)).toEqual(['done', 'done']);
  expect(env.run().problem).toBeUndefined();
}, 120_000);

it('says which part is missing when redoing it fails, and redoes it on another try', async () => {
  let broken = false;
  const goals: string[] = [];
  const env = await clashing(async request => {
    goals.push(request.task.goal);
    if (broken) return { text: '', tokens: 0 };
    await write(request, 'notes.md', request.task.title + '\n');
  });
  broken = true;
  await env.engine.update('owner');
  await phase(env, 'ready');
  expect(states(env)).toEqual(['failed', 'done']);
  expect(await env.engine.review()).toMatchObject({ files: [{ path: 'test/notes.md' }], open: [{ task: 1 }] });
  broken = false;
  await env.engine.retry(undefined, 'owner');
  await phase(env, 'ready');
  expect(states(env)).toEqual(['done', 'done']);
  expect(goals.at(-1)).toContain('the owner has since changed the same files');
  expect(await env.engine.review()).toMatchObject({ files: [{ path: 'src/notes.md' }, { path: 'test/notes.md' }], open: [] });
}, 120_000);

it('goes back to the finished run when Pagoda closed while it took in the newer branch', async () => {
  const env = await clashing();
  const { candidate, id } = env.run();
  let text = '';
  disk.before = saved => { if (!text && saved.includes('"update"')) text = saved; };
  await env.engine.update('owner');
  expect(text).not.toBe('');
  open.splice(open.indexOf(env), 1);
  await quit(env);
  disk.before = undefined;
  // The ref had moved and the run was not saved after it.
  const moved = (JSON.parse(text) as { run: { update: string } }).run.update;
  git('update-ref', '--no-deref', leadRef(id), moved);
  await writeFile(join(data, 'fleet-lead.json'), text);
  const next = await boot(async request => write(request, 'notes.md', 'again\n'), () => ({ text: accept }));
  expect(next.run()).toMatchObject({ phase: 'ready', candidate, clash: ['src/notes.md'] });
  expect(git('rev-parse', leadRef(id))).toBe(candidate);
  await next.engine.update('owner');
  await phase(next, 'ready');
  expect(states(next)).toEqual(['done', 'done']);
}, 120_000);

it('has nothing to redo once the owner’s branch no longer changes the same files', async () => {
  const env = await clashing();
  git('reset', '--quiet', '--hard', 'HEAD~1');
  await expect(env.engine.update('owner')).rejects.toThrow(/no longer changes the same files/);
  expect(await env.engine.review()).toMatchObject({ files: [{ path: 'src/notes.md' }, { path: 'test/notes.md' }] });
  expect(env.run()).not.toHaveProperty('clash');
}, 60_000);

const isLook = (messages: LeadMessage[]) => messages[0].content.startsWith('You look at one screenshot');
const shots = async () => (await readdir(data)).filter(name => name.startsWith('fleet-lead-shot-'));
async function sendShot(env: Env, patch: Partial<LeadStartInput> = {}, cleared?: string, picture = 'shot') {
  const { id: workspaceId, directory: path } = await Workspace.open(root);
  return env.engine.startShared(input(patch), { path, workspaceId, current: () => true }, cleared, Buffer.from(picture));
}
const seeing = { provider: 'openai', model: 'gpt-5-mini' } as const, blind = { provider: 'openai', model: 'o3-mini', rate: { input: 1, output: 4 } } as const;
const shotPlan = plan({ name: 'Show the right total', folder: 'src', model: 1 });

it('has one model describe a screenshot, and gives every other request only the words', async () => {
  const goals: string[] = [], readers: string[] = [];
  const env = await boot(async request => { goals.push(request.task.goal); await write(request, 'new.md', 'fixed\n'); }, (messages, use) => {
    if (isLook(messages)) { readers.push(use.model); return { text: 'The total shows\n“NaN” under the receipt. Key: sk-abcdefghijklmnop1234', costMicros: 700 }; }
    return { text: isPlan(messages) ? shotPlan : accept, costMicros: 0 };
  }, 'openai');
  await sendShot(env, { ...blind, models: [blind, seeing] });
  await phase(env, 'plan-review');
  // The lead's own model can't read pictures, so the first one on the list that can gets it.
  expect(readers).toEqual(['gpt-5-mini']);
  expect(env.run()).toMatchObject({ shot: 'The total shows “NaN” under the receipt. Key: [hidden]', spentMicros: 700, full: false });
  expect(env.run().log[0].detail).toContain('gpt-5-mini');
  expect(await shots()).toEqual([]);
  await env.engine.decline(env.run().revision, 'phone', 'Smaller');
  await phase(env, 'plan-review');
  await env.engine.approve(env.run().revision, 'phone');
  await phase(env, 'ready');
  expect(env.asked.filter(isLook)).toHaveLength(1);
  expect(env.asked.filter(messages => messages.some(item => item.picture)).map(messages => String(messages[1].picture))).toEqual(['small shot']);
  for (const text of [...goals, ...env.asked.filter(messages => isPlan(messages) || isReview(messages)).map(messages => messages[1].content)]) {
    expect(text).toContain('“NaN”');
    expect(text).not.toContain('sk-abc');
  }
}, 60_000);

it('never sends a screenshot to another model after a failure, and looks again on another try', async () => {
  let down = true;
  const readers: string[] = [], other = { provider: 'openai', model: 'gpt-5' } as const;
  const env = await boot(async () => undefined, (messages, use) => {
    if (!isLook(messages)) return { text: shotPlan, costMicros: 0 };
    readers.push(use.model);
    if (down) throw Object.assign(new Error('Too busy.', { cause: new HttpStatusError('Too busy.', 503) }), { costMicros: 0 });
    return { text: 'A wrong total.', costMicros: 0 };
  }, 'openai');
  await sendShot(env, { ...seeing, models: [seeing, other] });
  await phase(env, 'failed');
  expect(readers).toEqual(['gpt-5-mini']);
  expect(await shots()).toHaveLength(1);
  down = false;
  await env.engine.retry(undefined, 'phone');
  await phase(env, 'plan-review');
  expect(readers).toEqual(['gpt-5-mini', 'gpt-5-mini']);
  expect(env.run().shot).toBe('A wrong total.');
  expect(await shots()).toEqual([]);
}, 60_000);

it('refuses a screenshot no model can read before anything is replaced', async () => {
  const env = await boot(async () => undefined, () => ({ text: apart, costMicros: 0 }), 'openai');
  await expect(sendShot(env, blind)).rejects.toThrow(/can read a screenshot/);
  await expect(sendShot(env, seeing, undefined, 'broken')).rejects.toThrow(/can’t read this screenshot/);
  expect(env.asked).toHaveLength(0);
  expect(env.engine.status().run).toBeUndefined();
  expect(await shots()).toEqual([]);
});

it('keeps a screenshot over a restart only while a run still has to look at it', async () => {
  const env = await boot(async () => undefined, () => new Promise<LeadReply>(() => undefined));
  await sendShot(env, { model: 'qwen3-vl-8b' });
  await until(() => env.asked.length);
  const saved = await readFile(join(data, 'fleet-lead.json'), 'utf8'), [name] = await shots();
  expect(saved).not.toContain('small shot');
  await writeFile(join(data, 'fleet-lead-shot-00000000-0000-4000-8000-000000000000.jpg'), 'left over');
  open.splice(open.indexOf(env), 1);
  void env.engine.stop('owner');
  env.fleet.dispose();
  await writeFile(join(data, 'fleet-lead.json'), saved);
  const next = await boot(async () => undefined, messages => ({ text: isLook(messages) ? 'A wrong total.' : apart }));
  expect(await shots()).toEqual([name]);
  expect(next.run()).toMatchObject({ phase: 'stopped', canRetry: true });
  await next.engine.retry(undefined, 'owner');
  await phase(next, 'plan-review');
  expect(next.run().shot).toBe('A wrong total.');
  expect(await shots()).toEqual([]);
}, 60_000);
