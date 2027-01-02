import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DeskClient } from '../src/main/bridge/client';
import { PhoneHost, type HostDeps } from '../src/main/bridge/host';
import { generateKeyPair } from '../src/main/bridge/noise';
import { decodeQr, type FleetTaskView } from '../src/main/bridge/protocol';
import { defaultBridgeConfig, DeskBridge } from '../src/main/bridge/server';
import { codexArgs, listAgents } from '../src/main/fleet/agents';
import { codexCall, codexScript, diffParts, shellWords } from '../src/main/fleet/codex';
import { cliTestHooks } from '../src/main/installed-cli';
import { alive, base, ended, fleet, install, log, logged, root, task, until, waits } from './fixtures/agent-harness';

vi.mock('electron', () => ({ safeStorage: {} }));
const name = 'Codex (your install)';
beforeEach(() => { cliTestHooks.codexAppLocation = async () => undefined; });
afterEach(() => { delete cliTestHooks.codexAppLocation; });

async function start(mode: string, input: Record<string, unknown> = {}) {
  await install('codex', 'test/fixtures/codex-cli.mjs', mode, log);
  return fleet.createTask({ goal: 'Tidy the notes', agent: 'codex-app', workspace: root, separate: true, ...input });
}
async function clear() {
  fleet.control(task().id, 'remove');
  await until(() => expect(fleet.snapshot().tasks).toEqual([]));
}
const answers = async () => await logged('answer') as Record<string, unknown>[];
const sent = async (method: string) => {
  const methods = await logged('method') as string[], params = await logged('params') as Record<string, unknown>[];
  return params.filter((_, index) => methods[index] === method);
};

