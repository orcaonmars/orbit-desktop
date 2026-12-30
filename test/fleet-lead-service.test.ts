import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { dangerReasons } from '../src/main/danger';
import { leadApplyDialog } from '../src/main/fleet/lead-apply-dialog';
import { readChecks, sandboxedChecks } from '../src/main/fleet/lead-check';
import { FleetService } from '../src/main/fleet/service';

vi.mock('electron', () => ({ safeStorage: {} }));

let directory: string, root: string, data: string, service: FleetService;
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
type Body = { model: string; messages: { role: string; content: string }[]; tools?: { function: { name: string } }[] };
const requests: { url: string; authorization: string | null; key: string | null; body: Body }[] = [];

const routerCatalog = 'https://openrouter.ai/api/v1/models';
const localCatalog = 'http://127.0.0.1:1234/api/v1/models';
// The lead keeps this function when the service is constructed, before each case installs its worker replies.
const metadata = vi.fn(async (url: string, init?: RequestInit) => {
  if (!init?.body && (init?.method ?? 'GET') === 'GET') {
    if (url === routerCatalog) return Response.json({ data: [{ id: 'openai/gpt-5-mini', context_length: 400_000,
      supported_parameters: ['tools'], pricing: { prompt: '0.00000025', completion: '0.000002' } }] });
    if (url === localCatalog) return Response.json({ models: [] });
  }
  throw new Error('No fixture for this metadata request.');
});

function stream(delta: object) {
  const packet = { model: 'served-by-fake', choices: [{ delta }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } };
  return new Response('data: ' + JSON.stringify(packet) + '\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
}
const call = (name: string, input: object) => stream({ tool_calls: [{ index: 0, id: 'call-1', function: { name, arguments: JSON.stringify(input) } }] });

/** Answers as one model would: planner, reviewer, then workers that write one file each and finish. */
function model(files: Record<string, string>, extra?: (body: Body) => Response | undefined) {
  const written = new Set<string>();
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Body;
    requests.push({ url, authorization: new Headers(init.headers).get('authorization'), key: new Headers(init.headers).get('x-api-key'), body });
    const text = JSON.stringify(body.messages);
    if (text.includes('You lead a small team')) {
      return stream({ content: JSON.stringify({ tasks: [{ name: 'Add the receipt column', folder: 'src', after: [], done: ['The column is added'] }, { name: 'Cover the receipt column', folder: 'test', after: [], done: ['A test covers the column'] }] }) });
    }
    if (text.includes('You review one worker')) return stream({ content: '{"accept":true,"reason":"Fits the task."}' });
    const special = extra?.(body);
    if (special) return special;
    const scope = text.includes('Work only inside src') ? 'src' : 'test';
    if (written.has(scope)) return call('finish', { summary: 'Wrote the file.' });
    written.add(scope);
    return call('write_file', { path: files[scope], text: scope + '\n' });
  });
}
const run = () => service.snapshot().lead!.run!;
const phase = (value: string) => vi.waitFor(() => { if (run().phase !== value) throw new Error(run().phase + ' ' + (run().problem ?? '')); }, { timeout: 30_000, interval: 20 });

