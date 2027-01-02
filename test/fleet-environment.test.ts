import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FleetEnvironment, FleetTask } from '../src/fleet-types';
import { Environments, readEnvironment, savedEnvironments, taskVariables } from '../src/main/fleet/environment';
import { PrepareError } from '../src/main/fleet/fleet';
import { environmentDialog } from '../src/main/fleet/lead-apply-dialog';
import { FleetService } from '../src/main/fleet/service';
import { runtimeRules } from '../src/main/fleet/steps';
import type { runShellCommand } from '../src/main/shell';
import { readVariables } from '../src/ui/fleet-environment';

vi.mock('electron', () => ({ safeStorage: {} }));
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const folder = process.platform === 'win32' ? 'C:\\work' : '/work';
const environment = (change: Partial<FleetEnvironment> = {}): FleetEnvironment => ({ setup: [], variables: {}, services: [], ...change });
const read = (change: Record<string, unknown>) => readEnvironment({ ...environment(), ...change }, folder, 'win32');

describe('what the owner can save for a project', () => {
  it('keeps ordinary commands and variables', () => {
    expect(read({ setup: [' npm.cmd ci ', ''], variables: { API_PORT: '{port+1}', DB: '{data}/a.db' }, services: ['npm.cmd run dev -- --port $env:PORT'] }))
      .toEqual({ setup: ['npm.cmd ci'], variables: { API_PORT: '{port+1}', DB: '{data}/a.db' }, services: ['npm.cmd run dev -- --port $env:PORT'] });
  });
  it.each([
    ['two commands on one line', { setup: ['npm.cmd ci; npm.cmd test'] }, 'own line'],
    ['a command that Pagoda asks about', { setup: ['git push --force'] }, 'by itself'],
    ['a path outside the copy', { services: ['node C:\\other\\server.js'] }, 'by itself'],
    ['too many services', { services: Array.from({ length: 5 }, () => 'npm.cmd run dev') }, 'up to 4'],
    ['a secret', { variables: { API_KEY: 'x' } }, 'keys or passwords'],
    ['a name Pagoda sets', { variables: { Path: 'x' } }, 'itself'],
    ['a name twice', { variables: { Mode: 'a', MODE: 'b' } }, 'once'],
    ['a port the task doesn’t own', { variables: { NEXT: '{port+10}' } }, '{port+9}'],
    ['a line break in a value', { variables: { NOTE: 'a\nb' } }, 'one line'],
    ['no lists at all', { setup: 'npm.cmd ci' }, 'each line'],
  ])('refuses %s', (_name, change, message) => { expect(() => read(change)).toThrow(message); });
  it('refuses commands where they can’t start, and still takes variables there', () => {
    expect(() => readEnvironment(environment({ setup: ['npm ci'] }), '/work', 'linux')).toThrow('Windows only');
    expect(readEnvironment(environment({ variables: { MODE: 'test' } }), '/work', 'linux').variables).toEqual({ MODE: 'test' });
  });
  it('leaves out a saved project that it wouldn’t save', () => {
    const good = environment({ variables: { MODE: 'test' } });
    expect(savedEnvironments({ [folder]: good, other: { ...good, variables: { MY_TOKEN: 'x' } }, broken: 3 })).toEqual({ [folder]: good });
    expect(savedEnvironments([])).toEqual({});
  });
  it('reads NAME=value lines, and says so when a line is not one', () => {
    expect(readVariables('A=1\n\n B = x=y ')).toEqual({ A: '1', B: 'x=y' });
    for (const text of ['A', '=1', 'A=1\na=2']) expect(readVariables(text)).toBeUndefined();
  });
  it('shows every command before it is saved, with Cancel selected', async () => {
    const owner = { isDestroyed: () => false, isVisible: () => true, isMinimized: () => false, isFocused: () => true };
    const show = vi.fn(async () => ({ response: 0 }));
    await environmentDialog(() => owner as never, show as never)(environment({ setup: ['npm.cmd ci'], services: ['npm.cmd run dev'] }));
    const [, options] = show.mock.calls[0] as unknown as [unknown, { detail: string; defaultId: number; cancelId: number }];
    expect(options.detail).toContain('npm.cmd ci\nnpm.cmd run dev');
    expect(options.defaultId).toBe(options.cancelId);
  });
});

