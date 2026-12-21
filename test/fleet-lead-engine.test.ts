import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ safeStorage: {} }));
import { leadLimits, type LeadStartInput } from '../src/fleet-lead';
import { Fleet, type TurnRequest, type TurnResult } from '../src/main/fleet/fleet';
import { KeyPool, fingerprintOf } from '../src/main/fleet/keys';
import { LeadEngine, type LeadMessage, type LeadReply } from '../src/main/fleet/lead-engine';

let directory: string, root: string, data: string;
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const open: { engine: LeadEngine; fleet: Fleet }[] = [];

type Work = (request: TurnRequest) => Promise<Partial<TurnResult> | void>;
type Ask = (messages: LeadMessage[]) => LeadReply | Promise<LeadReply>;
const plan = (...tasks: { name: string; folder: string; after?: number[] }[]) => JSON.stringify({ tasks: tasks.map(task => ({ after: [], ...task })) });
const apart = plan({ name: 'Add the receipt column', folder: 'src' }, { name: 'Cover the receipt column', folder: 'test' });
const accept = '{"accept":true,"reason":"Matches the task."}';
const isPlan = (messages: LeadMessage[]) => messages[0].content.startsWith('You lead a small team');
const isReview = (messages: LeadMessage[]) => messages[0].content.startsWith('You review');

/** One Orbit process: its own Fleet and lead, sharing only the data folder with the next one. */
async function boot(work: Work, ask: Ask, provider: 'lmstudio' | 'openai' = 'lmstudio', now = Date.now) {
  const pool = new KeyPool();
  if (provider === 'openai') for (const key of ['a', 'b', 'c']) pool.add({ provider, secretFingerprint: fingerprintOf(key), mask: '••••' + key, label: key });
  const fleet = new Fleet({ pool, concurrency: 3, runTurn: async request => ({ text: 'Finished this part.\nSTATUS: DONE', tokens: 10, costMicros: provider === 'lmstudio' ? 0 : 5_000, ...await work(request) }) });
  const asked: LeadMessage[][] = [];
  const approve = vi.fn();
  const engine = new LeadEngine({ fleet, directory: data, approve, changed: () => {}, now: () => now(),
    ask: async (_provider, _model, messages) => { asked.push(messages); return ask(messages); } });
  await engine.load();
  fleet.start(5);
  engine.picked(root);
  const env = { engine, fleet, asked, approve, run: () => engine.status().run! };
  open.push(env);
  return env;
}
type Env = Awaited<ReturnType<typeof boot>>;

const until = (check: () => unknown) => vi.waitFor(() => { if (!check()) throw new Error('Still waiting.'); }, { timeout: 30_000, interval: 10 });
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

it('recovers accepted work when Orbit closed between moving the ref and saving it, and refuses a ref it did not move', async () => {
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
  expect(third.run()).toMatchObject({ phase: 'failed', problem: expect.stringMatching(/changed outside Orbit/) });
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

it('redoes the later of two workers that edit the same file, on top of the first', async () => {
  const seen: string[] = [];
  let both = 0;
  let meet = () => {};
  const met = new Promise<void>(resolve => { meet = resolve; });
  const env = await boot(async request => {
    const path = join(request.task.workspace!, 'notes.md');
    const text = await readFile(path, 'utf8');
    seen.push(text);
    if (++both === 2) meet();
    await met;
    await writeFile(path, text + request.task.title + '\n');
  }, messages => ({ text: isPlan(messages) ? plan({ name: 'First edit', folder: 'src' }, { name: 'Second edit', folder: 'src' }) : accept }));
  await begin(env);
  await phase(env, 'ready');
  expect(kinds(env).filter(kind => kind === 'conflict')).toHaveLength(1);
  expect(states(env)).toEqual(['done', 'done']);
  expect(seen).toHaveLength(3);
  expect(seen.slice(0, 2)).toEqual(['first line\n', 'first line\n']);
  const lines = git('show', env.run().branch + ':src/notes.md').split('\n');
  expect(lines[0]).toBe('first line');
  expect(lines.slice(1).sort()).toEqual(['First edit', 'Second edit']);
}, 60_000);

it('sends a rejected result back with the reason and marks a missing review instead of calling it accepted', async () => {
  let reviews = 0;
  const goals: string[] = [];
  const env = await boot(async request => { goals.push(request.task.goal); await write(request, 'new.md', 'text ' + goals.length + '\n'); }, messages => {
    if (isPlan(messages)) return { text: plan({ name: 'Add the receipt column', folder: 'src' }, { name: 'Cover the receipt column', folder: 'test', after: [1] }) };
    return { text: ++reviews === 1 ? '{"accept":false,"reason":"The column has no title."}' : reviews === 2 ? accept : 'Looks good to me!' };
  });
  await begin(env);
  await phase(env, 'ready');
  expect(goals[1]).toContain('An earlier attempt was not accepted: The column has no title.');
  expect(kinds(env).filter(kind => kind.startsWith('result-'))).toEqual(['result-rejected', 'result-accepted', 'result-unreviewed']);
}, 60_000);

it('keeps the whole run under its cap and starts no worker without room for one', async () => {
  const caps: number[] = [];
  const env = await boot(async request => { caps.push(request.task.spendCapMicros!); await write(request, 'new.md', 'x\n'); },
    messages => ({ text: isPlan(messages) ? apart : accept, costMicros: 1_000 }), 'openai');
  await begin(env, { provider: 'openai', capUsd: 0.3 });
  await phase(env, 'ready');
  expect(caps.reduce((sum, cap) => sum + cap, 0)).toBeLessThan(300_000);
  // One plan, two workers and two reviews, at the reported cost.
  expect(env.run().spentMicros).toBe(1_000 + 2 * 5_000 + 2 * 1_000);
  await env.engine.dismiss();

  await begin(env, { provider: 'openai', capUsd: 0.02 });
  await phase(env, 'failed').catch(() => undefined);
  expect(env.run().phase).toBe('failed');
  expect(kinds(env)).toContain('budget-stop');
  expect(caps).toHaveLength(2);
}, 60_000);

it('ends a paid run whose model reports no price', async () => {
  const env = await boot(async () => {}, () => ({ text: apart }), 'openai');
  await env.engine.start(input({ provider: 'openai' }));
  await until(() => env.run().phase === 'failed');
  expect(env.run().problem).toMatch(/no usage Orbit can price/);
  expect(env.fleet.snapshot().tasks).toHaveLength(0);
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
