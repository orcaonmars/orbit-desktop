import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ safeStorage: {} }));
import type { FleetTask } from '../src/fleet-types';
import { Fleet, type TurnRequest, type TurnResult } from '../src/main/fleet/fleet';
import { KeyPool } from '../src/main/fleet/keys';
import { LeadEngine, type LeadMessage } from '../src/main/fleet/lead-engine';
import { leadFacts } from '../src/main/fleet/lead-models';

const program = { id: 'fixture', name: 'Fixture' }, why = 'This task needs the installed fixture.', done = 'The receipt has a total.';
const plan = JSON.stringify({ tasks: [
  { name: 'Add total', folder: 'src', role: 'build', done: [done], after: [], agent: program.id, why },
  { name: 'Cover total', folder: 'test', role: 'test', done: ['A test covers the total.'], after: [1] },
] });
let dir: string, repo: string;
const active: { engine: LeadEngine; fleet: Fleet }[] = [];
const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), 'orbit-planned-program-')));
  repo = join(dir, 'repo');
  for (const scope of ['src', 'test']) {
    await mkdir(join(repo, scope), { recursive: true });
    await writeFile(join(repo, scope, 'notes.md'), 'Original\n');
  }
  await mkdir(join(dir, 'state'));
  git('init', '--quiet', '--initial-branch=main'); git('add', '.');
  git('-c', 'user.name=Orcaonmars', '-c', 'user.email=338427511+orcaonmars@users.noreply.github.com', 'commit', '-qm', 'Initial files');
});
afterEach(async () => {
  for (const { engine, fleet } of active.splice(0)) { const closing = engine.dispose(); fleet.dispose(); await closing; }
  await rm(dir, { force: true, recursive: true, maxRetries: 10, retryDelay: 100 });
});

const wait = (check: () => void) => vi.waitFor(check, { timeout: 20000, interval: 15 });
async function boot(work: (req: TurnRequest) => Promise<Partial<TurnResult> | void>) {
  const calls: TurnRequest[] = [], prompts: LeadMessage[][] = [];
  const fleet = new Fleet({ pool: new KeyPool(), concurrency: 2, runTurn: async req => {
    calls.push(req);
    return { text: 'Finished.\nSTATUS: DONE', tokens: 0, ...await work(req) };
  } });
  const facts = leadFacts(async () => { throw Error('Offline fixture'); });
  const engine = new LeadEngine({ fleet, directory: join(dir, 'state'), changed: () => {}, approve: () => {}, facts: async m => facts(m),
    programs: async () => [{ ...program, command: 'not-run-by-this-test', found: true }],
    ask: async (_use, messages) => { prompts.push(messages); return { text: messages[0].content.startsWith('You lead a small team') ? plan : '{"accept":true,"reason":"Meets the points."}', costMicros: 0 }; } });
  active.push({ engine, fleet });
  await engine.load(); engine.picked(repo); fleet.start(5);
  return { engine, fleet, calls, prompts, run: () => engine.status().run!,
    start: () => engine.start({ goal: 'Record the total', folder: repo, provider: 'lmstudio', model: 'local/fixture', capUsd: 1 }) };
}

