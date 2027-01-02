import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ safeStorage: {} }));
import type { LeadStartInput } from '../src/fleet-lead';
import { Fleet, type TurnRequest } from '../src/main/fleet/fleet';
import { KeyPool, fingerprintOf } from '../src/main/fleet/keys';
import { LeadEngine, parseSaved, type LeadMessage } from '../src/main/fleet/lead-engine';
import { leadFacts } from '../src/main/fleet/lead-models';
import { aboutProject, readPart, sameProject } from '../src/main/fleet/lead-set';

let directory: string, data: string, api: string, app: string;
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const open: { engine: LeadEngine; fleet: Fleet }[] = [];
const plan = '{"tasks":[{"name":"Add the total","folder":"src","after":[],"done":["The total is added"]},{"name":"Describe the total","folder":"docs","after":[],"done":["The docs name the total"]}]}';
const accept = '{"accept":true,"reason":"Matches the task."}';

async function project(name: string) {
  const root = join(directory, name);
  for (const scope of ['src', 'docs']) {
    await mkdir(join(root, scope), { recursive: true });
    await writeFile(join(root, scope, 'notes.md'), 'first line\n');
  }
  git(root, 'init', '--quiet', '--initial-branch=main');
  git(root, 'config', 'user.name', 'Orcaonmars');
  git(root, 'config', 'user.email', '338427511+orcaonmars@users.noreply.github.com');
  git(root, 'config', 'core.autocrlf', 'false');
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'First line');
  return root;
}

/** One Pagoda process. `costMicros` is what each worker's reply and each request of the lead costs. */
async function boot({ paid = false, reply = plan, work }: { paid?: boolean; reply?: string; work?: (request: TurnRequest) => Promise<void> } = {}) {
  const pool = new KeyPool(), costMicros = paid ? 100_000 : 0;
  if (paid) pool.add({ provider: 'openai', secretFingerprint: fingerprintOf('a'), mask: '••••a', label: 'a' });
  const env = { reply };
  const fleet = new Fleet({ pool, concurrency: 2, runTurn: async request => {
    await (work ?? (async ({ task }) => writeFile(join(task.workspace!, 'total.md'), task.title + '\n')))(request);
    return { text: 'Finished this part.\nSTATUS: DONE', tokens: 10, costMicros };
  } });
  const asked: LeadMessage[][] = [], known = leadFacts(async () => { throw new Error('offline'); });
  const engine = new LeadEngine({ fleet, directory: data, approve: () => undefined, facts: known, free: async () => undefined, changed: () => undefined,
    ask: async (_use, messages) => { asked.push(messages); return { text: messages[0].content.startsWith('You lead a small team') ? env.reply : accept, costMicros }; } });
  await engine.load();
  fleet.start(5);
  engine.picked(api);
  engine.alsoPicked(app);
  const full = Object.assign(env, { engine, fleet, asked, run: () => engine.status().run!, set: () => engine.status().set! });
  open.push(full);
  return full;
}
type Env = Awaited<ReturnType<typeof boot>>;
const quit = async ({ engine, fleet }: { engine: LeadEngine; fleet: Fleet }) => { const closing = engine.dispose(); fleet.dispose(); await closing; };
const phase = (env: Env, value: string) => vi.waitFor(() => expect(env.run().phase, env.run().problem).toBe(value), { timeout: 30_000, interval: 10 });
const input = (patch: Partial<LeadStartInput> = {}): LeadStartInput => ({ goal: 'Show a receipt total', folder: api, provider: 'lmstudio', model: 'local/reader-7b', capUsd: 1,
  part: 'Return the total', others: [{ folder: app, part: 'Show the total from the API' }], ...patch });
async function finish(env: Env) {
  await phase(env, 'plan-review');
  await env.engine.approve(env.run().revision, 'owner');
  await phase(env, 'ready');
}
async function apply(env: Env) {
  const review = await env.engine.review();
  if (review === 'applied') throw new Error('Already applied.');
  expect(await env.engine.apply(review.id, async () => true, 'owner')).toBe(true);
}