describe('a task for the owner’s own codex program', () => {
  it('starts its App Server in the copy so that a person is asked, with no key', async () => {
    for (const key of ['OPENAI_API_KEY', 'CODEX_API_KEY', 'CODEX_ACCESS_TOKEN']) vi.stubEnv(key, 'not-a-key');
    vi.stubEnv('CODEX_HOME', join(base, 'elsewhere'));
    await start('plain');
    await ended('done');
    expect(task()).toMatchObject({ model: name, turns: [{ text: 'I looked at the notes.' }], agent: { id: 'codex-app', changed: { paths: ['made.md'] } } });
    const [args] = await logged('args') as string[][], [env] = await logged('env') as string[][], [cwd] = await logged('cwd') as string[];
    expect(args.slice(0, codexArgs.length)).toEqual(codexArgs);
    // The copy counts as untrusted, so the project's own Codex rules can't allow a command.
    expect(args.slice(codexArgs.length)).toEqual(['-c', `projects={${JSON.stringify(cwd)}={trust_level="untrusted"}}`]);
    expect(args.join(' ')).not.toMatch(/danger|bypass|never/i);
    for (const key of ['OPENAI_API_KEY', 'CODEX_API_KEY', 'CODEX_ACCESS_TOKEN']) expect(env).not.toContain(key);
    expect(env).toContain('CODEX_HOME');
    expect(await sent('thread/start')).toEqual([{ cwd, approvalPolicy: 'untrusted', approvalsReviewer: 'user', sandbox: 'read-only', ephemeral: true }]);
    expect(await sent('turn/start')).toMatchObject([{ approvalPolicy: 'untrusted', approvalsReviewer: 'user', sandboxPolicy: { type: 'workspaceWrite', networkAccess: false } }]);
    // Pagoda asks for no account.
    expect(await logged('method')).toEqual(['initialize', 'initialized', 'thread/start', 'turn/start']);
  });

  it('waits for the owner, and passes on only this one answer', async () => {
    const { id } = await start('command');
    await waits();
    expect(task().approval).toMatchObject({ kind: 'agent', summary: name + ' wants to run a command', ask: { command: 'npm test' } });
    expect(task().approval!.detail).toContain('Run the tests');
    fleet.approve(id, task().approval!.id, true);
    await ended('done');
    expect(await answers()).toEqual([{ decision: 'accept' }]);
    expect(task().agent).toMatchObject({ changed: { paths: ['ran.md'] }, notes: [{ title: 'npm test', answer: 'approved' }] });
    await clear();
    await start('command');
    await waits();
    fleet.approve(task().id, task().approval!.id, false);
    await ended('done');
    expect((await answers())[1]).toEqual({ decision: 'decline' });
    expect(task().agent!.changed!.count).toBe(0);
  });

  it('shows every part of an edit, and lets the task’s own rules allow it', async () => {
    await start('edit');
    await waits();
    expect(task().approval!.ask!.changes).toEqual([{ path: 'notes.md', before: 'notes\n', after: 'words\n' }, { path: 'new.md', before: null, after: 'new\n' }]);
    await clear();
    await start('edit', { autonomy: 'auto', confirmedWorkspace: root });
    await ended('done');
    expect(task().agent).toMatchObject({ changed: { paths: ['new.md', 'notes.md'] }, notes: [{ title: 'Change notes.md, new.md', answer: 'rule' }] });
  });

  it('refuses what Pagoda can’t judge or doesn’t allow, and says why', async () => {
    await start('refused', { autonomy: 'auto', confirmedWorkspace: root });
    await ended('done');
    const all = await answers();
    expect(all.slice(0, 7)).toEqual(Array.from({ length: 7 }, () => ({ decision: 'decline' })));
    expect(await logged('rights')).toEqual([{ permissions: {}, scope: 'turn' }]);
    expect(await logged('server')).toEqual([{ action: 'decline', content: null, _meta: null }]);
    expect(await logged('other')).toEqual([{ decision: 'decline' }]);
    expect(await logged('input')).toEqual([{ error: -32601 }]);
    expect(task().agent!.notes).toHaveLength(9);
    expect(task().agent!.notes!.every(note => note.answer === 'refused' && note.reason)).toBe(true);
    expect(task().agent!.changed!.count).toBe(0);
  });

  it('takes a question back when Codex no longer waits for it', async () => {
    await start('withdraw');
    await waits();
    await ended('done');
    expect(task().approval).toBeUndefined();
    expect(await answers()).toEqual([]);
  });

  it('interrupts and ends the whole tree on Stop, and keeps the copy after a crash', async () => {
    const { id } = await start('hang');
    await until(() => expect(task().agent!.latest).toBe('Waiting'));
    const [pid] = await logged('start') as number[], [helper] = await logged('helper') as number[];
    fleet.control(id, 'stop');
    await until(() => expect([alive(pid), alive(helper)]).toEqual([false, false]));
    expect(await sent('turn/interrupt')).toEqual([{ threadId: 'thread-1', turnId: 'turn-1' }]);
    expect(task()).toMatchObject({ status: 'stopped' });
    await clear();
    await start('crash');
    await ended('needs-attention');
    expect(task()).toMatchObject({ error: name + ' stopped unexpectedly. Its copy is kept.', agent: { changed: { paths: ['half.md'] } } });
    const last = (await logged('helper')).at(-1) as number;
    await until(() => expect(alive(last)).toBe(false));
  });

  it.each([
    ['signed-out', 'needs you to sign in', 0], ['old', 'Update Codex', 0], ['pinned', 'can’t ask Pagoda before each step', 0],
    ['free', 'did not start in the mode that asks you first', 1], ['auto', 'did not start in the mode that asks you first', 1],
    ['limit', 'reached the limit of your plan', 1], ['error', 'reported an error', 1],
  ])('ends plainly when it can’t be used (%s)', async (mode, message, starts) => {
    await start(mode);
    await ended('needs-attention');
    expect(task().error).toContain(message);
    expect(await logged('start')).toHaveLength(starts);
    if (mode === 'free' || mode === 'auto') expect(await sent('turn/start')).toEqual([]);
    expect(JSON.stringify(task())).not.toContain('secret text');
  });

  it('falls back to the existing read-only provider only when the subcommand is missing', async () => {
    await start('exec-only');
    await ended('done');
    expect(task()).toMatchObject({ provider: 'codex', model: 'default', autonomy: 'review' });
    expect(task().worktree).toBeDefined();
    expect(task().agent).toBeUndefined();
    expect(await logged('exec')).toEqual([expect.arrayContaining(['--ignore-user-config', '--sandbox', 'read-only', 'features.shell_tool=false'])]);
    expect(await logged('start')).toEqual([]);
    await clear();
    await start('broken-help');
    await ended('done');
    expect(await sent('turn/start')).toHaveLength(1);
    expect(await logged('exec')).toHaveLength(1);
  });

  it('keeps unconfirmed guidance and the same copy for an explicit resume after a crash', async () => {
    const { id } = await start('steer-crash');
    await until(() => expect(task().agent!.latest).toBe('Working'));
    const copy = task().worktree;
    fleet.steer(id, 'Keep the headings.');
    await ended('needs-attention');
    expect(task()).toMatchObject({ guidance: ['Keep the headings.'], agent: { changed: { paths: ['partial.md'] } } });
    expect(await logged('exec')).toEqual([]);
    await install('codex', 'test/fixtures/codex-cli.mjs', 'plain', log);
    fleet.control(id, 'resume');
    await ended('done');
    expect(task().worktree).toEqual(copy);
    expect(task().steered).toEqual(['Keep the headings.']);
    expect(JSON.stringify((await sent('turn/start'))[1])).toContain('Keep the headings.');
  });

  it('does not apply an answer for a different turn or silently repeat an uncertain request', async () => {
    const { id } = await start('steer-wrong');
    await until(() => expect(task().agent!.latest).toBe('Working'));
    fleet.steer(id, 'Keep the headings.');
    await ended('needs-attention');
    expect(task().guidance).toEqual(['Keep the headings.']);
    expect(task().error).toContain('did not confirm guidance');
    expect(await sent('turn/start')).toHaveLength(1);
    expect(await logged('exec')).toEqual([]);
  });

  it('interrupts the running turn while its guidance is still unconfirmed', async () => {
    const { id } = await start('steer-hold');
    await until(() => expect(task().agent!.latest).toBe('Working'));
    fleet.steer(id, 'Check the links.');
    await until(async () => expect(await sent('turn/steer')).toHaveLength(1));
    fleet.control(id, 'stop');
    await until(async () => expect(await sent('turn/interrupt')).toEqual([{ threadId: 'thread-1', turnId: 'turn-1' }]));
    expect(task()).toMatchObject({ status: 'stopped', guidance: ['Check the links.'] });
    expect(await sent('turn/start')).toHaveLength(1);
  });

  it('reads a turn that ends at once, and passes guidance on in the same session', async () => {
    await start('quick');
    await ended('done');
    expect(task().turns.at(-1)!.text).toBe('Quick.');
    await clear();
    const { id } = await start('twice');
    await until(() => expect(task().agent!.latest).toBe('First.'));
    fleet.steer(id, 'Keep the headings.');
    await ended('done');
    expect(JSON.stringify((await sent('turn/start')).at(-1))).toContain('Keep the headings.');
    expect(await sent('turn/steer')).toHaveLength(1);
    expect(await sent('thread/start')).toHaveLength(2);
    expect(task().turns.at(-1)!.text).toBe('First.\n\nSecond.');
  });
});

