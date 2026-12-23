import { existsSync } from 'node:fs';
import { chmod, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { delimiter, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DeskClient } from '../src/main/bridge/client';
import { PhoneHost, type HostDeps } from '../src/main/bridge/host';
import { generateKeyPair } from '../src/main/bridge/noise';
import { decodeQr, type FleetTaskView } from '../src/main/bridge/protocol';
import { defaultBridgeConfig, DeskBridge } from '../src/main/bridge/server';
import { claudeArgs } from '../src/main/fleet/agents';
import { claudeCall, recentEnough } from '../src/main/fleet/claude';
import { fleetAccess } from '../src/main/fleet/run-access';
import { sanitizeTask } from '../src/main/fleet/store';
import { alive, base, data, ended, fleet, log, logged, root, task, until, waits } from './fixtures/agent-harness';

vi.mock('electron', () => ({ safeStorage: {} }));
const name = 'Claude Code (your install)';

/** Puts a program on the PATH the way npm does, so Orbit finds it like the real one. */
async function install(program: string, fixture: string, ...first: string[]) {
  const bin = join(base, 'bin'), script = join(bin, 'node_modules', program, 'cli.js');
  await mkdir(join(bin, 'node_modules', program), { recursive: true });
  await writeFile(script, `process.argv.splice(2, 0, ...${JSON.stringify(first)}); void import(${JSON.stringify(pathToFileURL(resolve(fixture)).href)});\n`);
  await writeFile(join(bin, program + '.cmd'), `SET "_prog=node"\r\n"%_prog%"  "%dp0%\\node_modules\\${program}\\cli.js" %*\r\n`);
  if (process.platform !== 'win32') {
    await writeFile(join(bin, program), `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
    await chmod(join(bin, program), 0o755);
  }
  vi.stubEnv('PATH', bin + delimiter + process.env.PATH);
}
async function start(mode: string, input: Record<string, unknown> = {}) {
  await install('claude', 'test/fixtures/claude-cli.mjs', mode, log);
  return fleet.createTask({ goal: 'Tidy the notes', agent: 'claude-code', workspace: root, separate: true, ...input });
}
const answers = async () => await logged('answer') as { behavior: string; message?: string }[];

describe('a task for the owner’s own claude program', () => {
  it('starts it unmodified in the copy, with its documented flags and no key or token', async () => {
    for (const key of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN']) vi.stubEnv(key, 'not-a-key');
    vi.stubEnv('CLAUDE_CONFIG_DIR', join(base, 'elsewhere'));
    await start('plain');
    await ended('done');
    expect(task()).toMatchObject({ model: name, turns: [{ text: 'I looked at the notes.' }], agent: { id: 'claude-code', changed: { paths: ['made.md'] } } });
    const [args] = await logged('args') as string[][], [config] = await logged('configFile') as string[], [env] = await logged('env') as string[][];
    expect(args).toEqual([...claudeArgs, '--mcp-config', config, '--permission-prompt-tool', 'mcp__orbit__approve']);
    expect(args.join(' ')).toContain('--permission-mode default');
    expect(args.join(' ')).not.toMatch(/dangerously|bypass|Bearer/i);
    for (const key of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN']) expect(env).not.toContain(key);
    expect(env).toContain('CLAUDE_CONFIG_DIR');
    expect(await logged('auth')).toEqual([['auth', 'status']]);
    expect(existsSync(config)).toBe(false);
    expect(existsSync(join(base, 'elsewhere'))).toBe(false);
  });

  it('waits for the owner and allows one command, or tells it about the no', async () => {
    const { id } = await start('command');
    await waits();
    expect(task().approval).toMatchObject({ kind: 'agent', summary: name + ' wants to run a command', detail: expect.stringContaining('npm test'), ask: { command: 'npm test' } });
    expect(task().approval!.detail).toContain('Run the tests');
    fleet.approve(id, task().approval!.id, true);
    await ended('done');
    expect(await answers()).toEqual([{ behavior: 'allow' }]);
    expect(await logged('more')).toEqual([['content']]);
    expect(task().agent).toMatchObject({ changed: { paths: ['ran.md'] }, notes: [{ title: 'npm test', answer: 'approved' }] });
    fleet.control(id, 'remove');
    await until(() => expect(fleet.snapshot().tasks).toEqual([]));
    await start('command');
    await waits();
    fleet.approve(task().id, task().approval!.id, false);
    await ended('done');
    expect((await answers())[1]).toEqual({ behavior: 'deny', message: expect.stringContaining('declined') });
    expect(task().agent!.changed!.count).toBe(0);
  });

  it('shows what a file holds now next to the new text', async () => {
    await start('write');
    await waits();
    expect(task().approval!.ask!.changes).toEqual([{ path: 'notes.md', before: 'notes\n', after: 'new notes\n' }]);
    fleet.control(task().id, 'remove');
    await until(() => expect(fleet.snapshot().tasks).toEqual([]));
    await start('edit', { autonomy: 'auto', confirmedWorkspace: root });
    await ended('done');
    expect(task().agent).toMatchObject({ changed: { paths: ['notes.md'] }, notes: [{ title: 'Edit every match in notes.md', answer: 'rule' }] });
  });

  it('refuses blocked commands, other places, secret files and another way of asking, and says why', async () => {
    await start('refused', { autonomy: 'auto', confirmedWorkspace: root });
    await ended('done');
    const all = await answers();
    expect(all).toHaveLength(7);
    for (const answer of all) expect(answer).toEqual({ behavior: 'deny', message: expect.stringContaining('Orbit refused this: ') });
    expect(task().agent!.notes!.every(note => note.answer === 'refused' && note.reason)).toBe(true);
    expect(task().agent!.changed!.count).toBe(0);
  });

  it('answers only the program it started, and takes a request back', async () => {
    await start('server');
    await ended('done');
    expect(await logged('status')).toEqual([[200, 403, 403, 405, 202, 413]]);
    fleet.control(task().id, 'remove');
    await until(() => expect(fleet.snapshot().tasks).toEqual([]));
    await start('withdraw');
    await ended('done');
    expect(await logged('withdrawn')).toEqual([true]);
    expect(task().approval).toBeUndefined();
  });

  it('ends the whole tree on Stop, and keeps the copy after a crash', async () => {
    const { id } = await start('hang');
    await until(() => expect(task().agent!.latest).toBe('Waiting'));
    const [pid] = await logged('start') as number[], [helper] = await logged('helper') as number[];
    fleet.control(id, 'stop');
    await until(() => expect([alive(pid), alive(helper)]).toEqual([false, false]));
    expect(task()).toMatchObject({ status: 'stopped' });
    fleet.control(id, 'remove');
    await until(() => expect(fleet.snapshot().tasks).toEqual([]));
    await start('crash');
    await ended('needs-attention');
    expect(task()).toMatchObject({ error: name + ' stopped unexpectedly. Its copy is kept.', agent: { changed: { paths: ['half.md'] } } });
    const last = (await logged('helper')).at(-1) as number;
    await until(() => expect(alive(last)).toBe(false));
  });

  it.each([
    ['signed-out', 'needs you to sign in', 0], ['old', 'is too old for Orbit', 0], ['free', 'did not start in the mode that asks you first', 1],
    ['alone', 'did not start in the mode that asks you first', 1], ['error', 'reported an error', 1],
  ])('ends plainly when it can’t be used (%s)', async (mode, message, starts) => {
    await start(mode);
    await ended('needs-attention');
    expect(task().error).toContain(message);
    expect(await logged('start')).toHaveLength(starts);
    expect(JSON.stringify(task())).not.toContain('secret-account');
  });

  it('passes guidance on in the same session', async () => {
    const { id } = await start('twice');
    await until(() => expect(task().agent!.latest).toBe('First.'));
    fleet.steer(id, 'Keep the headings.');
    await ended('done');
    expect(await logged('start')).toHaveLength(1);
    expect((await logged('prompt'))[1]).toContain('Keep the headings.');
    expect(task().turns.at(-1)!.text).toBe('First.\n\nSecond.');
  });
});

describe('from a paired phone', () => {
  let bridge: DeskBridge, phone: DeskClient;
  beforeEach(async () => {
    const host = new PhoneHost({ name: () => 'Desktop', version: () => '1', allows: path => bridge.allows(path),
      fleet: { tasks: () => fleet.snapshot().tasks, control: (id, action) => fleet.control(id, action), decide: (id, approval, yes) => fleet.answerAgent(id, approval, yes) } } as HostDeps);
    bridge = new DeskBridge({ identity: generateKeyPair(), host, bind: '127.0.0.1', addresses: () => ['192.168.1.20'],
      config: { ...defaultBridgeConfig(), enabled: true, fleetAccess: true, port: 0 }, save: async () => undefined });
    await bridge.start();
    await bridge.addFolder(root, 'project', '1:1');
    const offer = decodeQr(bridge.createOffer().qr);
    phone = new DeskClient({ host: '127.0.0.1', port: bridge.port!, deskKey: offer.key, identity: generateKeyPair(), pair: { id: offer.pairing, code: offer.code } });
    await phone.connect();
    await phone.request('hello', { protocol: 1 });
  });
  afterEach(async () => { phone.close(); await bridge.close(); });

  it('answers a request, with a second yes for a command', async () => {
    const { id } = await start('command');
    await waits();
    const [view] = await phone.request<FleetTaskView[]>('fleet.list');
    expect(view).toMatchObject({ model: name, approval: { step: { kind: 'run_command', command: 'npm test' } } });
    const answer = { task: id, approval: view.approval!.id, approve: true };
    await expect(phone.request('fleet.decide', answer)).rejects.toThrow('second time');
    await phone.request('fleet.decide', { ...answer, confirmRisk: true });
    await ended('done');
    expect(await answers()).toEqual([{ behavior: 'allow' }]);
  });
});

describe('with the owner’s API key', () => {
  it('gives the adapter one Anthropic key and no other agent any', async () => {
    await install('claude-agent-acp', 'test/fixtures/acp-agent.mjs', 'plain', log);
    const create = () => fleet.createTask({ goal: 'g', agent: 'claude-acp', workspace: root, separate: true });
    await expect(create()).rejects.toThrow('needs an Anthropic key');
    await fleet.addKeys({ provider: 'anthropic', text: 'sk-ant-test-not-a-key' });
    await create();
    await ended('done');
    expect((await logged('env'))[0]).toContain('ANTHROPIC_API_KEY');
    expect(task().agent).toMatchObject({ id: 'claude-acp', key: true });
    expect(JSON.stringify(fleet.snapshot())).not.toContain('not-a-key');
    expect(fleet.snapshot().keys[0]).toMatchObject({ enabled: true });
    const saved = JSON.parse(await readFile(join(data, 'fleet', 'tasks', task().id + '.json'), 'utf8'));
    expect(sanitizeTask(saved)!.agent!.key).toBe(true);
    fleet.control(task().id, 'remove');
    await until(() => expect(fleet.snapshot().tasks).toEqual([]));
    await start('plain');
    await ended('done');
    expect((await logged('env'))[1]).not.toContain('ANTHROPIC_API_KEY');
  });

  it('says so before the start', () => {
    const facts = fleetAccess({ kind: 'agent', name: 'x', key: true }, { userData: data, platform: process.platform, keys: [], browser: true, reader: true, full: true });
    expect(facts).toMatchObject({ agent: 'x', agentKey: true });
  });
});

describe('what Orbit leaves alone', () => {
  it('has no code that names the program’s sign-in files, and reads its settings folder nowhere', async () => {
    const files = (await readdir('src', { recursive: true })).filter(file => /\.tsx?$/.test(file));
    const naming = async (pattern: RegExp) => (await Promise.all(files.map(async file => pattern.test(await readFile(join('src', file), 'utf8')) ? [file.replaceAll('\\', '/')] : []))).flat();
    expect(files.length).toBeGreaterThan(100);
    expect(await naming(/\.credentials\.json|\.claude\.json|Claude Code-credentials|CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_AUTH_TOKEN/)).toEqual([]);
    // Passed on as a place, never opened.
    expect(await naming(/CLAUDE_CONFIG_DIR/)).toEqual(['main/fleet/acp.ts']);
    for (const file of ['claude.ts', 'agents.ts', 'agent-run.ts', 'acp.ts', 'prompt-server.ts']) expect(await readFile(join('src/main/fleet', file), 'utf8')).not.toMatch(/['"`/\\]\.claude\b/);
  });

  it('knows the first version that works, and reads each tool', async () => {
    expect(['2.1.207 (Claude Code)', '2.1.300', '2.2.0', '3.0.0'].every(recentEnough)).toBe(true);
    expect(['2.1.206', '2.0.999', '1.9.999', 'claude', ''].some(recentEnough)).toBe(false);
    const call = (tool_name: string, input: unknown) => claudeCall(root, { tool_name, input });
    expect(await call('WebFetch', { url: 'https://example.com' })).toMatchObject({ kind: 'fetch', title: 'Open https://example.com' });
    expect(await call('Grep', { pattern: 'x', path: root })).toMatchObject({ kind: 'search', locations: [{ path: root }] });
    expect(await call('Write', { file_path: join(root, 'new.md'), content: 'x' })).toMatchObject({ kind: 'edit', content: [{ oldText: null, newText: 'x' }] });
    expect(await call('NewTool', { a: 1 })).toMatchObject({ kind: 'other', title: 'Use NewTool' });
    expect(await call('Write', { file_path: join(root, 'new.md') })).toBeUndefined();
    expect(await call('Bash', 'x')).toBeUndefined();
  });
});