beforeEach(async () => {
  directory = await realpath(await mkdtemp(join(tmpdir(), 'orbit-lead-projects-')));
  data = join(directory, 'data');
  await mkdir(data);
  [api, app] = [await project('api'), await project('app')];
});
afterEach(async () => {
  for (const env of open.splice(0)) await quit(env).catch(() => undefined);
  await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

it('takes one goal through two projects, each with its own approval, branch and apply', async () => {
  const env = await boot();
  await env.engine.start(input());
  await finish(env);
  expect(env.set().projects).toMatchObject([{ number: 1, folder: api, phase: 'ready', current: true, branch: env.run().branch }, { number: 2, folder: app, part: 'Show the total from the API' }]);
  expect(env.set().projects[1].phase).toBeUndefined();
  // Finishing one project starts nothing in the next.
  expect(git(app, 'branch', '--list', 'orbit/*')).toBe('');
  const first = env.run();

  await env.engine.next({ project: 2, part: 'Show the total field' });
  await phase(env, 'plan-review');
  expect(env.run().folder).toBe(app);
  const told = env.asked.at(-1)![1].content;
  expect(told).toContain('This run changes only project 2, app. The part for this project: Show the total field');
  expect(told).toContain('Project 1, api: finished on its own branch. Done there: Add the total (src/total.md); Describe the total (docs/total.md). Its part: Return the total');
  expect(env.run().about!.every(line => told.includes(line))).toBe(true);
  await expect(env.engine.show(1)).rejects.toThrow('Finish or stop the current run first.');
  await finish(env);
  // Every worker and reviewer knows the part too.
  expect(env.asked.at(-1)![1].content).toContain('The part for this project: Show the total field');
  const second = env.run();
  expect(git(app, 'show', second.branch + ':src/total.md')).toBe('Add the total');

  // Both are finished, and either can be applied.
  await apply(env);
  expect(existsSync(join(app, 'src', 'total.md'))).toBe(true);
  expect(existsSync(join(api, 'src', 'total.md'))).toBe(false);
  await env.engine.show(1);
  expect(env.run()).toMatchObject({ id: first.id, phase: 'ready', candidate: first.candidate });
  await apply(env);
  expect(existsSync(join(api, 'src', 'total.md'))).toBe(true);
  expect(env.set().projects.map(item => item.phase)).toEqual(['applied', 'applied']);
  await expect(env.engine.next({ project: 2 })).rejects.toThrow('already has a finished run');

  // Undo works for the one that stepped aside.
  await env.engine.show(2);
  const undo = await env.engine.undoReview();
  await env.engine.undo(undo.id, async () => true);
  expect(existsSync(join(app, 'src', 'total.md'))).toBe(false);
  expect(env.set().projects[1]).toMatchObject({ undone: true });

  const closing = await env.engine.closing();
  expect(closing).toMatchObject({ run: second.id, branch: second.branch, copies: [], others: [{ folder: api, branch: first.branch }] });
  await env.engine.dismiss(closing.run);
  expect(env.engine.status()).not.toHaveProperty('set');
  expect(git(api, 'branch', '--list', first.branch!)).toContain(first.branch);
  expect(JSON.parse(await readFile(join(data, 'fleet-lead.json'), 'utf8'))).not.toHaveProperty('parked');
});

it('keeps the projects and the finished run over a restart', async () => {
  let env = await boot();
  await env.engine.start(input());
  await finish(env);
  const first = env.run().id;
  await env.engine.next({ project: 2, part: '' });
  await phase(env, 'plan-review');
  await quit(open.pop()!);

  env = await boot();
  expect(env.run()).toMatchObject({ phase: 'plan-review', folder: app });
  expect(env.set().projects).toMatchObject([{ phase: 'ready' }, { phase: 'plan-review', current: true }]);
  expect(env.set().projects[1]).not.toHaveProperty('part');
  await env.engine.decline(env.run().revision, 'owner');
  await env.engine.show(1);
  expect(env.run().id).toBe(first);
  await apply(env);
});

it('spends one cap across the projects, also when an earlier one opens again', async () => {
  const env = await boot({ paid: true });
  // Each project costs US$0.60: a plan, two workers, two reviews and one of the whole result.
  await env.engine.start(input({ provider: 'openai', model: 'gpt-5-mini', capUsd: 2, workerCapUsd: 1 }));
  await finish(env);
  expect(env.set()).toMatchObject({ capMicros: 2_000_000, spentMicros: 600_000 });
  await expect(env.engine.next({ project: 2, capUsd: 0.6 })).rejects.toThrow('used up');
  expect(env.run().folder).toBe(api);
  await env.engine.next({ project: 2 });
  await finish(env);
  expect(env.run()).toMatchObject({ capMicros: 1_400_000, spentMicros: 600_000, workerCapMicros: 1_000_000 });
  expect(env.set()).toMatchObject({ capMicros: 2_000_000, spentMicros: 1_200_000 });
  await env.engine.show(1);
  // What the second project spent is gone for the first one too.
  expect(env.run()).toMatchObject({ capMicros: 1_400_000, spentMicros: 600_000 });
  expect(env.set()).toMatchObject({ capMicros: 2_000_000, spentMicros: 1_200_000 });
});

it('starts a failed project again, counts what it cost and asks before its files go', async () => {
  const env = await boot({ paid: true, reply: 'no plan' });
  await env.engine.start(input({ provider: 'openai', model: 'gpt-5-mini', capUsd: 2 }));
  await phase(env, 'failed');
  const failed = env.run(), used = env.set().spentMicros;
  expect(used).toBeGreaterThan(0);
  await expect(env.engine.next({ project: 1 })).rejects.toThrow('Look at the list again.');
  // The second project can go first. The failed one steps aside and can still start again.
  env.reply = plan;
  await env.engine.next({ project: 2, capUsd: 3 });
  await finish(env);
  expect(env.run().about!.at(-1)).toBe('Project 1, api: not finished. Its part: Return the total');
  const closing = await env.engine.closing(1);
  expect(closing).toMatchObject({ run: failed.id, copies: [] });
  await env.engine.next({ project: 1, clear: closing.run });
  await finish(env);
  expect(env.run().folder).toBe(api);
  expect(env.set()).toMatchObject({ capMicros: 3_000_000, spentMicros: used + 1_200_000 });
  expect(env.set().projects.map(item => item.phase)).toEqual(['ready', 'ready']);
});

it('takes only separate projects that were chosen in the picker', async () => {
  const env = await boot();
  const refused = async (others: unknown, text: string) => expect(env.engine.start(input({ others: others as LeadStartInput['others'] }))).rejects.toThrow(text);
  await refused([{ folder: join(directory, 'other') }], 'Choose the project folder again.');
  await refused([{ folder: app, part: 'two\nlines' }], 'on a single line');
  await refused(Array(4).fill({ folder: app }), 'up to 4 projects');
  await refused([{ folder: app }, { folder: app }], 'Choose each project once');
  env.engine.alsoPicked(api);
  await refused([{ folder: api }], 'Choose each project once');
  env.engine.alsoPicked(join(api, 'src'));
  await refused([{ folder: join(api, 'src') }], 'none inside another');
  env.engine.alsoPicked(data);
  await refused([{ folder: data }], 'data: This folder isn’t the root of a Git project.');
  // Nothing was sent to a model for any of these.
  expect(env.asked).toHaveLength(0);
  expect(env.engine.status()).not.toHaveProperty('run');
});

it('does not start in a folder that took the place of a chosen one', async () => {
  const env = await boot();
  await env.engine.start(input());
  await finish(env);
  await rename(app, app + '-old');
  await project('app');
  await expect(env.engine.next({ project: 2 })).rejects.toThrow('was replaced');
  expect(env.run().folder).toBe(api);
});

it('drops damaged project data and keeps the run', async () => {
  const env = await boot();
  await env.engine.start(input());
  await finish(env);
  await env.engine.next({ project: 2 });
  await finish(env);
  await quit(open.pop()!);
  const saved = () => readFile(join(data, 'fleet-lead.json'), 'utf8').then(JSON.parse);
  expect(parseSaved(await saved())).toMatchObject({ set: { projects: [{ folder: api }, { folder: app }] }, parked: [{ phase: 'ready' }] });
  for (const damage of [{ projects: [] }, { past: -1 }, { goal: 1 }, { use: undefined }]) {
    const value = await saved();
    Object.assign(value.set, damage);
    const read = parseSaved(value)!;
    expect(read.run!.phase).toBe('ready');
    expect(read.set).toBeUndefined();
    expect(read.parked).toEqual([]);
  }
  // A parked run that can't be read leaves its project free to start again.
  const value = await saved();
  value.parked[0].phase = 'unknown';
  expect(parseSaved(value)!.set!.projects[0]).not.toHaveProperty('run');
});

it('compares folders and reads parts without guessing', () => {
  expect(sameProject(join('/p', 'a'), join('/p', 'a'))).toBe(true);
  expect(sameProject(join('/p', 'a'), join('/p', 'a', 'b'))).toBe(true);
  expect(sameProject(join('/p', 'a'), join('/p', 'a-b'))).toBe(false);
  expect(sameProject(join('/p', 'a'), join('/p', '..a'))).toBe(false);
  expect(readPart('  one ')).toBe('one');
  expect(readPart(' ')).toBeUndefined();
  expect(() => readPart('x'.repeat(501))).toThrow('500 characters');
  const about = aboutProject({ projects: [{ folder: '/p/a', workspaceId: '1', run: 'r' }, { folder: '/p/b', workspaceId: '2' }] }, 1,
    [{ id: 'r', phase: 'applied', undone: 'c', tasks: [{ name: 'One', state: 'done', paths: Array.from({ length: 8 }, (_, index) => 'f' + index) }, { name: 'Two', state: 'failed' }] }]);
  expect(about.at(-1)).toBe('Project 1, a: applied and then undone. Done there: One (f0, f1, f2, f3, f4, f5, and more)');
});