beforeEach(async () => {
  requests.length = 0; metadata.mockClear();
  vi.stubGlobal('fetch', metadata);
  directory = await realpath(await mkdtemp(join(tmpdir(), 'orbit-lead-service-')));
  root = join(directory, 'Receipts');
  data = join(directory, 'data');
  await mkdir(data);
  await mkdir(root);
  git('init', '--quiet', '--initial-branch=main');
  git('config', 'user.name', 'Orcaonmars');
  git('config', 'user.email', '338427511+orcaonmars@users.noreply.github.com');
  git('config', 'core.autocrlf', 'false');
  for (const scope of ['src', 'test']) {
    await mkdir(join(root, scope));
    await writeFile(join(root, scope, 'notes.md'), 'first line\n');
  }
  git('add', '-A');
  git('commit', '--quiet', '-m', 'First column');
  const saved = new Map<string, string>();
  service = new FleetService({ directory: data, userData: data, secrets: {
    store: async (id, secret) => { saved.set(id, secret); }, read: async id => saved.get(id)!, forget: async id => { saved.delete(id); } } });
  await service.start();
  service.lead.picked(root);
});
afterEach(async () => {
  await service.dispose();
  vi.unstubAllGlobals();
  await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

it('runs a hosted model end to end with the pooled key and prices every request', async () => {
  await service.addKeys({ provider: 'openai', text: 'sk-test-000000000000000000000001\nsk-test-000000000000000000000002' });
  model({ src: 'new.md', test: 'new.md' });
  await service.lead.start({ goal: 'Add a receipt column', folder: root, provider: 'openai', model: 'gpt-5-mini', capUsd: 1 });
  await phase('plan-review');
  expect(requests).toHaveLength(1);
  // Before approval the provider has seen folder names only.
  expect(JSON.stringify(requests[0].body)).toContain('src');
  expect(JSON.stringify(requests[0].body)).not.toContain('first line');
  await service.lead.approve(run().revision, 'owner');
  await phase('ready');
  expect(git('diff', '--name-only', 'main', run().branch!).split('\n')).toEqual(['src/new.md', 'test/new.md']);
  expect(requests.every(item => item.authorization?.startsWith('Bearer sk-test-'))).toBe(true);
  const worker = requests.find(item => item.body.tools)!;
  expect(worker.body.tools!.map(tool => tool.function.name)).not.toContain('run_command');
  expect(requests[0].body.tools).toBeUndefined();
  // The lead's requests and the workers both record the name the reply gave, next to the one that was asked for.
  for (const kind of ['plan', 'work', 'review']) expect(run().costs!.find(item => item.kind === kind)).toMatchObject({ model: 'gpt-5-mini', served: ['served-by-fake'] });
  expect(run().spentMicros).toBeGreaterThan(0);
  expect(run().spentMicros).toBeLessThan(run().capMicros);
  expect(JSON.stringify(service.snapshot())).not.toContain('sk-test-');
}, 60_000);

it('counts nothing for a lead request that was refused or never sent, and the most it may have cost when a reply broke off', async () => {
  const input = { goal: 'Add a receipt column', folder: root, provider: 'openai' as const, model: 'gpt-5-mini', capUsd: 1 };
  await service.lead.start(input);
  await phase('failed');
  expect(run().problem).toContain('No enabled key');
  expect(run().spentMicros).toBe(0);

  await service.addKeys({ provider: 'openai', text: 'sk-test-000000000000000000000001' });
  const answer = vi.fn(async () => new Response('{}', { status: 400 }));
  vi.stubGlobal('fetch', answer);
  await service.lead.start(input);
  await phase('failed');
  expect(answer).toHaveBeenCalledTimes(1);
  expect(run()).toMatchObject({ spentMicros: 0, costs: [{ kind: 'plan', count: 1, micros: 0, unknown: 0, unknownMicros: 0 }] });

  // A gateway can give up after the provider already did the work.
  vi.stubGlobal('fetch', async () => new Response('{}', { status: 502 }));
  await service.lead.start(input);
  await phase('failed');
  expect(run()).toMatchObject({ spentMicros: 100_000, unknownMicros: 100_000 });

  vi.stubGlobal('fetch', async () => new Response('data: {"choices":[{"delta":{"content":"{"}}]}\n\n', { headers: { 'Content-Type': 'text/event-stream' } }));
  await service.lead.start(input);
  await phase('failed');
  expect(run()).toMatchObject({ spentMicros: 100_000, unknownMicros: 100_000 });
}, 60_000);

it('mixes providers in one run, with each key sent only to its own provider', async () => {
  await service.addKeys({ provider: 'openai', text: 'sk-test-openai-000000000000000001' });
  await service.addKeys({ provider: 'openrouter', text: 'sk-or-test-router-00000000000000001' });
  model({ src: 'new.md', test: 'new.md' });
  const answer = globalThis.fetch;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (!init?.body) return metadata(url, init);
    if (url.includes('openrouter.ai')) {
      // OpenRouter reports what each reply cost, and Orbit counts that.
      const text = await (await answer(url, init)).text();
      return new Response(text.replaceAll('"total_tokens":120', '"total_tokens":120,"cost":0.002'), { headers: { 'Content-Type': 'text/event-stream' } });
    }
    if (!String(init.body).includes('You lead a small team')) return answer(url, init);
    await answer(url, init);
    return stream({ content: JSON.stringify({ tasks: [{ name: 'Add the receipt column', folder: 'src', after: [], role: 'build', model: 1, done: ['The column is added'] }, { name: 'Cover the receipt column', folder: 'test', after: [], role: 'test', model: 2, done: ['A test covers the column'] }] }) });
  });
  const models = [{ provider: 'openrouter' as const, model: 'openai/gpt-5-mini' }, { provider: 'lmstudio' as const, model: 'local/reader-7b' }];
  await service.lead.start({ goal: 'Add a receipt column. Use OpenRouter for the code.', folder: root, provider: 'openai', model: 'gpt-5-mini', capUsd: 2, models });
  await phase('plan-review');
  // The planner can match a provider the owner names.
  const rules = JSON.stringify(requests[0].body.messages);
  expect(metadata.mock.calls.map(([url]) => url)).toEqual(expect.arrayContaining([routerCatalog, localCatalog]));
  expect(rules).toContain('1. openai/gpt-5-mini - from OpenRouter, US$0.25 in');
  expect(rules).toContain('2. local/reader-7b - from LM Studio, free, runs on this PC');
  await service.lead.approve(run().revision, 'owner');
  await phase('ready');
  expect(git('diff', '--name-only', 'main', run().branch!).split('\n')).toEqual(['src/new.md', 'test/new.md']);
  expect(run().spentMicros).toBeGreaterThan(4000);
  const workers = requests.filter(item => item.body.tools).map(({ url, body }) => new URL(url).host + ' ' + body.model);
  expect(new Set(workers)).toEqual(new Set(['openrouter.ai openai/gpt-5-mini', '127.0.0.1:1234 local/reader-7b']));
  for (const { url, authorization, key } of requests) {
    const own = url.includes('openrouter.ai') ? 'router' : url.includes('api.openai.com') ? 'openai' : undefined;
    const sent = (authorization ?? '') + (key ?? '');
    if (own) expect(sent).toContain('test-' + own); else expect(sent).not.toContain('test-');
  }
}, 60_000);

