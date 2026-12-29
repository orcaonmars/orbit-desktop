import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FleetAccessRequest } from '../src/fleet-access';
import { spendUnpricedNote, type FleetKey, type FleetTask } from '../src/fleet-types';
import { fleetAccess, type AccessContext } from '../src/main/fleet/run-access';
import { FleetService } from '../src/main/fleet/service';
import { executeApproval, runStep, type FleetBrowser } from '../src/main/fleet/steps';
import { noteOllama } from '../src/main/ollama-cloud';

vi.mock('electron', () => ({ safeStorage: {} }));

let base: string, root: string, data: string;
const signal = () => new AbortController().signal;
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const key = (patch: Partial<FleetKey> = {}): FleetKey => ({ id: 'k', provider: 'openai', label: 'K', mask: '…', enabled: true, requests: 0, tokens: 0, rateLimits: 0, failures: 0, state: 'ready', ...patch });
const context = (patch: Partial<AccessContext> = {}): AccessContext => ({ userData: data, platform: process.platform, keys: [key()], browser: true, reader: true, full: false, ...patch });

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'orbit-access-')));
  root = join(base, 'project');
  data = join(base, 'data');
  await mkdir(join(root, 'src'), { recursive: true });
  await mkdir(join(root, 'test'));
  await mkdir(data);
  await writeFile(join(root, 'src', 'notes.md'), 'first\n');
  await writeFile(join(root, 'test', 'notes.md'), 'first\n');
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

function taskOf(request: Extract<FleetAccessRequest, { kind: 'task' }>, patch: Partial<FleetTask> = {}): FleetTask {
  return { id: randomUUID(), title: 't', goal: 'g', provider: request.provider, model: request.model, autonomy: request.autonomy ?? 'review',
    ...(request.workspace ? { workspace: request.workspace } : {}), ...(request.browse ? { browse: request.browse } : {}), maxTurns: 10, status: 'running', health: 'healthy', healthNote: '',
    checkpoint: '', turns: [], interventions: 0, stalls: 0, consecutiveErrors: 0, pendingNudge: '', createdAt: 1, updatedAt: 1, lastActivity: 1, ...patch };
}

/** What Fleet does with one tool call: it never takes it, waits for the owner, or acts at once. */
async function tried(task: FleetTask, name: string, args: object, browser?: FleetBrowser) {
  const outcome = await runStep({ task, text: '```orbit-tool\n' + JSON.stringify({ name, arguments: args }) + '\n```', userData: data, signal: signal(), browser });
  return outcome.approval ? 'waits' : outcome.toolResult === undefined || outcome.toolResult.startsWith('Your tool call could not be used') ? 'refused' : 'acts';
}
const edit = (task: FleetTask, path: string) => tried(task, 'write_file', { path, text: randomUUID() });

