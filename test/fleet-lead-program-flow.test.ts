import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FleetService } from '../src/main/fleet/service';

vi.mock('electron', () => ({ safeStorage: {} }));
const checked = vi.hoisted(() => vi.fn(async (_path: string, _cmd: string) => ({ state: 'completed', output: 'passed', exitCode: 0 })));
vi.mock('../src/main/fleet/lead-check', async original => ({
  ...await original<typeof import('../src/main/fleet/lead-check')>(),
  sandboxedChecks: () => async (path: string) => ({ run: (cmd: string) => checked(path, cmd), close: async () => {} }),
}));
vi.setConfig({ hookTimeout: 60_000, testTimeout: 90_000 });

let base: string, root: string, data: string, log: string, service: FleetService;
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const snap = () => service.snapshot().lead!.run!;
const until = (check: () => void) => vi.waitFor(check, { timeout: 30_000, interval: 30 });
const phase = (want: string) => until(() => expect(snap()?.phase, snap()?.problem).toBe(want));
const output = 'receipt from the program';
const point = 'receipt.md contains the program receipt.';
const reason = 'Use the installed receipt formatter.';
const note = 'Describe the receipt';
type Message = { role: string; content: unknown };
type Prompt = { model: string; messages: Message[]; tools?: unknown[] };

function stream(delta: unknown) {
  const packet = { model: 'fixture', choices: [{ delta }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } };
  return new Response('data: ' + JSON.stringify(packet) + '\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
}
const reply = (value: object) => stream({ content: JSON.stringify(value) });
const tool = (name: string, args: object) => stream({ tool_calls: [{ index: 0, id: 'call-1', function: { name, arguments: JSON.stringify(args) } }] });

// Replace the network boundary, not the planner, worker selector, handoff check or reviewer.
function localModel(program?: string) {
  const reviews: string[] = [], wrote = new Set<string>();
  vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as Prompt;
    if (!Array.isArray(body.messages)) return Response.json({ models: [] });
    const system = String(body.messages[0].content), text = JSON.stringify(body.messages);
    if (system.includes('You lead a small team')) return reply({ tasks: [
      { name: 'Write the receipt', folder: 'src', after: [], done: [point], ...(program ? { agent: program, why: reason } : {}) },
      { name: note, folder: 'docs', after: [], done: ['note.md describes the receipt.'] },
    ] });
    if (system.startsWith('You review')) { reviews.push(text); return reply({ accept: true, reason: 'The diff meets the points.' }); }
    if (system.startsWith('You check the finished work')) return reply({ accept: true, reason: 'The results agree.' });
    const scope = text.includes('Work only inside src') ? 'src' : 'docs';
    if (!body.tools || (program && scope === 'src')) throw new Error('Unexpected model worker for ' + scope);
    if (wrote.has(scope)) return tool('finish', { summary: 'Finished the task.' });
    wrote.add(scope);
    return tool('write_file', { path: 'note.md', text: scope + ' note\n' });
  }));
  return reviews;
}