it('keeps the cap with the owner’s price for a model Orbit has no price for', async () => {
  await service.addKeys({ provider: 'mistral', text: 'mistral-test-000000000000000000001' });
  model({ src: 'new.md', test: 'new.md' });
  const rate = { input: 2, output: 10 };
  await service.lead.start({ goal: 'Add a receipt column', folder: root, provider: 'mistral', model: 'devstral-latest', rate, capUsd: 1 });
  await phase('plan-review');
  // 100 tokens in and 20 out.
  expect(run().spentMicros).toBe(400);
  expect(run().models).toEqual([{ provider: 'mistral', model: 'devstral-latest', rate, price: rate }]);
  await service.lead.approve(run().revision, 'owner');
  await phase('ready');
  expect(git('diff', '--name-only', 'main', run().branch!).split('\n')).toEqual(['src/new.md', 'test/new.md']);
  // One plan, two workers with two replies each, two reviews, and one of the whole result.
  expect(requests).toHaveLength(8);
  expect(run().spentMicros).toBe(3200);
  expect(service.snapshot().lead!.picks![root]).toMatchObject({ rate });
}, 60_000);

it('holds a sensitive edit for the owner, and approves it itself only in Full autonomy', async () => {
  model({ src: 'package.json', test: 'new.md' });
  const input = { goal: 'Add a receipt column', folder: root, provider: 'lmstudio' as const, model: 'local', capUsd: 1 };
  await service.lead.start(input);
  await phase('plan-review');
  await service.lead.approve(run().revision, 'owner');
  const waiting = await vi.waitFor(() => {
    const task = service.snapshot().tasks.find(item => item.approval);
    if (!task) throw new Error('Still waiting.');
    return task;
  }, { timeout: 30_000 });
  expect(waiting.approval).toMatchObject({ kind: 'write_file', flags: ['package'] });
  expect(() => service.control(waiting.id, 'remove')).toThrow(/Stop the plan/);
  service.approve(waiting.id, waiting.approval!.id, true);
  await phase('ready');
  expect(run().log.some(entry => entry.kind === 'edit-approved')).toBe(false);
  await service.lead.dismiss();

  model({ src: 'package.json', test: 'new.md' });
  await service.lead.setFull(true, true);
  await service.lead.start(input);
  await phase('ready');
  expect(run().log).toContainEqual(expect.objectContaining({ kind: 'edit-approved', by: 'lead', task: 1 }));
  expect(git('show', run().branch + ':src/package.json')).toBe('src');
  expect(git('log', '--format=%s', 'main')).toBe('First column');
}, 60_000);