it('gives two tasks different ports and data folders in the same variables', () => {
  const project = environment({ variables: { WEB: 'http://127.0.0.1:{port}', API: '{port+1}', DB: '{data}/app.db', NAME: 'x-{task}' } });
  expect(taskVariables(project, 'aaaaaaaa-1', { port: 42_000, data: 'D1' })).toEqual({ WEB: 'http://127.0.0.1:42000', API: '42001', DB: 'D1/app.db', NAME: 'x-aaaaaaaa' });
  expect(taskVariables(project, 'bbbbbbbb-1', { port: 42_010, data: 'D2' })).toEqual({ WEB: 'http://127.0.0.1:42010', API: '42011', DB: 'D2/app.db', NAME: 'x-bbbbbbbb' });
});

it('tells a worker what already ran and runs, but no values', () => {
  const task = { workspace: folder, worktree: { root: folder, branch: 'b', source: 's' }, environment: { setup: 'done', services: [{ command: 'npm.cmd run dev', state: 'running' }] } } as FleetTask;
  const [rule] = runtimeRules(task, ['API_PORT']);
  for (const part of ['$env:ORBIT_DATA', 'already ran', 'API_PORT', 'npm.cmd run dev (running)']) expect(rule).toContain(part);
  expect(rule).not.toContain('install its packages');
});

type Run = typeof runShellCommand;
const ended = (state: 'completed' | 'failed' | 'timed-out', output = '', exitCode = state === 'completed' ? 0 : 1) => ({ state, output, exitCode }) as Awaited<ReturnType<Run>>;
const signal = () => new AbortController().signal;

describe('preparing a copy', () => {
  const project = environment({ setup: ['first', 'second'], services: ['serve'] });
  let ran: string[], stopped: string[], answer: (command: string) => ReturnType<typeof ended> | undefined;
  const taskOf = (id = 'a') => ({ id, workspace: folder, worktree: { root: folder, branch: 'b', source: 's' } }) as FleetTask;
  /** A command without an answer runs until it is stopped. */
  const run: Run = (_folder, command, stop) => {
    const name = ['first', 'second', 'serve'].find(item => command.includes(item))!, result = answer(name);
    ran.push(name);
    return result ? Promise.resolve(result) : new Promise(done => stop.addEventListener('abort', () => { stopped.push(name); done(ended('failed')); }, { once: true }));
  };
  const make = (own = project) => new Environments({ project: () => own, sandbox: async () => ({ temp: 'T', sid: 'S' }), changed: () => {}, run });
  beforeEach(() => { ran = []; stopped = []; answer = name => name === 'serve' ? undefined : ended('completed'); });

  it('sets up once, in order, and keeps services running between turns', async () => {
    const environments = make(), task = taskOf();
    await environments.ready(task, signal(), () => {});
    await environments.ready(task, signal(), () => {});
    expect(ran).toEqual(['first', 'second', 'serve']);
    expect(task.environment).toEqual({ setup: 'done', services: [{ command: 'serve', state: 'running' }] });
    await environments.stop(task);
    expect(stopped).toEqual(['serve']);
    expect(task.environment).toEqual({ setup: 'done' });
    // Resumed: only the services start again.
    await environments.ready(task, signal(), () => {});
    expect(ran).toEqual(['first', 'second', 'serve', 'serve']);
    await environments.stopAll(() => task);
    expect(environments.active).toEqual([]);
  });

  it('stops at the first setup command that fails, and tries again the next time', async () => {
    const environments = make(), task = taskOf();
    answer = name => name === 'first' ? ended('failed', 'no network') : ended('completed');
    await expect(environments.ready(task, signal(), () => {})).rejects.toThrow(PrepareError);
    expect(ran).toEqual(['first']);
    expect(task.environment).toMatchObject({ setup: 'failed', output: expect.stringContaining('no network') });
    answer = name => name === 'serve' ? undefined : ended('completed');
    await environments.ready(task, signal(), () => {});
    expect(task.environment?.setup).toBe('done');
    await environments.stop(task);
  });

  it('reports a service that ends by itself', async () => {
    const environments = make(environment({ services: ['serve'] })), task = taskOf();
    answer = () => ended('failed', 'port in use', 3);
    await environments.ready(task, signal(), () => {});
    expect(task.environment?.services).toEqual([{ command: 'serve', state: 'ended', exitCode: 3 }]);
    await environments.stop(task);
  });

  it('starts nothing for a task in the owner’s own folder or one that already stopped', async () => {
    const environments = make(), own = taskOf(), over = new AbortController();
    delete own.worktree;
    await environments.ready(own, signal(), () => {});
    over.abort(new Error('stopped'));
    await expect(environments.ready(taskOf(), over.signal, () => {})).rejects.toThrow('stopped');
    expect(ran).toEqual([]);
  });

  it.each(['setup', 'services'] as const)('revalidates saved %s with the same single-command rules before running it', async kind => {
    const environments = make(environment({ [kind]: ['first; second'] }));
    await expect(environments.ready(taskOf(), signal(), () => {})).rejects.toThrow(PrepareError);
    expect(ran).toEqual([]);
  });

  it('checks a saved command again before it starts', async () => {
    const environments = make(environment({ setup: ['Remove-Item -Recurse -Force C:\\'] }));
    await expect(environments.ready(taskOf(), signal(), () => {})).rejects.toThrow(PrepareError);
    expect(ran).toEqual([]);
  });
});

