import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { leadLimits } from '../src/fleet-lead';
import { planLimits } from '../src/fleet-plan';
import { fleetLimits, spendCapNote, type FleetTask } from '../src/fleet-types';
import { FleetService } from '../src/main/fleet/service';
import { cliTestHooks } from '../src/main/installed-cli';
import { relayTarget } from '../src/relay';
import { presets } from '../src/shared';
import { billingProvider } from './fixtures/billing-provider';

vi.mock('electron', () => ({ safeStorage: {} }));

const cent = 10_000;
const services: FleetService[] = [];
let directory: string;

/** Waits between retries and checks pass fifty times as fast. */
function hurry() {
  const real = Date.now.bind(Date), from = real(), every = setInterval;
  vi.spyOn(Date, 'now').mockImplementation(() => from + (real() - from) * 50);
  vi.stubGlobal('setInterval', (work: () => void, ms: number) => every(work, ms / 50));
}

/** One Pagoda process. The next one can open the same folder. */
async function boot(name = 'data', now = Date.now) {
  const data = join(directory, name), saved = new Map<string, string>();
  await mkdir(data, { recursive: true });
  const service = new FleetService({ directory: data, userData: data, now, secrets: { store: async (id, secret) => { saved.set(id, secret); }, read: async id => saved.get(id) ?? 'sk-test-again', forget: async () => {} } });
  await service.start();
  services.push(service);
  return service;
}
const keys = (provider: string, count: number) => ({ provider, text: Array.from({ length: count }, (_, index) => 'sk-test-' + provider + '-' + String(index).padStart(20, '0')).join('\n') });
const taskOf = (service: FleetService, id: string) => service.snapshot().tasks.find(task => task.id === id)!;
const settled = (task: FleetTask) => !['queued', 'running', 'waiting-key'].includes(task.status);
const counted = (task: FleetTask) => (task.spentMicros ?? 0) + (task.lostMicros ?? 0) + (task.heldMicros ?? 0);
/** Waits for the end, and stops at once when something is wrong on the way. */
async function until(done: () => unknown, always: () => void = () => {}) {
  for (const from = performance.now(); ;) {
    always();
    if (done()) return;
    if (performance.now() - from > 30_000) throw new Error('Still waiting.');
    await new Promise(next => setTimeout(next, 5));
  }
}
const goal = 'Audit the billing service for retry bugs and write the findings to a report';

