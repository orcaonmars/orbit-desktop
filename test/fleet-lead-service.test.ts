import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { leadApplyDialog } from '../src/main/fleet/lead-apply-dialog';
import { FleetService } from '../src/main/fleet/service';

vi.mock('electron', () => ({ safeStorage: {} }));

let directory: string, root: string, data: string, service: FleetService;
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
type Body = { model: string; messages: { role: string; content: string }[]; tools?: { function: { name: string } }[] };
const requests: { url: string; authorization: string | null; body: Body }[] = [];

function stream(delta: object) {
  const packet = { choices: [{ delta }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } };
  return new Response('data: ' + JSON.stringify(packet) + '\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
}
const call = (name: string, input: object) => stream({ tool_calls: [{ index: 0, id: 'call-1', function: { name, arguments: JSON.stringify(input) } }] });

/** Answers as one model would: planner, reviewer, then workers that write one file each and finish. */
function model(files: Record<string, string>, extra?: (body: Body) => Response | undefined) {
  const written = new Set<string>();
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Body;
    requests.push({ url, authorization: new Headers(init.headers).get('authorization'), body });
    const text = JSON.stringify(body.messages);
    if (text.includes('You lead a small team')) {
      return stream({ content: JSON.stringify({ tasks: [{ name: 'Add the receipt column', folder: 'src', after: [] }, { name: 'Cover the receipt column', folder: 'test', after: [] }] }) });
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
  requests.length = 0;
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
  expect(run().spentMicros).toBeGreaterThan(0);
  expect(run().spentMicros).toBeLessThan(run().capMicros);
  expect(JSON.stringify(service.snapshot())).not.toContain('sk-test-');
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

it('asks for the final apply in a native prompt that defaults to Cancel', async () => {
  const state = { focused: true, minimized: false };
  const owner = { isDestroyed: () => false, isVisible: () => true, isFocused: () => state.focused, isMinimized: () => state.minimized };
  const review = { branch: 'main', from: 'a'.repeat(40), to: 'b'.repeat(40), moved: false, files: [{ path: 'src/new.md' }] };
  const show = vi.fn(async () => ({ response: 1 }));
  expect(await leadApplyDialog(() => owner, show)(review)).toBe(true);
  expect(show).toHaveBeenCalledWith(owner, expect.objectContaining({ defaultId: 0, cancelId: 0, buttons: ['Cancel', 'Apply to my branch'],
    message: 'Change your branch main?', detail: expect.stringContaining('src/new.md') }));
  show.mockResolvedValueOnce({ response: 0 });
  expect(await leadApplyDialog(() => owner, show)(review)).toBe(false);
  state.focused = false;
  show.mockClear();
  expect(await leadApplyDialog(() => owner, show)(review)).toBe(false);
  expect(await leadApplyDialog(() => undefined, show)(review)).toBe(false);
  expect(show).not.toHaveBeenCalled();
});