it('never runs a command a worker asks for, even in Full autonomy', async () => {
  let asked = 0;
  model({ src: 'new.md', test: 'new.md' }, body => {
    if (!JSON.stringify(body.messages).includes('Work only inside src') || asked++) return;
    return call('run_command', { command: 'git push origin HEAD:main' });
  });
  await service.lead.setFull(true, true);
  await service.lead.start({ goal: 'Add a receipt column', folder: root, provider: 'lmstudio', model: 'local', capUsd: 1 });
  await phase('ready');
  expect(asked).toBeGreaterThan(1);
  expect(run().log.some(entry => entry.kind === 'edit-approved')).toBe(false);
  expect(service.snapshot().tasks.flatMap(task => task.turns.map(turn => turn.nudge)).join('\n')).toContain('could not be used');
}, 60_000);

it('keeps a worker inside its own copy', async () => {
  model({ src: '../../../escape.md', test: 'new.md' });
  await service.lead.setFull(true, true);
  await service.lead.start({ goal: 'Add a receipt column', folder: root, provider: 'lmstudio', model: 'local', capUsd: 1 });
  await phase('ready');
  expect(git('diff', '--name-only', 'main', run().branch!)).toBe('test/new.md');
  for (const path of [directory, data, root]) expect(existsSync(join(path, 'escape.md'))).toBe(false);
  expect(git('status', '--porcelain')).toBe('');
}, 60_000);

it.runIf(process.platform === 'win32')('tests the combined result in the command sandbox, outside the project', async () => {
  await writeFile(join(root, 'outside.txt'), 'owner\n');
  model({ src: 'receipt.md', test: 'receipt.md' });
  await service.lead.start({ goal: 'Add a receipt column', folder: root, provider: 'lmstudio', model: 'local/reader-7b', capUsd: 1 });
  await phase('plan-review');
  await service.lead.approve(run().revision, 'owner');
  await phase('ready');
  // Starting the sandbox and PowerShell twice can take a minute on a shared CI runner.
  const finished = () => vi.waitFor(() => { if (!run().check || run().check!.state === 'running') throw new Error('Still checking.'); }, { timeout: 150_000, interval: 50 });
  const target = "(Join-Path (Split-Path (git rev-parse --path-format=absolute --git-common-dir)) 'made.txt')";
  await service.lead.check(['Get-Content src/receipt.md, test/receipt.md | Tee-Object built.txt', '[IO.File]::WriteAllText(' + target + ", 'x')"]);
  await finished();
  // Both workers' files are there and the copy can be written. The project is out of reach.
  expect(run().check!.steps).toMatchObject([{ state: 'passed', output: expect.stringMatching(/src\s+test/) }, { state: 'failed', output: expect.stringMatching(/denied/i) }]);
  expect(git('status', '--porcelain')).toBe('?? outside.txt');
  await vi.waitFor(() => expect(git('worktree', 'list').split('\n')).toHaveLength(1), { timeout: 20_000 });
}, 240_000);

it.runIf(process.platform === 'win32')('counts PowerShell’s own errors as failures, but not a program’s warnings', async () => {
  const folder = join(directory, 'copy');
  await mkdir(folder);
  const runner = await sandboxedChecks(data, async () => undefined)(folder);
  const commands = ['no-such-program --version', 'Get-Content missing.txt', 'cmd /c "echo only a warning 1>&2"', 'cmd /c "exit 3"'];
  const results = [];
  // A check saved before a rule existed is looked at again when it starts. The decision comes first, so nothing runs.
  await expect(runner.run('kubectl delete pod x', new AbortController().signal)).rejects.toThrow(dangerReasons.cluster);
  for (const command of commands) results.push(await runner.run(command, new AbortController().signal));
  // A test runner starts programs and reads what they print, as Vitest and Jest do.
  await writeFile(join(folder, 'runner.js'), 'process.stdout.write("ran " + require("child_process").execFileSync(process.execPath, ["-e", "process.stdout.write(`child`)"]));');
  results.push(await runner.run('node runner.js', new AbortController().signal));
  await runner.close();
  expect(results).toMatchObject([{ state: 'failed' }, { state: 'failed' }, { state: 'completed', output: expect.stringMatching(/^only a warning\s*$/) }, { state: 'failed', exitCode: 3 },
    { state: 'completed', output: expect.stringMatching(/^ran child\s*$/) }]);
  expect(() => readChecks(['npm.cmd run build; npm.cmd test'], folder)).toThrow(/own line/);
}, 120_000);