beforeEach(async () => { directory = await realpath(await mkdtemp(join(tmpdir(), 'orbit-spend-guard-'))); });
afterEach(async () => {
  for (const service of services.splice(0)) await service.dispose().catch(() => undefined);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  delete cliTestHooks.codexAppLocation;
  await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('ten workers under one lead run with a cap of one cent', () => {
  const limits = { lead: { ...leadLimits }, fleet: { ...fleetLimits }, plan: { ...planLimits } };
  afterEach(() => { Object.assign(leadLimits, limits.lead); Object.assign(fleetLimits, limits.fleet); Object.assign(planLimits, limits.plan); });
  // The model is cheap enough for several replies from a tenth of a cent.
  const rate = { input: 0.01, output: 0.05 };

  it.each([1, 2, 3, 4, 5])('never lets the provider bill more than the cap (order %i)', async seed => {
    // Pagoda runs three lead workers at a time and gives each at least a cent. Here ten real ones race for the same cent.
    Object.assign(leadLimits, { parallel: 10 });
    Object.assign(planLimits, { parallel: 10 });
    Object.assign(fleetLimits, { minSpendCapUsd: 0.0001 });
    hurry();
    const root = join(directory, 'Receipts');
    const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
    const folders = ['a', 'b', 'c', 'd', 'e'];
    for (const folder of folders) { await mkdir(join(root, folder), { recursive: true }); await writeFile(join(root, folder, 'notes.md'), 'first line\n'); }
    git('init', '--quiet', '--initial-branch=main');
    git('config', 'user.name', 'Orcaonmars');
    git('config', 'user.email', '338427511+orcaonmars@users.noreply.github.com');
    git('add', '-A');
    git('commit', '--quiet', '-m', 'Start');
    const service = await boot();
    await service.addKeys(keys('mistral', 12));
    service.setConcurrency(12);
    const names = ['Add the column', 'Cover the column', 'Explain the column', 'Export the column', 'Import the column'];
    const plan = JSON.stringify({ tasks: folders.map((folder, index) => ({ name: names[index], folder, after: [], model: 1, race: [2], done: [names[index] + ' is done'] })) });
    const provider = billingProvider(seed, { rate, together: 10, text: body => body.includes('You lead a small team') ? plan : body.includes('You review one worker') ? '{"accept":true,"reason":"Fine."}' : 'Read the notes and planned the edit.\nSTATUS: CONTINUE' });
    // The plan itself is answered, so that every order gets as far as the workers.
    let planned = false;
    const planner = billingProvider(seed, { rate, fail: 0, text: () => plan });
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => planned ? provider.fetch(url, init) : planner.fetch(url, init));
    service.lead.picked(root);
    const models = [{ provider: 'mistral' as const, model: 'first-model', rate }, { provider: 'mistral' as const, model: 'second-model', rate }];
    await service.lead.start({ goal: 'Add a receipt column', folder: root, ...models[0], capUsd: 0.01, models });
    const run = () => service.snapshot().lead!.run!;
    const total = () => planner.total() + provider.total();
    await vi.waitFor(() => expect(run().phase, run().problem).toBe('plan-review'), { timeout: 30_000 });
    expect(run().capMicros).toBe(cent);
    expect(run().tasks).toHaveLength(10);
    planned = true;
    await service.lead.approve(run().revision, 'owner');
    // Every worker is started, and then nothing more is sent: each one reached its share, failed or waits for the owner.
    await until(() => run().tasks.every(task => !['waiting', 'reviewing'].includes(task.state)) && service.snapshot().tasks.every(settled), () => expect(total()).toBeLessThanOrEqual(cent));
    // It was a race: many replies were under way at once, and they were real money.
    expect(provider.most).toBe(10);
    expect(total()).toBeGreaterThan(cent / 5);
    // Pagoda never shows less than what the provider bills.
    const { spentMicros, heldMicros = 0 } = run();
    expect(spentMicros + heldMicros).toBeGreaterThanOrEqual(total());
    expect(spentMicros + heldMicros).toBeLessThanOrEqual(cent);
    await service.lead.stop('owner');
    expect(run().spentMicros).toBeGreaterThanOrEqual(total());
    expect(run().spentMicros).toBeLessThanOrEqual(cent);
  }, 90_000);
});

describe('ten tasks at once, each with its own cap of one cent', () => {
  it.each(Array.from({ length: 12 }, (_, seed) => seed))('never lets the provider bill one of them more than that (order %i)', async seed => {
    hurry();
    const service = await boot();
    await service.addKeys(keys('openai', 12));
    service.setConcurrency(10);
    // Each task has its own name in its goal, so the provider can keep ten bills.
    const provider = billingProvider(seed, { together: 10, delayMs: 5 }), bills = new Map<string, () => number>();
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const name = /Report number \d+/.exec(String(init.body))![0], from = provider.bill.length;
      const reply = provider.fetch(url, init), row = provider.bill[from], before = bills.get(name) ?? (() => 0);
      bills.set(name, () => before() + row.micros);
      return reply;
    });
    const ids: string[] = [];
    for (let index = 0; index < 10; index++) ids.push((await service.createTask({ goal: `${goal}. Report number ${index}`, provider: 'openai', model: index % 2 ? 'gpt-5-nano' : 'gpt-5-mini', spendCapUsd: 0.01, maxTurns: 40 })).id);
    const all = () => ids.map(id => taskOf(service, id));
    await until(() => all().every(settled), () => { for (const bill of bills.values()) expect(bill()).toBeLessThanOrEqual(cent); });
    expect(provider.most).toBe(10);
    expect(all().some(task => task.healthNote === spendCapNote)).toBe(true);
    for (const [index, task] of all().entries()) {
      const billed = bills.get(`Report number ${index}`)!();
      expect(counted(task)).toBeGreaterThanOrEqual(billed);
      expect(counted(task)).toBeLessThanOrEqual(cent);
      expect(task.heldMicros).toBeUndefined();
    }
  }, 60_000);
});