function open(confirm: (operation: unknown) => Promise<boolean>) {
  const opts = { directory: data, userData: data, secrets: { read: vi.fn(), store: vi.fn(), forget: vi.fn() }, confirmLeadProgramSpend: confirm };
  return new FleetService(opts);
}
const start = () => service.lead.start({ goal: 'Write and describe a receipt', folder: root, provider: 'lmstudio', model: 'local/fixture', capUsd: 1 });
async function program(mode = 'valid') {
  const quote = (path: string) => '"' + path + '"';
  const cmd = [process.execPath, resolve('test/fixtures/lead-program-session.mjs'), log, mode].map(quote).join(' ');
  return (await service.addAgent({ name: 'Fixture formatter', command: cmd }, async () => true)).at(-1)!.id;
}
async function transcript() {
  return (await readFile(log, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line) as { event: string; prompt?: string; cwd?: string; pid?: number });
}
const confirmSpend = vi.fn(async (_operation: unknown) => true);
beforeEach(async () => {
  confirmSpend.mockReset().mockResolvedValue(true);
  checked.mockReset().mockResolvedValue({ state: 'completed', output: 'passed', exitCode: 0 });
  base = await realpath(await mkdtemp(join(tmpdir(), 'orbit-program-flow-')));
  data = join(base, 'data'); root = join(base, 'project'); log = join(base, 'wire.jsonl');
  await mkdir(data); await mkdir(root);
  git('init', '--quiet', '--initial-branch=main');
  git('config', 'user.name', 'Orcaonmars');
  git('config', 'user.email', '338427511+orcaonmars@users.noreply.github.com');
  git('config', 'commit.gpgsign', 'false');
  for (const dir of ['src', 'docs']) {
    await mkdir(join(root, dir));
    await writeFile(join(root, dir, 'start.md'), dir + '\n');
  }
  git('add', '.'); git('commit', '--quiet', '-m', 'Start');
  // Fleet captures the fetcher for its metadata catalog at construction time. Keep that offline too.
  vi.stubGlobal('fetch', async () => Response.json({ models: [] }));
  service = open(confirmSpend);
  await service.start(); service.lead.picked(root);
});
afterEach(async () => {
  await service?.dispose();
  vi.unstubAllGlobals();
  await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

it.each(['lf', 'crlf'])('carries a program result through task review, enabled checks and the isolated candidate (%s checkout)', async eol => {
  // Make each checkout format deterministic, independently of the host's Git settings.
  await writeFile(join(root, '.gitattributes'), '*.md text eol=' + eol + '\n');
  git('add', '.gitattributes'); git('commit', '--quiet', '-m', 'Choose fixture line endings');
  const head = git('rev-parse', 'main');
  // Enable checks through the same first successful run the owner needs. Model-only work needs no program consent.
  localModel();
  await start(); await phase('plan-review'); await service.lead.approve(snap().revision, 'owner'); await phase('ready');
  expect(confirmSpend).not.toHaveBeenCalled();
  await service.lead.check(['check-receipt']);
  await until(() => expect(snap().check?.state).toBe('passed'));
  await service.lead.autoCheck(true); await service.lead.dismiss();
  checked.mockClear();
  const checkedFiles: string[] = [];
  checked.mockImplementation(async (dir, _cmd) => {
    checkedFiles.push(await readFile(join(dir, 'src', 'receipt.md'), 'utf8').catch(() => ''));
    return { state: 'completed', output: 'passed', exitCode: 0 };
  });

  const id = await program();
  const reviews = localModel(id);
  await start(); await phase('plan-review');
  expect(snap().tasks[0]).toMatchObject({ agent: { id, name: 'Fixture formatter' }, why: reason, done: [point] });
  expect(await transcript()).toEqual([]); expect(confirmSpend).not.toHaveBeenCalled();
  const revision = snap().revision;
  await service.lead.approve(revision, 'owner'); await phase('ready');
  expect(confirmSpend).toHaveBeenCalledTimes(1);
  expect(confirmSpend).toHaveBeenCalledWith(expect.objectContaining({ runId: snap().id, revision, base: head,
    task: 1, attempt: 1, scope: 'src', taskSpec: expect.stringContaining(point), program: expect.objectContaining({ id, name: 'Fixture formatter' }) }));
  expect(snap().costs?.filter(row => row.kind === 'work').map(row => row.count)).toEqual([1]); // only the model worker is metered
  const wire = await transcript();
  expect(wire.filter(item => item.event === 'spawn')).toHaveLength(1);
  expect(wire.find(item => item.event === 'prompt')?.prompt).toContain('Done when:\n- ' + point);
  const review = reviews.find(text => text.includes(output));
  expect(review).toContain(point);
  expect(checkedFiles).toContain(output + (eol === 'crlf' ? '\r\n' : '\n'));
  expect(checkedFiles.map(contents => contents.replace(/\r\n/g, '\n'))).toContain(output + '\n');
  expect(checked).toHaveBeenCalledWith(expect.any(String), 'check-receipt');
  expect(snap().tasks.map(task => task.state)).toEqual(['done', 'done']);
  expect(git('show', snap().branch + ':src/receipt.md')).toBe(output);
  expect(git('show', snap().branch + ':docs/note.md')).toBe('docs note');
  expect(git('rev-parse', 'main')).toBe(head);
  expect(existsSync(join(root, 'src', 'receipt.md'))).toBe(false);
});

it('does not start a program when separate spend approval is declined, even under full autonomy', async () => {
  const id = await program(); localModel(id);
  confirmSpend.mockResolvedValue(false);
  await service.lead.setFull(true, true);
  await start();
  await until(() => expect(snap().tasks[0]?.state).toBe('failed'));
  expect(confirmSpend).toHaveBeenCalledTimes(1);
  expect(await transcript()).toEqual([]);
  expect(git('status', '--porcelain')).toBe('');
});

it('does not accept prose as a handoff even when the program has actually edited the file', async () => {
  const id = await program('invalid'), reviews = localModel(id);
  await start(); await phase('plan-review'); await service.lead.approve(snap().revision, 'owner');
  await until(() => expect(snap().tasks[0]?.state).toBe('failed'));
  await phase('ready');
  expect((await transcript()).some(item => item.event === 'prompt')).toBe(true);
  expect(reviews.some(text => text.includes(output))).toBe(false);
  expect(git('diff', '--name-only', 'main', snap().branch!)).toBe('docs/note.md');
});

it('ignores an outstanding yes after stopping, and never replays it on restart', async () => {
  let allow!: (value: boolean) => void;
  const answer = new Promise<boolean>(done => { allow = done; });
  confirmSpend.mockReturnValueOnce(answer);
  const id = await program(); localModel(id);
  await start(); await phase('plan-review'); await service.lead.approve(snap().revision, 'owner');
  try {
    await until(() => expect(confirmSpend).toHaveBeenCalledOnce());
    expect(await transcript()).toEqual([]);
    let stopped = false;
    const stopping = service.lead.stop('owner').then(() => { stopped = true; });
    await phase('stopped');
    // Stop and release the worker before a human answers its obsolete dialog.
    await vi.waitFor(() => expect(stopped).toBe(true), { timeout: 10_000 });
    allow(true); await stopping;
  } finally { allow(false); }
  await service.dispose();
  service = open(confirmSpend); await service.start(); service.lead.picked(root);
  expect(snap().phase).toBe('stopped');
  expect(await transcript()).toEqual([]);
  expect(confirmSpend).toHaveBeenCalledOnce();
});


it('does not use an old spending answer after the owner changes the pending instructions', async () => {
  let allow!: (value: boolean) => void;
  confirmSpend.mockReturnValueOnce(new Promise<boolean>(done => { allow = done; }));
  const id = await program(); localModel(id);
  await start(); await phase('plan-review'); await service.lead.approve(snap().revision, 'owner');
  try {
    await until(() => expect(confirmSpend).toHaveBeenCalledOnce());
    service.steer(snap().tasks[0].taskId!, 'Include a second receipt line.');
    allow(true);
    await until(() => expect(snap().tasks[0].state).toBe('failed'));
    expect(await transcript()).toEqual([]);
  } finally { allow(false); }
});

it('stops an active program that never returns a handoff without joining its work', async () => {
  const head = git('rev-parse', 'main'), id = await program('stall');
  localModel(id);
  await start(); await phase('plan-review'); await service.lead.approve(snap().revision, 'owner');
  await vi.waitFor(async () => expect((await transcript()).some(row => row.event === 'prompt')).toBe(true), { timeout: 30_000 });
  const pid = (await transcript()).find(row => row.event === 'spawn')!.pid!;
  expect(pid).toBeGreaterThan(0);
  await service.lead.stop('owner'); await phase('stopped');
  await until(() => expect(() => process.kill(pid, 0)).toThrow()); // existence probe only; the real runner reaps its child
  expect(snap().tasks[0].state).not.toBe('done');
  expect(git('rev-parse', 'main')).toBe(head);
  expect(existsSync(join(root, 'src', 'receipt.md'))).toBe(false);
});