it('asks for the final apply in a native prompt that defaults to Cancel', async () => {
  const state = { focused: true, minimized: false };
  const owner = { isDestroyed: () => false, isVisible: () => true, isFocused: () => state.focused, isMinimized: () => state.minimized };
  const review = { branch: 'main', from: 'a'.repeat(40), to: 'b'.repeat(40), tree: 'c'.repeat(40), moved: false, files: [{ path: 'src/new.md' }] };
  const show = vi.fn(async () => ({ response: 1 }));
  expect(await leadApplyDialog(() => owner, show)(review, 'passed')).toBe(true);
  expect(show).toHaveBeenCalledWith(owner, expect.objectContaining({ detail: expect.stringContaining('Your checks passed on this exact result.') }));
  expect(show).toHaveBeenCalledWith(owner, expect.objectContaining({ defaultId: 0, cancelId: 0, buttons: ['Cancel', 'Apply to my branch'],
    message: 'Change your branch main?', detail: expect.stringContaining('src/new.md') }));
  show.mockResolvedValueOnce({ response: 0 });
  expect(await leadApplyDialog(() => owner, show)(review, 'off')).toBe(false);
  expect(show).toHaveBeenLastCalledWith(owner, expect.objectContaining({ detail: expect.stringContaining('has not been tested') }));
  show.mockResolvedValueOnce({ response: 0 });
  await leadApplyDialog(() => owner, show)(review, 'off', [{ task: 2, name: 'Cover it', state: 'unchanged' }]);
  expect(show).toHaveBeenLastCalledWith(owner, expect.objectContaining({ detail: expect.stringContaining('Unfinished or out-of-date tasks: 2') }));
  for (const state of ['problems', 'passed'] as const) {
    show.mockResolvedValueOnce({ response: 0 });
    await leadApplyDialog(() => owner, show)(review, 'off', [], { state });
    expect(show).toHaveBeenLastCalledWith(owner, expect.objectContaining({ detail: state === 'problems' ? expect.stringContaining('found problems') : expect.not.stringContaining('found problems') }));
  }
  const touched = { ...review, touched: ['a', 'b', 'c', 'd', 'e', 'f'] };
  for (const tested of ['passed', 'off'] as const) {
    show.mockResolvedValueOnce({ response: 0 });
    await leadApplyDialog(() => owner, show)(touched, tested);
    expect(show).toHaveBeenLastCalledWith(owner, expect.objectContaining({ detail: tested === 'passed' ? expect.stringContaining('checks rely on: a, b, c, d, e…') : expect.not.stringContaining('rely on') }));
  }
  state.focused = false;
  show.mockClear();
  expect(await leadApplyDialog(() => owner, show)(review, 'off')).toBe(false);
  expect(await leadApplyDialog(() => undefined, show)(review, 'off')).toBe(false);
  expect(show).not.toHaveBeenCalled();
});

it('sends a worker’s reasoning level and still offers the project’s models after the run is cleared', async () => {
  await service.addKeys({ provider: 'openai', text: 'sk-test-000000000000000000000001\nsk-test-000000000000000000000002' });
  model({ src: 'new.md', test: 'new.md' });
  const models = [{ provider: 'openai' as const, model: 'gpt-5-nano', effort: 'low' as const }];
  await service.lead.start({ goal: 'Add a receipt column', folder: root, provider: 'openai', model: 'gpt-5-mini', effort: 'high', capUsd: 1, models, preset: 'cheapest' });
  await phase('plan-review');
  await service.lead.approve(run().revision, 'owner');
  await phase('ready');
  const sent = (tools: boolean) => new Set(requests.filter(item => Boolean(item.body.tools) === tools).map(({ body }) => body.model + ' ' + (body as Body & { reasoning_effort?: string }).reasoning_effort));
  expect([...sent(false)]).toEqual(['gpt-5-mini high']);
  expect([...sent(true)]).toEqual(['gpt-5-nano low']);
  await service.lead.dismiss();
  expect(service.snapshot().lead).toEqual({ full: false, picks: { [root]: { provider: 'openai', model: 'gpt-5-mini', effort: 'high', models, preset: 'cheapest' } },
    scores: [expect.objectContaining({ ...models[0], role: 'build', accepted: 2, failed: 0 })] });
}, 60_000);