describe('what an ordinary task can touch is what Fleet allows', () => {
  const browser: FleetBrowser = { open: async () => ({ url: 'https://example.com/', title: '', text: '', controls: [], tabs: [] }) as never, act: async () => undefined, page: () => undefined, close: () => {} };

  it('matches the files, edits, commands and web pages of every kind of task', async () => {
    for (const workspace of [undefined, root]) for (const autonomy of ['review', 'auto'] as const) for (const browse of [undefined, 'ask', 'allow'] as const) for (const on of [true, false]) {
      const request = { kind: 'task' as const, provider: 'openai' as const, model: 'gpt-5-mini', workspace, autonomy, browse };
      const facts = fleetAccess(request, context({ browser: on })), task = taskOf(request), open = on && browse ? browser : undefined;
      const plain = await edit(task, 'src/made.md'), sensitive = await edit(task, 'package.json');
      expect(facts.place).toBe(plain === 'refused' ? 'none' : 'folder');
      expect(facts.path).toBe(plain === 'refused' ? undefined : root);
      expect(facts.edits).toBe(plain === 'refused' ? undefined : plain === 'waits' ? 'ask' : sensitive === 'waits' ? 'sensitive' : 'auto');
      expect(facts.commands === 'none').toBe(await tried(task, 'run_command', { command: 'npm test' }, open) === 'refused');
      expect(facts.web).toBe({ refused: 'off', waits: 'ask', acts: 'open' }[await tried(task, 'browse_page', { url: 'https://example.com/' }, open)]);
    }
  });

  it('knows whether an approved command starts here, and what the sandbox leaves open', async () => {
    const outside = join(base, 'outside');
    await mkdir(outside);
    await writeFile(join(outside, 'sign-in.txt'), 'owner');
    vi.stubEnv('OPENAI_API_KEY', 'sk-test-visible');
    const server = createServer((_, response) => response.end('reached')).listen(0, '127.0.0.1');
    await new Promise(done => server.once('listening', done));
    try {
      await writeFile(join(root, 'probe.cjs'), `const fs = require('fs'), path = require('path');
        const put = (name, file) => { try { fs.writeFileSync(file, 'x'); console.log(name + ' written'); } catch { console.log(name + ' refused'); } };
        console.log('read ' + fs.readFileSync(${JSON.stringify(join(outside, 'sign-in.txt'))}, 'utf8'));
        put('inside', 'made.txt'); put('outside', ${JSON.stringify(join(outside, 'made.txt'))}); put('temp', path.join(process.env.TEMP, 'made.txt'));
        console.log('temp=' + process.env.TEMP); console.log('key ' + (process.env.OPENAI_API_KEY ? 'visible' : 'hidden'));
        fetch('http://127.0.0.1:${(server.address() as AddressInfo).port}/').then(r => r.text()).then(t => console.log('network ' + t), () => console.log('network blocked'));`);
      const request = { kind: 'task' as const, provider: 'openai' as const, model: 'gpt-5-mini', workspace: root };
      const { commands } = fleetAccess(request, context()), task = taskOf(request);
      const { approval } = await runStep({ task, text: '```orbit-tool\n{"name":"run_command","arguments":{"command":"node probe.cjs"}}\n```', userData: data, signal: signal() });
      const result = executeApproval(task, approval!, data, signal());
      if (commands === 'unavailable') return await expect(result).rejects.toThrow('could not start');
      const output = await result;
      // The panel says all of this in words. A tighter or looser sandbox needs new words.
      for (const line of ['read owner', 'inside written', 'outside refused', 'temp written', 'key hidden', 'network reached']) expect(output).toContain(line);
      const temp = /temp=(.*)/.exec(output)![1].trim();
      expect(relative(await realpath((commands as { temp: string }).temp), await realpath(temp))).toMatch(/^S-1-5-21-[\d-]+$/);
    } finally { server.close(); }
  }, 120_000);

  it('reads one page only while pages are on, and gives that task no other tool', () => {
    const request = { kind: 'task' as const, provider: 'openai' as const, model: 'gpt-5-mini', readPage: 'https://example.com/news' };
    expect(fleetAccess(request, context())).toMatchObject({ web: 'page', place: 'none', commands: 'none' });
    expect(fleetAccess(request, context({ reader: false })).web).toBe('off');
  });
});

describe('models and who bills them', () => {
  const models = (provider: Extract<FleetAccessRequest, { kind: 'task' }>['provider'], model: string, keys: FleetKey[] = []) =>
    fleetAccess({ kind: 'task', provider, model, spendCapUsd: 1 }, context({ keys }));

  it('names every provider that could take a turn, and never one without an enabled key', () => {
    const keys = [key(), key({ id: 'b' }), key({ id: 'c', provider: 'mistral', enabled: false }), key({ id: 'd', provider: 'custom', baseUrl: 'https://models.example/v1' })];
    expect(models('any', 'gpt-5-mini', keys).models).toEqual([{ provider: 'openai', model: 'gpt-5-mini', billing: 'key', keys: 2 },
      { provider: 'custom', model: 'gpt-5-mini', billing: 'custom', keys: 1, server: 'https://models.example/v1' }]);
    expect(models('any', 'gpt-5-mini').models).toEqual([{ model: 'gpt-5-mini', billing: 'no-key' }]);
    expect(models('mistral', 'm', keys).models).toEqual([{ provider: 'mistral', model: 'm', billing: 'no-key' }]);
  });

  it('calls an Ollama model unknown until Ollama has said where it runs', () => {
    const billing = (model: string) => models('ollama', model).models[0].billing;
    expect(billing('reader-unasked')).toBe('unknown');
    expect(models('ollama', 'reader-unasked').cap!.unpriced).toEqual(['Ollama · reader-unasked']);
    noteOllama('reader-here', {});
    noteOllama('reader-away', { remote_host: 'https://ollama.com' });
    expect([billing('reader-here'), billing('reader-away'), billing('big:cloud')]).toEqual(['local', 'ollama-cloud', 'ollama-cloud']);
    expect(models('ollama', 'reader-here').cap).toMatchObject({ held: false, open: [], unpriced: [] });
    expect(models('lmstudio', 'reader').models[0].billing).toBe('local');
    expect(models('codex', 'default').models[0].billing).toBe('codex');
  });

  it('names a priced xAI model as one whose hidden thinking has no limit, not as one without a price', () => {
    const lead = (rate?: { input: number; output: number }) => fleetAccess({ kind: 'lead', provider: 'mistral', model: 'm', models: [{ provider: 'xai', model: 'grok-4.7', ...(rate ? { rate } : {}) }], capUsd: 1 },
      context({ keys: [key({ id: 'x', provider: 'xai' })] })).cap;
    expect(lead()).toMatchObject({ held: false, open: ['xAI · grok-4.7'], unpriced: ['xAI · grok-4.7'] });
    expect(lead({ input: 2, output: 10 })?.thinking).toEqual(['xAI · grok-4.7']);
  });

  it('shows no cap as none and a refused amount as unknown', () => {
    const cap = (spendCapUsd?: number) => fleetAccess({ kind: 'task', provider: 'openai', model: 'gpt-5-mini', spendCapUsd }, context()).cap;
    expect(cap()).toBeUndefined();
    expect(cap(2)).toEqual({ micros: 2_000_000, held: true, open: [], unpriced: [] });
    for (const wrong of [-1, 5000, NaN]) expect(cap(wrong)?.micros).toBe('unknown');
  });
});