it('uses the same finish points, review and candidate join without substituting a model or touching main', async () => {
  const base = git('rev-parse', 'HEAD');
  const env = await boot(async ({ task }) => { await writeFile(join(task.workspace!, 'new.md'), task.title + '\n'); });
  await env.start();
  await wait(() => expect(env.run().phase).toBe('plan-review'));
  expect(env.run().tasks[0]).toMatchObject({ agent: program, done: [done], why });
  expect(env.calls).toHaveLength(0);
  await expect(env.engine.assign(env.run().revision, 1, 0, 'owner')).rejects.toThrow();
  await expect(env.engine.race(env.run().revision, 1, [0], 'phone')).rejects.toThrow();
  await env.engine.approve(env.run().revision, 'phone');
  await wait(() => expect(env.run().phase, env.run().problem).toBe('ready'));
  const { tasks, branch, candidate } = env.run();
  expect(tasks.map(t => t.state)).toEqual(['done', 'done']);
  expect(tasks[0].attempts?.at(-1)).toMatchObject({ agent: program, outcome: 'accepted' });
  expect(env.calls.map(req => req.task.provider)).toEqual(['agent', 'lmstudio']);
  const req = env.calls[0];
  expect(req.task.agent?.ownBill).toBeUndefined();
  expect(req.task.spendCapMicros).toBeUndefined();
  expect(req.task.goal).toContain('Done when:\n- ' + done);
  expect(env.prompts.some(m => m[0].content.startsWith('You review') && m[1].content.includes('Done when:\n- ' + done))).toBe(true);
  expect(git('show', candidate + ':src/new.md')).toBe('Add total');
  expect(git('show', branch + ':test/new.md')).toBe('Cover total');
  expect(git('rev-parse', 'main')).toBe(base);
  expect(env.engine.programOperation(req.task)).toBeUndefined();
}, 45000);

it('authorizes only the exact live operation; a declined program does not fall back or dispatch again in full mode', async () => {
  let release!: () => void;
  const hold = new Promise<void>(r => { release = r; });
  const env = await boot(async ({ signal }) => {
    await Promise.race([hold, new Promise<void>(r => signal.addEventListener('abort', () => r(), { once: true }))]);
    return { problem: 'Program spending was not approved.' };
  });
  await env.engine.setFull(true, true);
  await env.start();
  try {
    await wait(() => expect(env.calls).toHaveLength(1));
    const task = structuredClone(env.calls[0].task);
    expect(env.engine.programOperation(task)).toMatchObject({ base: git('rev-parse', 'HEAD'), scope: 'src', name: 'Add total', taskSpec: task.goal, task: 1, attempt: 1 });
    for (const altered of [
      { ...task, goal: task.goal + 'More' }, { ...task, id: 'different' }, { ...task, agent: { id: 'other', name: 'Other' } },
      { ...task, workspace: repo }, { ...task, group: { ...task.group!, commit: 'f'.repeat(40) } }, { ...task, group: { ...task.group!, scope: 'test' } },
    ]) expect(env.engine.programOperation(altered)).toBeUndefined();
    release();
    await wait(() => expect(env.run().tasks[0].state).toBe('failed'));
    expect(env.run().tasks[0].note).toContain('not approved');
    expect(env.run().candidate).toBeUndefined();
    expect(env.calls).toHaveLength(1);
    expect(env.engine.programOperation(task)).toBeUndefined();
  } finally { release(); }
}, 45000);

it('does not turn a saved program task or old plan approval into a dispatch receipt after restart', async () => {
  const first = await boot(async ({ signal }) => {
    await new Promise<void>(r => signal.addEventListener('abort', () => r(), { once: true }));
    return { problem: 'Interrupted' };
  });
  await first.start(); await wait(() => expect(first.run().phase).toBe('plan-review'));
  await first.engine.approve(first.run().revision, 'owner');
  await wait(() => expect(first.calls).toHaveLength(1));
  const old: FleetTask = structuredClone(first.calls[0].task);
  expect(first.engine.programOperation(old)).toBeDefined();
  const closing = first.engine.dispose(); first.fleet.dispose(); await closing;
  expect(first.engine.programOperation(old)).toBeUndefined();
  const second = await boot(async () => ({ problem: 'Program spending was not approved.' }));
  expect(second.run().phase).toBe('interrupted');
  expect(second.run().tasks[0].agent).toEqual(program);
  expect(second.engine.programOperation(old)).toBeUndefined();
  expect(second.calls).toHaveLength(0);
  await second.engine.resume('owner');
  await wait(() => expect(second.run().tasks[0].state).toBe('failed'));
  expect(second.calls).toHaveLength(1);
  expect(second.calls[0].task.id).not.toBe(old.id);
  expect(second.engine.programOperation(old)).toBeUndefined();
}, 45000);