describe('from a paired phone', () => {
  let bridge: DeskBridge, phone: DeskClient;
  beforeEach(async () => {
    const host = new PhoneHost({ name: () => 'Desktop', version: () => '1', allows: path => bridge.allows(path),
      fleet: { tasks: () => fleet.snapshot().tasks, steer: (id, text) => fleet.steer(id, text), control: (id, action) => fleet.control(id, action), decide: (id, approval, yes) => fleet.answerAgent(id, approval, yes) } } as HostDeps);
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

  it('steers a live turn from the phone and PC in order without approving a step or starting another turn', async () => {
    const { id } = await start('steer-live');
    await until(() => expect(task().agent!.latest).toBe('Working'));
    await phone.request('fleet.steer', { task: id, text: 'Keep the headings.' });
    await waits();
    fleet.steer(id, 'Check the links.');
    expect(task().guidance).toEqual(['Keep the headings.', 'Check the links.']);
    expect(await sent('turn/steer')).toHaveLength(1);
    expect(await answers()).toEqual([]);
    fleet.approve(id, task().approval!.id, false);
    await ended('done');
    expect(await answers()).toEqual([{ decision: 'decline' }]);
    expect(await sent('turn/steer')).toEqual(['Keep the headings.', 'Check the links.'].map(text => ({
      threadId: 'thread-1', expectedTurnId: 'turn-1', input: [{ type: 'text', text: expect.stringContaining(text), text_elements: [] }],
    })));
    expect(JSON.stringify((await sent('turn/steer'))[1])).not.toContain('Keep the headings.');
    expect(task().steered).toEqual(['Keep the headings.', 'Check the links.']);
    expect(task().guidance).toBeUndefined();
    expect(await sent('turn/start')).toHaveLength(1);
    expect(task().turns.at(-1)!.text).toContain('Updated.');
  });

  it('answers a command with a second yes, and turns an edit down', async () => {
    const { id } = await start('command');
    await waits();
    const [view] = await phone.request<FleetTaskView[]>('fleet.list');
    expect(view).toMatchObject({ model: name, approval: { step: { kind: 'run_command', command: 'npm test' } } });
    const answer = { task: id, approval: view.approval!.id, approve: true };
    await expect(phone.request('fleet.decide', answer)).rejects.toThrow('second time');
    await phone.request('fleet.decide', { ...answer, confirmRisk: true });
    await ended('done');
    expect(await answers()).toEqual([{ decision: 'accept' }]);
    await clear();
    const edit = await start('edit');
    await waits();
    const [next] = await phone.request<FleetTaskView[]>('fleet.list');
    await phone.request('fleet.decide', { task: edit.id, approval: next.approval!.id, approve: false });
    await ended('done');
    expect((await answers())[1]).toEqual({ decision: 'decline' });
  });
});

describe('reading what Codex sends', () => {
  const powershell = '"C:\\\\WINDOWS\\\\System32\\\\WindowsPowerShell\\\\v1.0\\\\powershell.exe"';
  beforeEach(() => { vi.stubEnv('SystemRoot', 'C:\\WINDOWS'); vi.stubEnv('ProgramFiles', 'C:\\Program Files'); });

  it('shows the command inside the system’s own shell, and any other line as it is', () => {
    // Both lines are from codex-cli 0.180.0 on Windows.
    expect(codexScript(powershell + " -Command 'Get-Content notes.md'", true)).toBe('Get-Content notes.md');
    expect(codexScript(powershell + ' -Command "Set-Content -Path made.txt -Value \\"it\'s "\'$PWD"\'', true)).toBe('Set-Content -Path made.txt -Value "it\'s $PWD"');
    expect(codexScript('"C:\\\\Program Files\\\\PowerShell\\\\7\\\\pwsh.exe" -NoProfile -Command dir', true)).toBe('dir');
    expect(codexScript("/bin/bash -lc 'npm test'", false)).toBe('npm test');
    for (const line of ['"C:\\\\copy\\\\powershell.exe" -Command dir', powershell + ' -File x.ps1', powershell + ' -EncodedCommand AAAA', powershell + ' -Command "open', 'powershell.exe -Command dir',
      '"C:\\\\WINDOWS\\\\System32\\\\..\\\\copy\\\\cmd.exe" /c dir']) expect(codexScript(line, true)).toBe(line);
    for (const line of ['/tmp/bash -lc dir', '/bin/bash script.sh', './bash -c dir', '/usr/bin/../../tmp/sh -c dir']) expect(codexScript(line, false)).toBe(line);
    expect(shellWords("a 'b c' \"d\\\"e\" f\\ g ''")).toEqual(['a', 'b c', 'd"e', 'f g', '']);
  });

  it('reads the parts of a diff, and nothing that isn’t one', () => {
    expect(diffParts("@@ -1,3 +1,3 @@\n one\n-two\n+TWO it's\n three\n")).toEqual([{ before: 'one\ntwo\nthree\n', after: "one\nTWO it's\nthree\n" }]);
    expect(diffParts('@@ -1 +1 @@\n-a\n+b\n\\ No newline at end of file\n@@ -9 +9 @@\n-c\n+d\n')).toHaveLength(2);
    for (const diff of ['', 'text', '@@ -1 +1 @@\nxyz']) expect(diffParts(diff)).toBeUndefined();
  });

  it('names files that are deleted or moved, and the place a command connects to', async () => {
    const method = 'item/fileChange/requestApproval', path = join(root, 'notes.md');
    const call = (...changes: unknown[]) => codexCall(root, method, {}, { changes });
    expect(await call({ path, kind: { type: 'delete' }, diff: 'notes\n' })).toMatchObject({ kind: 'delete', title: 'Delete or change notes.md', locations: [{ path }] });
    expect(await call({ path, kind: { type: 'update', move_path: join(root, 'b.md') }, diff: '' })).toMatchObject({ kind: 'move', locations: [{ path }, { path: join(root, 'b.md') }] });
    // A new file over one that is there shows what would be lost.
    expect(await call({ path, kind: { type: 'add' }, diff: 'x' })).toMatchObject({ content: [{ oldText: 'notes\n', newText: 'x' }] });
    expect(await call({ path, kind: { type: 'swap' }, diff: '' })).toBeUndefined();
    expect(await codexCall(root, method, {}, undefined)).toBeUndefined();
    expect(await codexCall(root, 'item/commandExecution/requestApproval', { command: 'x', networkApprovalContext: { host: 'example.com', protocol: 'https' } })).toMatchObject({ kind: 'fetch', title: 'Connect to example.com' });
  });
});

it('finds Codex like the other agents, and names its sign-in file nowhere', async () => {
  await install('codex', 'test/fixtures/codex-cli.mjs', 'plain', log);
  expect((await listAgents([])).find(agent => agent.id === 'codex-app')).toMatchObject({ name, found: true, command: expect.stringContaining('codex app-server') });
  const files = (await readdir('src', { recursive: true })).filter(file => /\.tsx?$/.test(file));
  for (const file of files) expect(await readFile(join('src', file), 'utf8'), file).not.toMatch(/['"`/\\]auth\.json|account\/(?:read|login)|chatgptAuthTokens/);
});