describe('with the running service', () => {
  let service: FleetService;
  type Body = { model: string; messages: { content: string }[]; tools?: { function: { name: string } }[] };
  const sent: { host: string; body: Body }[] = [];
  const stream = (delta: object) => new Response('data: ' + JSON.stringify({ choices: [{ delta }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }) + '\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
  const answer = (reply: (text: string) => object | undefined) => vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (!init?.body || !url.includes('chat/completions')) return new Response('{}', { status: 404 });
    const body = JSON.parse(String(init.body)) as Body;
    sent.push({ host: new URL(url).hostname, body });
    return stream(reply(JSON.stringify(body.messages)) ?? { content: 'Working on it.\nSTATUS: CONTINUE' });
  });
  beforeEach(async () => {
    sent.length = 0;
    git('init', '--quiet', '--initial-branch=main');
    git('config', 'user.name', 'Orcaonmars');
    git('config', 'user.email', '338427511+orcaonmars@users.noreply.github.com');
    git('config', 'core.autocrlf', 'false');
    git('add', '-A');
    git('commit', '--quiet', '-m', 'Start');
    const saved = new Map<string, string>();
    service = new FleetService({ directory: data, userData: data, secrets: { store: async (id, secret) => { saved.set(id, secret); }, read: async id => saved.get(id)!, forget: async () => {} } });
    await service.start();
  });
  afterEach(() => service.dispose());

  it('matches the workers, tools, models and cap of a real lead run', async () => {
    await service.addKeys({ provider: 'openai', text: 'sk-test-000000000000000000000001' });
    answer(text => text.includes('You lead a small team') ? { content: JSON.stringify({ tasks: [{ name: 'Find the column', folder: 'src', after: [], role: 'scout', model: 1 },
      { name: 'Cover the column', folder: 'test', after: [], role: 'test', model: 2, done: ['A test covers the column'] }] }) } : undefined);
    const input = { provider: 'openai' as const, model: 'gpt-5-mini', models: [{ provider: 'openai' as const, model: 'gpt-5-mini' }, { provider: 'lmstudio' as const, model: 'reader-7b' }], capUsd: 1 };
    const before = service.access({ kind: 'lead', ...input });
    service.lead.picked(root);
    await service.lead.start({ goal: 'Add a column', folder: root, ...input });
    const run = () => service.snapshot().lead!.run!;
    await vi.waitFor(() => expect(run().phase).toBe('plan-review'), { timeout: 30_000 });
    const facts = service.access({ kind: 'run', id: run().id });
    expect(() => service.access({ kind: 'run', id: 'another' })).toThrow('changed');
    await service.lead.approve(run().revision, 'owner');
    const tasks = await vi.waitFor(() => { const list = service.snapshot().tasks; expect(list).toHaveLength(2); return list; }, { timeout: 30_000 });
    await vi.waitFor(() => expect(sent.filter(item => item.body.tools).length).toBeGreaterThan(1), { timeout: 30_000 });
    const offered = tasks.map(task => sent.find(item => item.body.tools && item.body.model === task.model && item.body.messages.some(message => message.content.includes('Your part: ' + task.title)))!.body.tools!.map(tool => tool.function.name));

    expect(facts).toMatchObject({ place: 'worker-copy', edits: 'sensitive', commands: 'none', web: 'off', cap: { micros: 1_000_000, held: true, open: [], unpriced: [] } });
    expect(before).toMatchObject({ place: 'worker-copy', edits: facts.edits, commands: facts.commands, web: facts.web, cap: facts.cap });
    for (const [index, task] of tasks.entries()) {
      const worker = facts.workers!.find(item => item.number === task.group!.number)!;
      expect(relative(facts.path!, task.workspace!)).toMatch(/^task-/);
      expect(task.workspace!.endsWith(worker.scope)).toBe(true);
      expect(offered[index].includes('write_file')).toBe(worker.writes);
      expect(offered[index].some(name => name === 'run_command' || name.startsWith('brows'))).toBe(false);
      expect(task.autonomy).toBe('auto');
      expect(facts.models.find(item => item.workers!.includes(worker.number))).toMatchObject({ provider: task.provider, model: task.model });
      expect(task.spendCapMicros!).toBeLessThan((facts.cap!.micros as number));
    }
    expect(facts.workers!.map(item => item.writes)).toEqual([false, true]);
    // A scout can't change its files even when it tries, and the other worker can.
    for (const task of tasks) expect(await edit(task, 'made.md')).toBe(facts.workers!.find(item => item.number === task.group!.number)!.writes ? 'acts' : 'refused');
    expect(facts.models.map(({ billing, role }) => [billing, role])).toEqual([['key', 'both'], ['local', 'workers']]);
    expect(new Set(sent.map(item => item.host))).toEqual(new Set(['api.openai.com', '127.0.0.1']));
    await service.lead.stop('owner');
  }, 90_000);

  it('gives plan workers the same tools and reviews as Fleet', async () => {
    const facts = service.access({ kind: 'plan', model: 'reader-7b', tasks: [{ name: 'Write', scope: 'src' }] });
    const task = taskOf({ kind: 'task', provider: 'lmstudio', model: 'reader-7b', workspace: join(root, 'src'), autonomy: 'review' }, { group: { id: 'p', number: 1, total: 1, scope: 'src', source: root, commit: 'c' } });
    expect(await edit(task, 'made.md')).toBe('waits');
    expect(await tried(task, 'run_command', { command: 'npm test' })).toBe('refused');
    expect(facts).toMatchObject({ edits: 'ask', commands: 'none', web: 'off', workers: [{ number: 1, scope: 'src', writes: true }], models: [{ billing: 'local' }] });
    expect(facts.cap).toBeUndefined();
  });

  it('keeps the copy where it says without running the project’s working checkout hook', async () => {
    const hook = join(root, '.git', 'hooks', 'post-checkout'), mark = join(root, '.git', 'hook-ran');
    await mkdir(join(root, '.git', 'hooks'), { recursive: true });
    await writeFile(hook, '#!/bin/sh\necho ran > "$(git rev-parse --git-common-dir)/hook-ran"\n');
    await chmod(hook, 0o755);
    // Positive control. A normal checkout must run this exact hook.
    git('checkout', '--quiet', '--', 'src/notes.md');
    expect(existsSync(mark)).toBe(true);
    await rm(mark);
    const request = { provider: 'lmstudio' as const, model: 'reader-7b', workspace: root, separate: true };
    const facts = service.access({ kind: 'task', ...request });
    answer(() => undefined);
    const task = await service.createTask({ goal: 'Tidy the notes', ...request });
    expect(facts.place).toBe('copy');
    expect(relative(facts.path!, task.workspace!)).toBe(task.id.slice(0, 8));
    expect(existsSync(mark)).toBe(false);
    expect(await readFile(join(root, 'src', 'notes.md'), 'utf8')).toBe('first\n');
  }, 60_000);

  it('says which models the cap can’t measure, as Fleet finds out after a reply', async () => {
    await service.addKeys({ provider: 'openai', text: 'sk-test-000000000000000000000001' });
    await service.addKeys({ provider: 'mistral', text: 'mistral-test-000000000000000000001' });
    answer(() => undefined);
    await service.addKeys({ provider: 'openrouter', text: 'sk-or-test-000000000000000000000001' });
    for (const [provider, model] of [['openai', 'gpt-5-mini'], ['mistral', 'unlisted-model'], ['openrouter', 'maker/model'], ['lmstudio', 'reader-7b']] as const) {
      const { cap } = service.access({ kind: 'task', provider, model, spendCapUsd: 1 });
      const { id } = await service.createTask({ goal: 'Describe the notes', provider, model, spendCapUsd: 1, maxTurns: 1 });
      const done = await vi.waitFor(() => { const task = service.snapshot().tasks.find(item => item.id === id)!; expect(task.turns).toHaveLength(1); expect(task.status).not.toBe('running'); return task; }, { timeout: 10_000 });
      // This stand-in reports usage but no cost, which OpenRouter does.
      if (provider !== 'openrouter') expect(done.healthNote === spendUnpricedNote).toBe(cap!.unpriced.length > 0);
      const { body } = sent.filter(item => item.body.model === model).at(-1)! as { body: { max_tokens?: number; max_completion_tokens?: number } };
      expect((body.max_tokens ?? body.max_completion_tokens) !== undefined).toBe(cap!.held);
      expect(cap!.open.length > 0).toBe(!cap!.held && provider !== 'lmstudio');
    }
  }, 60_000);
});
