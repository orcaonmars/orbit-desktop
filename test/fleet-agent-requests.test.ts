import { existsSync } from 'node:fs';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DeskClient } from '../src/main/bridge/client';
import { PhoneHost, type HostDeps } from '../src/main/bridge/host';
import { generateKeyPair } from '../src/main/bridge/noise';
import { decodeQr, parseRequest, type FleetTaskView } from '../src/main/bridge/protocol';
import { defaultBridgeConfig, DeskBridge } from '../src/main/bridge/server';
import { setNeverRun } from '../src/main/danger';
import { findProgram, npmShim, splitCommand } from '../src/main/fleet/agents';
import { fleetAccess } from '../src/main/fleet/run-access';
import { base, data, ended, entries, fleet, git, logged, restart, root, start, task, until, waits } from './fixtures/agent-harness';

vi.mock('electron', () => ({ safeStorage: {} }));

describe('permission requests', () => {
  it('waits for the owner, takes one answer and allows only that one request', async () => {
    const { id } = await start('command');
    await waits();
    const { approval } = task();
    expect(task().status).toBe('needs-attention');
    expect(approval).toMatchObject({ kind: 'agent', summary: 'Test agent wants to run a command', detail: 'npm test' });
    await expect(fleet.finishCopy(id, 'keep')).rejects.toThrow('Pause or stop');
    expect(() => fleet.approve(id, 'older', true)).toThrow('Nothing is waiting');
    fleet.approve(id, approval!.id, true);
    expect(() => fleet.approve(id, approval!.id, true)).toThrow('Nothing is waiting');
    await ended('done');
    expect(await logged('outcome')).toEqual([{ outcome: 'selected', optionId: 'once' }]);
    expect(task().agent).toMatchObject({ changed: { paths: ['ran.md'] }, notes: [{ title: 'npm test', answer: 'approved' }] });
  });

  it('declines, and answers as cancelled when the task is stopped', async () => {
    const { id } = await start('command');
    await waits();
    fleet.approve(id, task().approval!.id, false);
    await ended('done');
    expect(await logged('outcome')).toEqual([{ outcome: 'selected', optionId: 'no' }]);
    fleet.control(id, 'remove');
    await until(() => expect(fleet.snapshot().tasks).toEqual([]));
    await start('command');
    await waits();
    fleet.control(task().id, 'stop');
    await until(async () => expect(await logged('outcome')).toHaveLength(2));
    expect((await logged('outcome'))[1]).toEqual({ outcome: 'cancelled' });
    expect(task().approval).toBeUndefined();
  });

  it('passes a note with a no on to the agent', async () => {
    const { id } = await start('command');
    await waits();
    const first = task().approval!.id;
    fleet.approve(id, first, false, 'Use the other script.');
    // The stand-in asks the same again in its next turn, which is a new request.
    await until(() => expect(task().approval && task().approval!.id !== first).toBe(true));
    expect(await logged('outcome')).toEqual([{ outcome: 'selected', optionId: 'no' }]);
    expect((await logged('prompt'))[1]).toContain('Use the other script.');
    expect(task().steered).toEqual(['Use the other script.']);
  });

  it('refuses never-run commands, other places, secret files, hidden text and unknown requests without asking', async () => {
    await start('refused', { autonomy: 'auto', confirmedWorkspace: root });
    await ended('done');
    const outcomes = await logged('outcome');
    expect(outcomes).toHaveLength(11);
    expect(outcomes.filter(item => (item as { optionId?: string }).optionId === 'once' || (item as { optionId?: string }).optionId === 'always')).toEqual([]);
    expect(task().agent!.notes!.every(note => note.answer === 'refused' && note.reason)).toBe(true);
    expect((await logged('method'))).toEqual([expect.objectContaining({ code: -32601 }), expect.objectContaining({ code: -32601 })]);
  });

  it('checks the never-run list again when a person says yes', async () => {
    const { id } = await start('command');
    await waits();
    setNeverRun({ patterns: ['npm test'], off: [] });
    expect(() => fleet.approve(id, task().approval!.id, true)).toThrow('never runs this');
    await ended('done');
    expect(await logged('outcome')).toEqual([{ outcome: 'selected', optionId: 'no' }]);
  });

  it('allows an ordinary edit in the copy only when the task edits by itself', async () => {
    await start('edit');
    await waits();
    expect(task().approval).toMatchObject({ summary: 'Test agent wants to change files', ask: { paths: ['made.md'] } });
    fleet.control(task().id, 'remove');
    await until(() => expect(fleet.snapshot().tasks).toEqual([]));
    await start('edit', { autonomy: 'auto', confirmedWorkspace: root });
    await ended('done');
    expect(task().agent!.notes).toMatchObject([{ answer: 'rule' }]);
  });

  it('takes a request back when the agent does, and bounds how many wait', async () => {
    await start('withdraw');
    await waits();
    await ended('done');
    expect(await logged('outcome')).toEqual([expect.objectContaining({ code: -32800 })]);
    fleet.control(task().id, 'remove');
    await until(() => expect(fleet.snapshot().tasks).toEqual([]));
    const { id } = await start('many');
    // Eight wait and the other four are refused. An answer before the last one arrives would free a place for it.
    const refused = async () => (await logged('outcome')).filter(item => (item as { code?: number }).code === -32603);
    await until(async () => expect(await refused()).toHaveLength(4));
    for (let count = 0; count < 8; count++) {
      await waits();
      fleet.approve(id, task().approval!.id, false);
    }
    await ended('done');
    expect(await refused()).toHaveLength(4);
    expect(await logged('outcome')).toHaveLength(13);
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
    const offer = decodeQr(bridge.createOffer().qr);
    phone = new DeskClient({ host: '127.0.0.1', port: bridge.port!, deskKey: offer.key, identity: generateKeyPair(), pair: { id: offer.pairing, code: offer.code } });
    await phone.connect();
    expect(await phone.request('hello', { protocol: 1 })).toMatchObject({ fleetDecide: true });
  });
  afterEach(async () => { phone.close(); await bridge.close(); });
  const list = () => phone.request<FleetTaskView[]>('fleet.list');

  it('approves a whole command after a second confirmation, once, and only in a shared folder', async () => {
    const { id } = await start('command');
    await waits();
    const approval = task().approval!.id, answer = { task: id, approval, approve: true };
    expect(await list()).toEqual([]);
    await expect(phone.request('fleet.decide', { ...answer, confirmRisk: true })).rejects.toThrow('not shared');
    await bridge.addFolder(root, 'project', '1:1');
    const [view] = await list();
    expect(view).toMatchObject({ provider: 'agent', model: 'Test agent', approval: { id: approval, step: { kind: 'run_command', command: 'npm test', risks: [expect.stringContaining('outside Pagoda’s command sandbox')] } } });
    await expect(phone.request('fleet.decide', answer)).rejects.toThrow('second time');
    await expect(phone.request('fleet.decide', { ...answer, approval: 'older' })).rejects.toThrow('no longer pending');
    await phone.request('fleet.decide', { ...answer, confirmRisk: true });
    await expect(phone.request('fleet.decide', { ...answer, confirmRisk: true })).rejects.toThrow('no longer pending');
    await ended('done');
    expect(await logged('outcome')).toEqual([{ outcome: 'selected', optionId: 'once' }]);
  });

  it('shows an edit as a diff and can decline it', async () => {
    const { id } = await start('edit');
    await waits();
    await bridge.addFolder(root, 'project', '1:1');
    const [view] = await list();
    expect(view.approval!.step!.diff).toContain('+made');
    expect(JSON.stringify(view)).not.toContain(JSON.stringify(base).slice(1, -1));
    await phone.request('fleet.decide', { task: id, approval: view.approval!.id, approve: false });
    await ended('done');
    expect(task().agent!.changed!.count).toBe(0);
  });

  it('accepts one strict request shape', () => {
    const request = (extra: object) => parseRequest(Buffer.from(JSON.stringify({ id: 1, type: 'fleet.decide', task: 't', approval: 'a', approve: true, ...extra })));
    expect(request({ confirmRisk: true })).toMatchObject({ approve: true, confirmRisk: true });
    for (const extra of [{ approve: 'yes' }, { confirmRisk: 1 }, { approval: '../a' }, { always: true }]) expect(() => request(extra)).toThrow();
  });
});