describe('one reply', () => {
  const create = (service: FleetService, input: object = {}) => service.createTask({ goal, provider: 'openai', model: 'gpt-5-mini', spendCapUsd: 0.05, ...input });
  const on = async (name: string, id: string) => JSON.parse(await readFile(join(directory, name, 'fleet', 'tasks', id + '.json'), 'utf8').catch(() => '{}')) as Partial<FleetTask>;

  it('is on disk with the most it can cost before it is sent, and gives the rest back after', async () => {
    const provider = billingProvider(1, { fail: 0 });
    const service = await boot();
    await service.addKeys(keys('openai', 1));
    const seen: { held?: number; status?: string }[] = [];
    let id = '';
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const { heldMicros: held, status } = await on('data', id);
      seen.push({ held, status });
      return provider.fetch(url, init);
    });
    ({ id } = await create(service, { maxTurns: 1 }));
    await until(() => settled(taskOf(service, id)));
    const task = taskOf(service, id), [row] = provider.bill;
    expect(seen).toEqual([{ held: expect.any(Number), status: 'running' }]);
    expect(seen[0].held).toBeGreaterThanOrEqual(row.inputTokens * 0.25 + row.limit! * 2);
    expect(seen[0].held).toBeLessThanOrEqual(50_000);
    expect(task).toMatchObject({ spentMicros: row.micros });
    expect([task.heldMicros, task.lostMicros]).toEqual([undefined, undefined]);
  });

  it('is not sent when the hold can’t be saved', async () => {
    const provider = billingProvider(1, { fail: 0 });
    vi.stubGlobal('fetch', provider.fetch);
    const service = await boot();
    await service.addKeys(keys('openai', 1));
    // A file where the tasks folder should be.
    await rm(join(directory, 'data', 'fleet', 'tasks'), { recursive: true, force: true });
    await writeFile(join(directory, 'data', 'fleet', 'tasks'), '');
    const { id } = await create(service);
    await until(() => settled(taskOf(service, id)));
    expect(provider.bill).toHaveLength(0);
    expect(taskOf(service, id)).toMatchObject({ status: 'needs-attention', spentMicros: 0 });
    expect(taskOf(service, id).heldMicros).toBeUndefined();
  });

  it('is not sent when what is left can’t buy a useful one, and the task says so', async () => {
    const provider = billingProvider(1, { fail: 0 });
    vi.stubGlobal('fetch', provider.fetch);
    const service = await boot();
    await service.addKeys(keys('openai', 1));
    const { id } = await create(service, { model: 'gpt-5.5', spendCapUsd: 0.05 });
    await until(() => settled(taskOf(service, id)));
    expect(provider.bill).toHaveLength(0);
    expect(taskOf(service, id)).toMatchObject({ status: 'paused', healthNote: spendCapNote, spentMicros: 0, turns: [] });
    // Nothing was billed, so nothing is unknown either.
    expect(taskOf(service, id).unknownReplies).toBeUndefined();
  });

  it('stays spent when Pagoda closes in the middle of it, however often that happens', async () => {
    let service!: FleetService, id = '', billed = 0;
    for (let round = 0; ; round++) {
      let release!: () => void;
      // This Pagoda never sees the end of the reply. Its last saved files are what the next one finds.
      const provider = billingProvider(round, { fail: 0, hold: new Promise<void>(done => { release = done; }) });
      vi.stubGlobal('fetch', provider.fetch);
      const name = 'data-' + round;
      service = await boot(name);
      if (!round) { await service.addKeys(keys('openai', 1)); ({ id } = await create(service)); }
      const before = taskOf(service, id);
      if (round) expect(before).toMatchObject({ spentMicros: 0, unknownReplies: round });
      expect(counted(before)).toBeGreaterThanOrEqual(billed);
      await until(() => provider.bill.some(row => row.micros) || settled(taskOf(service, id)));
      billed += provider.total();
      expect(billed).toBeLessThanOrEqual(50_000);
      if (!provider.bill.length) break;
      const next = join(directory, 'data-' + (round + 1));
      await mkdir(join(next, 'fleet', 'tasks'), { recursive: true });
      for (const file of [join('fleet', 'pool.json'), join('fleet', 'tasks', id + '.json')]) await writeFile(join(next, file), await readFile(join(directory, name, file)));
      release();
      await service.dispose();
      expect(round).toBeLessThan(20);
    }
    expect(billed).toBeGreaterThan(0);
    expect(taskOf(service, id)).toMatchObject({ status: 'paused', healthNote: spendCapNote });
  }, 60_000);

  it('gives its hold back when the owner stops it and the cost arrives after all, and keeps it when none does', async () => {
    const service = await boot();
    await service.addKeys(keys('openai', 2));
    const provider = billingProvider(4, { fail: 0, hold: new Promise(() => {}) });
    vi.stubGlobal('fetch', provider.fetch);
    const { id } = await create(service);
    await until(() => provider.bill.some(row => row.micros));
    service.control(id, 'stop');
    await until(() => !taskOf(service, id).heldMicros);
    expect(taskOf(service, id)).toMatchObject({ spentMicros: 0, unknownReplies: 1 });
    expect(taskOf(service, id).lostMicros).toBeGreaterThanOrEqual(provider.total());
  });

  it('holds again for every retry, on every key that takes over', async () => {
    hurry();
    const service = await boot();
    await service.addKeys(keys('openai', 4));
    const provider = billingProvider(0, { fail: 0 }), used = new Set<string>();
    let sent = 0;
    // One key after another is refused, the network drops, a gateway gives up after the work, and only then is there an answer.
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      if (!init?.body || !url.includes('chat/completions')) return new Response('{}', { status: 404 });
      used.add(new URL(url).host + new Headers(init.headers).get('authorization'));
      const step = sent++;
      if (step === 0) return new Response('{}', { status: 429, headers: { 'retry-after': '1' } });
      if (step === 1) return new Response('{}', { status: 401 });
      if (step === 2) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
      const reply = await provider.fetch(url, init);
      return step % 3 ? new Response('{}', { status: 502 }) : reply;
    });
    const { id } = await create(service, { provider: 'any', model: 'gpt-5-mini', spendCapUsd: 0.1, maxTurns: 40 });
    // Nothing was billed for the first three, so nothing is counted.
    await until(() => sent >= 3 && !taskOf(service, id).heldMicros);
    await until(() => settled(taskOf(service, id)));
    const task = taskOf(service, id);
    expect(used.size).toBeGreaterThan(2);
    expect(provider.bill.length).toBeGreaterThan(1);
    expect(task.unknownReplies).toBeGreaterThan(0);
    expect(counted(task)).toBeGreaterThanOrEqual(provider.total());
    expect(provider.total()).toBeLessThanOrEqual(100_000);
  }, 60_000);

  it('goes on as before for a model without a known price, and never gets a made-up limit', async () => {
    const provider = billingProvider(1, { fail: 0 });
    vi.stubGlobal('fetch', provider.fetch);
    const service = await boot();
    await service.addKeys(keys('mistral', 1));
    const { id } = await create(service, { provider: 'mistral', model: 'unlisted' });
    await until(() => settled(taskOf(service, id)));
    expect(provider.bill).toHaveLength(1);
    expect(provider.bill[0].limit).toBeUndefined();
    expect(taskOf(service, id)).toMatchObject({ status: 'paused', spendUnpriced: true });
  });
});