describe('in Fleet', () => {
  let base: string, root: string, data: string, service: FleetService, requests: number;
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const open = () => new FleetService({ directory: data, userData: data, secrets: { read: vi.fn(), store: vi.fn(), forget: vi.fn() } });
  const task = (id: string) => service.snapshot().tasks.find(item => item.id === id)!;
  const create = () => service.createTask({ goal: 'Check the notes', provider: 'lmstudio', model: 'local', workspace: root, separate: true });
  const yes = async () => true;
  /** The stand-in model asks for one command, and finishes once it has seen the result. */
  let command = '';
  beforeEach(async () => {
    base = await realpath(await mkdtemp(join(tmpdir(), 'orbit-environment-')));
    root = join(base, 'project');
    data = join(base, 'data');
    await mkdir(root);
    await mkdir(data);
    git('init', '--quiet', '--initial-branch=main');
    git('config', 'user.name', 'Orcaonmars');
    git('config', 'user.email', '338427511+orcaonmars@users.noreply.github.com');
    await writeFile(join(root, 'notes.md'), 'first\n');
    git('add', '-A');
    git('commit', '--quiet', '-m', 'Start');
    requests = 0;
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      requests++;
      const call = !command || String(init.body).includes('Command completed') ? { name: 'finish', arguments: JSON.stringify({ summary: 'Ready.' }) } : { name: 'run_command', arguments: JSON.stringify({ command }) };
      return new Response('data: ' + JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call-' + requests, function: call }] } }] }) + '\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
    });
    service = open();
    await service.start();
  });
  afterEach(async () => {
    command = '';
    await service.dispose();
    vi.unstubAllGlobals();
    await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it('saves a project’s settings for the next start, asks only about commands and forgets empty ones', async () => {
    const confirm = vi.fn(yes), saved = environment({ variables: { MODE: 'test' } });
    expect(await service.environment(root)).toEqual(environment());
    expect(await service.saveEnvironment(root, saved, confirm)).toEqual(saved);
    expect(confirm).not.toHaveBeenCalled();
    await service.dispose();
    service = open();
    await service.start();
    expect(await service.environment(root)).toEqual(saved);
    await service.saveEnvironment(root, environment(), confirm);
    expect(JSON.parse(await readFile(join(data, 'fleet', 'environments.json'), 'utf8'))).toEqual({});
    await expect(service.saveEnvironment('', saved, confirm)).rejects.toThrow('Choose the project folder');
  });

  it.runIf(process.platform === 'win32')('saves commands only after a yes, and names them in what the run can touch', async () => {
    const wanted = environment({ setup: ['npm.cmd ci'], services: ['npm.cmd run dev'] });
    expect(await service.saveEnvironment(root, wanted, async () => false)).toBeUndefined();
    expect(await service.environment(root)).toEqual(environment());
    await service.saveEnvironment(root, wanted, yes);
    const request = { kind: 'task' as const, provider: 'lmstudio' as const, model: 'local', workspace: root };
    expect(service.access({ ...request, separate: true }).starts).toEqual(['npm.cmd ci', 'npm.cmd run dev']);
    expect(service.access(request).starts).toBeUndefined();
    expect(service.access({ kind: 'agent', name: 'Gemini CLI', workspace: root }).starts).toHaveLength(2);
  });

  it.runIf(process.platform === 'win32')('gives a worker the owner’s note with a no', async () => {
    command = 'npm.cmd run missing';
    const { id } = await create();
    await vi.waitFor(() => expect(task(id).approval?.kind).toBe('run_command'), { timeout: 45_000, interval: 100 });
    const sent: string[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      sent.push(String(init.body));
      const call = { name: 'finish', arguments: JSON.stringify({ summary: 'Ready.' }) };
      return new Response('data: ' + JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'last', function: call }] } }] }) + '\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
    });
    service.approve(id, task(id).approval!.id, false, ' Read the notes instead. ');
    await vi.waitFor(() => expect(sent.length).toBeGreaterThan(0), { timeout: 45_000, interval: 100 });
    expect(sent[0]).toContain('The owner declined this step and wrote: Read the notes instead.');
  }, 90_000);

  it.runIf(process.platform === 'win32')('sends nothing to a model when the setup fails', async () => {
    await service.saveEnvironment(root, environment({ setup: ['node missing-file.js'] }), yes);
    const { id } = await create();
    await vi.waitFor(() => expect(task(id).status).toBe('needs-attention'), { timeout: 45_000, interval: 100 });
    expect(task(id).error).toContain('Nothing was sent to a model');
    expect(task(id).environment).toMatchObject({ setup: 'failed', output: expect.stringContaining('missing-file.js') });
    expect(requests).toBe(0);
  }, 90_000);

  it.runIf(process.platform === 'win32')('gives two tasks separate ports, data folders and services, and stops the services with each task', async () => {
    // One program is the setup, the service and the command, so each can be told apart by what it leaves.
    await writeFile(join(root, 'tool.cjs'), `const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const { PORT, API_PORT, STORE, ORBIT_DATA } = process.env, [, , mode] = process.argv;
if (mode === 'setup') fs.appendFileSync(STORE, 'setup ' + PORT + '\\n');
if (mode === 'serve') http.createServer((_, reply) => reply.end(ORBIT_DATA)).listen(Number(API_PORT), '127.0.0.1');
if (mode === 'ask') (async () => { for (let left = 50; ; left--) try { const data = await (await fetch('http://127.0.0.1:' + API_PORT)).text();
  fs.appendFileSync(STORE, 'asked ' + API_PORT + ' ' + (data === ORBIT_DATA) + '\\n'); return; } catch (error) { if (!left) throw error; await new Promise(done => setTimeout(done, 200)); } })();
`);
    git('add', '-A');
    git('commit', '--quiet', '-m', 'Add the tool');
    await service.saveEnvironment(root, environment({ setup: ['node tool.cjs setup'], variables: { API_PORT: '{port+1}', STORE: '{data}/store.txt' }, services: ['node tool.cjs serve'] }), yes);
    command = 'node tool.cjs ask';
    const ids = [(await create()).id, (await create()).id];
    await vi.waitFor(() => { for (const id of ids) expect(task(id).approval?.kind).toBe('run_command'); }, { timeout: 80_000, interval: 200 });
    for (const id of ids) expect(task(id).environment).toMatchObject({ setup: 'done', services: [{ state: 'running' }] });
    const { Workspace } = await import('../src/main/workspace'), { sandboxData } = await import('../src/main/sandbox');
    const stores = await Promise.all(ids.map(async id => join(sandboxData(data, (await Workspace.open(task(id).workspace!)).id), 'store.txt')));
    expect(new Set(stores).size).toBe(2);
    for (const id of ids) service.approve(id, task(id).approval!.id, true);
    await vi.waitFor(() => { for (const id of ids) expect(task(id).status, JSON.stringify(task(id))).toBe('done'); }, { timeout: 80_000, interval: 200 });
    const lines = await Promise.all(stores.map(async store => (await readFile(store, 'utf8')).trim().split('\n')));
    const ports = lines.map(([setup]) => Number(setup.split(' ')[1]));
    expect(new Set(ports).size).toBe(2);
    lines.forEach((list, index) => expect(list).toEqual(['setup ' + ports[index], 'asked ' + (ports[index] + 1) + ' true']));
    const { portFree } = await import('../src/main/fleet/runtime');
    await vi.waitFor(async () => { for (const port of ports) expect(await portFree(port + 1)).toBe(true); }, { timeout: 20_000, interval: 200 });
    for (const id of ids) expect(task(id).environment).toEqual({ setup: 'done' });
    // The data goes with the copy.
    await service.finishCopy(ids[0], 'discard');
    await vi.waitFor(() => expect(existsSync(stores[0])).toBe(false), { timeout: 20_000 });
    expect(existsSync(stores[1])).toBe(true);
  }, 240_000);
});