describe('choosing an agent', () => {
  it('needs a separate copy, and an explicit yes under a spending cap', async () => {
    await expect(start('plain', { separate: false })).rejects.toThrow('separate copy');
    await expect(start('plain', { workspace: undefined })).rejects.toThrow('separate copy');
    await expect(start('plain', { browse: 'allow' })).rejects.toThrow('web pages');
    await expect(start('plain', { spendCapUsd: 1 })).rejects.toThrow('can’t cover this agent');
    expect(fleet.snapshot().tasks).toEqual([]);
    expect(await entries()).toEqual([]);
    await start('plain', { spendCapUsd: 1, agentBill: true });
    await ended('done');
    expect(task()).toMatchObject({ spendCapMicros: 1_000_000, agent: { ownBill: true } });
    // Another kind of start never becomes an agent, and an agent never becomes another kind of start.
    await expect(fleet.createTask({ goal: 'g', provider: 'agent', model: 'gemini' })).rejects.toThrow('Choose a provider');
    await expect(fleet.createSchedule({ goal: 'g', provider: 'openai', model: 'm', agent: 'gemini', repeat: 'daily', time: '09:00' })).rejects.toThrow('can’t start an agent');
  });

  it('refuses to save work after the agent moved the copy to another branch', async () => {
    const { id } = await start('plain');
    await ended('done');
    const { root: copy, branch } = task().worktree!;
    git(copy, 'switch', '--quiet', '-c', 'elsewhere');
    await expect(fleet.finishCopy(id, 'keep')).rejects.toThrow('no longer on its branch');
    expect(existsSync(copy)).toBe(true);
    git(copy, 'switch', '--quiet', branch);
    await expect(fleet.finishCopy(id, 'keep')).resolves.toMatchObject({ branch });
  });

  it('looks for programs without running them, and asks before it saves one', async () => {
    const bin = join(base, 'bin'), ran = join(base, 'ran');
    await mkdir(bin);
    const name = process.platform === 'win32' ? 'gemini.exe' : 'gemini';
    await writeFile(join(bin, name), '#!/bin/sh\ntouch "' + ran + '"\n');
    await chmod(join(bin, name), 0o755);
    vi.stubEnv('PATH', bin + delimiter + process.env.PATH);
    expect(await fleet.agents()).toMatchObject([{ id: 'claude-code', name: 'Claude Code (your install)' }, { id: 'claude-acp', key: true }, { id: 'codex-app', name: 'Codex (your install)' }, { id: 'gemini', name: 'Gemini CLI', command: 'gemini --acp', found: true }, { id: 'opencode', command: 'opencode acp' }, { id: 'copilot', command: 'copilot --acp --stdio' }]);
    expect(existsSync(ran)).toBe(false);
    const seen = vi.fn(async () => false);
    expect(await fleet.addAgent({ name: 'Mine', command: 'gemini --other "two words"' }, seen)).toHaveLength(6);
    expect(seen).toHaveBeenCalledWith(expect.objectContaining({ program: 'gemini', args: ['--other', 'two words'] }));
    for (const input of [{ name: '', command: 'gemini' }, { name: 'Mine', command: 'no-such-program-here' }, { name: 'Mine', command: 'gemini "open' }, { name: 'Mine', command: './gemini' }, { name: 'Mine', command: 'gemini\nother' }]) {
      await expect(fleet.addAgent(input, async () => true)).rejects.toThrow();
    }
    const [own] = (await fleet.addAgent({ name: 'Mine', command: 'gemini --other' }, async () => true)).slice(-1);
    await restart();
    expect((await fleet.agents()).at(-1)).toEqual({ ...own, own: true });
    expect(await fleet.removeAgent(own.id)).toHaveLength(6);
  });

  it('splits a command line and reads npm’s own start files without a shell', () => {
    expect(splitCommand('  "C:\\Program Files\\a b.exe"  --x \'y z\' "" ')).toEqual(['C:\\Program Files\\a b.exe', '--x', 'y z', '']);
    const head = '@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\n';
    const node = head + 'IF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  '
      + '--no-warnings=DEP0040 "%dp0%\\node_modules\\@google\\gemini-cli\\bundle\\gemini.js" %*\r\n';
    expect(npmShim(node)).toEqual({ target: 'node_modules\\@google\\gemini-cli\\bundle\\gemini.js', node: true, flags: ['--no-warnings=DEP0040'] });
    expect(npmShim(head + '"%dp0%\\node_modules\\opencode-ai\\bin\\opencode.exe"   %*\r\n')).toEqual({ target: 'node_modules\\opencode-ai\\bin\\opencode.exe', node: false, flags: [] });
    expect(npmShim(node.replace('@google\\gemini-cli', '..\\..'))).toBeUndefined();
    expect(npmShim('@echo off\r\npowershell -File "%~dp0\\run.ps1" %*\r\n')).toBeUndefined();
  });

  it.runIf(process.platform === 'win32')('starts an npm program on Windows through Node, not through its .cmd file', async () => {
    const bin = join(base, 'npm'), script = join(bin, 'node_modules', 'helper', 'cli.js');
    await mkdir(join(bin, 'node_modules', 'helper'), { recursive: true });
    await writeFile(script, '');
    await writeFile(join(bin, 'helper.cmd'), 'SET "_prog=node"\r\n"%_prog%"  "%dp0%\\node_modules\\helper\\cli.js" %*\r\n');
    vi.stubEnv('PATH', bin + delimiter + process.env.PATH);
    const found = await findProgram('helper');
    expect(found!.executable.toLowerCase()).toMatch(/node\.exe$/);
    expect(found!.args).toEqual([script]);
  });

  it('says before the start that Pagoda does not limit the agent and that a cap does not cover it', () => {
    const facts = fleetAccess({ kind: 'agent', name: 'Gemini CLI', spendCapUsd: 2 }, { userData: data, platform: process.platform, keys: [], browser: true, reader: true, full: true });
    expect(facts).toMatchObject({ agent: 'Gemini CLI', place: 'copy', edits: 'ask', cap: { micros: 2_000_000, held: false, open: ['Gemini CLI'], unpriced: ['Gemini CLI'] }, models: [{ model: 'Gemini CLI', billing: 'agent' }] });
  });
});