describe('work on the ChatGPT plan', () => {
  /** A signed-in stand-in for the Codex CLI that answers nothing, because the plan is used up. */
  async function plan(status = 'Logged in using ChatGPT') {
    const windows = process.platform === 'win32', bin = join(directory, 'bin');
    const file = windows ? join(bin, 'node_modules', '@openai', 'codex', 'bin', 'codex.js') : join(bin, 'codex');
    await mkdir(dirname(file), { recursive: true });
    const script = `const fs = require('node:fs'); fs.appendFileSync(${JSON.stringify(join(directory, 'runs'))}, process.argv[2] + '\\n');
if (Object.keys(process.env).some(name => /API_KEY|ACCESS_TOKEN/i.test(name))) fs.writeFileSync(${JSON.stringify(join(directory, 'key-seen'))}, '');
if (process.argv[2] === 'login') { console.error(${JSON.stringify(status)}); process.exit(0); }
fs.readFileSync(0); console.log(JSON.stringify({ type: 'turn.failed', error: 'You have hit your usage limit.' }));`;
    await writeFile(file, windows ? script : '#!' + process.execPath + '\n' + script, { mode: 0o755 });
    vi.stubEnv('PATH', [bin, dirname(process.execPath)].join(delimiter));
    cliTestHooks.codexAppLocation = async () => undefined;
    return { runs: async () => (await readFile(join(directory, 'runs'), 'utf8').catch(() => '')).split('\n').filter(line => line === 'exec').length };
  }

  it.each(['Logged in using ChatGPT', 'Logged in using an API key', 'Not logged in'])('never moves to a metered key, with the CLI saying “%s”', async status => {
    hurry();
    const cli = await plan(status), service = await boot();
    vi.stubEnv('OPENAI_API_KEY', 'sk-test-environment');
    // Every way out is there: enabled keys in the pool, for the same maker too, and one in the environment.
    for (const provider of ['openai', 'openrouter', 'anthropic']) await service.addKeys(keys(provider, 2));
    const sent = vi.fn(async () => new Response('{}', { status: 404 }));
    vi.stubGlobal('fetch', sent);
    const { id } = await service.createTask({ goal, provider: 'codex', model: 'default', maxTurns: 6 });
    await until(() => settled(taskOf(service, id)));
    expect(taskOf(service, id)).toMatchObject({ provider: 'codex', status: 'needs-attention' });
    // Asking to go on is a yes to the plan, not to a key.
    service.control(id, 'resume');
    await until(() => settled(taskOf(service, id)));
    expect(sent).not.toHaveBeenCalled();
    expect(service.snapshot().keys.every(key => key.requests === 0 && !key.lastUsed)).toBe(true);
    expect(taskOf(service, id).turns.every(turn => turn.keyLabel === presets.codex.label)).toBe(true);
    // A CLI that is signed in with an API key is metered too, so it isn't started at all.
    expect(await cli.runs() > 0).toBe(status.endsWith('ChatGPT'));
    expect(existsSync(join(directory, 'key-seen'))).toBe(false);
  }, 60_000);

  it('can’t be mixed into a lead run, or be the next service of a chat', async () => {
    const service = await boot();
    service.lead.picked(directory);
    await expect(service.lead.start({ goal: 'Add a column', folder: directory, provider: 'codex', model: 'default', capUsd: 1 })).rejects.toThrow('Choose a provider');
    await expect(service.lead.start({ goal: 'Add a column', folder: directory, provider: 'lmstudio', model: 'm', capUsd: 1, models: [{ provider: 'codex', model: 'default' }] })).rejects.toThrow('Choose a provider');
    expect(relayTarget({ id: 'plan', name: 'Plan', kind: 'codex', model: 'default', url: presets.codex.url })).toBeUndefined();
  });
});
