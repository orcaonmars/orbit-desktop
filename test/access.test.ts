import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accessOf, answerOffer, countEdit, editCounts, editFolders, offerAfter, rememberEdit, runsUnseen, stepPermission, withAccess, type Access, type EditCounts } from '../src/access';
import { decodeHistory, defaultData } from '../src/main/history-codec';
import { fullAccess, grants, remindOnce, respond, takeQueued, taskNotes } from '../src/main/index';
import { withTrust, type TrustLevel } from '../src/main/folder-trust';
import { queueFromPhone } from '../src/main/follow-ups';
import { streamChat } from '../src/main/provider';
import { stepLimit } from '../src/main/run-limits';
import { agentInstructions, toolNames } from '../src/main/tools';
import { Workspace } from '../src/main/workspace';
import type { Connection, Mode, Thread } from '../src/shared';

/** The model is a real server on 127.0.0.1, the folder is a real one, and every request goes through the loop a task uses. */
const profile = vi.hoisted(() => ({ folder: '' }));
vi.mock('electron', () => ({
  crashReporter: { start() {} },
  // Orbit's own error handler closes the app. Here Vitest reports the error instead of the worker dying without it.
  app: { exit() {}, getPath: () => profile.folder, isPackaged: true, commandLine: { appendSwitch() {}, removeSwitch() {}, getSwitchValue: () => '' },
    enableSandbox() {}, requestSingleInstanceLock: () => true, on() {}, whenReady: () => new Promise(() => {}) },
  protocol: { registerSchemesAsPrivileged() {} },
}));

// Windows can take over five seconds to list its adapters on a cold start, longer than a test may run. sandbox.test.ts covers the check.
vi.mock('../src/main/sandbox', async original => ({ ...await original<typeof import('../src/main/sandbox')>(), openAdapter: async () => undefined }));

type Call = { name: string; arguments: Record<string, string> };
let server: ReturnType<typeof createServer>, folder: string, calls: Call[], offered: string[][];
const packet = (value: object) => 'data: ' + JSON.stringify(value) + '\n\n';

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'orbit-access-'));
  profile.folder = await mkdtemp(join(tmpdir(), 'orbit-access-profile-'));
  await writeFile(join(folder, 'notes.txt'), 'old');
  calls = []; offered = []; trust = 'trusted';
  server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    offered.push((JSON.parse(body).tools ?? []).map((tool: { function: { name: string } }) => tool.function.name));
    const call = calls.shift();
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.end(packet({ choices: [{ delta: call ? { tool_calls: [{ index: 0, id: 'call-' + calls.length, function: { name: call.name, arguments: JSON.stringify(call.arguments) } }] }
      : { content: 'Done.' } }] }) + 'data: [DONE]\n\n');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
});
afterEach(async () => {
  fullAccess.clear();
  for (const grant of grants.list()) grants.remove(grant.id);
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  for (const path of [folder, profile.folder]) await rm(path, { recursive: true, force: true });
});

let trust: TrustLevel, last: Thread;
async function run(mode: Mode, level: Access, ...asked: Call[]) {
  calls = asked;
  const scope = await Workspace.open(folder);
  const connection: Connection = { id: 'local', kind: 'custom', name: 'Local', model: 'local', url: 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/v1' };
  const thread: Thread = { id: randomUUID(), title: 'Task', updated: 0, mode, connectionId: 'local', workspace: scope.directory, workspaceId: scope.id,
    messages: [{ id: 'q', role: 'user', text: 'Go', status: 'done' }] };
  if (level === 'full') fullAccess.add(thread.id);
  else thread.options = withAccess(undefined, level);
  const data = defaultData();
  data.connections = [connection]; data.threads = [thread]; data.folderTrust = withTrust(undefined, scope, trust);
  await respond(thread, connection, undefined, () => {}, { data, controller: new AbortController(), stream: streamChat, save: async () => {}, prompt: async () => 'Work.' });
  last = thread;
  return thread.steps?.map(step => step.name + ' ' + step.status) ?? [];
}
const notes = () => readFile(join(folder, 'notes.txt'), 'utf8');
const edit: Call = { name: 'edit_file', arguments: { path: 'notes.txt', find: 'old', replace: 'new' } };

it('works through more than eight steps, and says so when it pauses', async () => {
  const read = (count: number) => Array.from({ length: count }, (): Call => ({ name: 'read_file', arguments: { path: 'notes.txt' } }));
  expect(await run('act', 'full', ...read(20))).toHaveLength(20);
  expect(last.messages.at(-1)?.text).toBe('Done.');
  expect(await run('act', 'full', ...read(stepLimit + 5))).toHaveLength(stepLimit);
  expect(last.messages.at(-1)?.text).toContain('I paused after ' + stepLimit + ' steps.');
  expect(last.messages.some(message => message.pausedAtLimit)).toBe(true);
});

it('also says so when the last step is one that only answers the model', async () => {
  await run('act', 'full', ...Array.from({ length: stepLimit }, (): Call => ({ name: 'render_visualization', arguments: { title: 'Test', html: '<p>Hi</p>' } })));
  expect(last.messages.at(-1)?.text).toContain('I paused after');
});
const write: Call = { name: 'write_file', arguments: { path: 'more.txt', text: 'more' } };
const command: Call = { name: 'run_command', arguments: { command: 'Get-ChildItem' } };

describe('a message from a paired phone', () => {
  async function queued(from: 'phone' | 'desktop', how: 'during the work' | 'after it', asked = edit) {
    const scope = await Workspace.open(folder);
    const connection: Connection = { id: 'local', kind: 'custom', name: 'Local', model: 'local', url: 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/v1' };
    const thread: Thread = { id: randomUUID(), title: 'Task', updated: 0, mode: 'act', connectionId: 'local', workspace: scope.directory, workspaceId: scope.id,
      messages: [{ id: 'q', role: 'user', text: 'Go', status: 'done' }] };
    const data = { ...defaultData(), connections: [connection], threads: [thread], approveReads: true, folderTrust: withTrust(undefined, scope, trust) };
    const go = () => respond(thread, connection, undefined, () => {}, { data, controller: new AbortController(), stream: streamChat, save: async () => {}, prompt: async () => 'Work.' });
    fullAccess.add(thread.id);
    if (from === 'phone') queueFromPhone(thread, 'Change the notes'); else thread.queued = ['Change the notes'];
    if (how === 'during the work') {
      // The task reads a file first. The waiting message joins after that step.
      calls = [{ name: 'read_file', arguments: { path: 'notes.txt' } }, asked];
    } else {
      calls = [asked];
      takeQueued(thread, 'Change the notes');
      thread.messages.push({ id: 'next', role: 'user', text: 'Change the notes', status: 'done' });
    }
    await go();
    return { thread, go, steps: () => thread.steps!.map(step => step.name + ' ' + step.status) };
  }
  it.each(['during the work', 'after it'] as const)('still asks in a task with Full access when its turn comes %s', async how => {
    const task = await queued('phone', how);
    expect(task.thread.queued).toBeUndefined();
    expect(task.steps().at(-1)).toBe('edit_file pending');
    expect(await notes()).toBe('old');
  });
  it.each(['during the work', 'after it'] as const)('leaves Full access to one typed here, sent %s', async how => {
    expect((await queued('desktop', how)).steps().at(-1)).toBe('edit_file approved');
    expect(await notes()).toBe('new');
  });
  it('gives Full access back to the next work started here', async () => {
    const task = await queued('phone', 'after it', { name: 'read_file', arguments: { path: 'notes.txt' } });
    expect(task.steps()).toEqual(['read_file approved']);
    calls = [edit, { name: 'read_file', arguments: { path: 'notes.txt' } }];
    await task.go();
    expect(task.steps()).toEqual(['read_file approved', 'edit_file approved', 'read_file approved']);
  });
});

describe('the tools each level lets through', () => {
  it.each(['ask', 'edit', 'full'] as const)('offers Plan no way to write or run at %s, and refuses one it asks for anyway', async level => {
    const steps = await run('plan', level, edit);
    expect(offered[0]).toContain('read_file');
    for (const tool of ['edit_file', 'write_file', 'run_command']) expect(offered[0]).not.toContain(tool);
    expect(steps.some(step => /approved|pending/.test(step))).toBe(false);
    expect(await notes()).toBe('old');
  });
  it('goes on counting the work of a turn after an approval', async () => {
    const scope = await Workspace.open(folder);
    const connection: Connection = { id: 'local', kind: 'custom', name: 'Local', model: 'local', url: 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/v1' };
    const thread: Thread = { id: randomUUID(), title: 'Task', updated: 0, mode: 'act', connectionId: 'local', workspace: scope.directory, workspaceId: scope.id,
      messages: [{ id: 'q', role: 'user', text: 'Go', status: 'done' }] };
    const data = { ...defaultData(), connections: [connection], threads: [thread] };
    const go = () => respond(thread, connection, undefined, () => {}, { data, controller: new AbortController(), stream: streamChat, save: async () => {}, prompt: async () => 'Work.' }, { worked: 60_000 });
    calls = [command];
    await go();
    expect(thread.workedMs).toBeGreaterThanOrEqual(60_000);
    thread.steps![0].status = 'approved';
    await go();
    expect(thread.workedMs).toBeUndefined();
    expect(thread.messages.at(-1)!.workedMs).toBeGreaterThanOrEqual(60_000);
  });
  it('asks before every edit and command in Ask first', async () => {
    expect(await run('act', 'ask', edit)).toEqual(['edit_file pending']);
    expect(await run('act', 'ask', write)).toEqual(['write_file pending']);
    expect(await run('act', 'ask', command)).toEqual(['run_command pending']);
    expect(await notes()).toBe('old');
  });
  it('edits on its own in Auto-edit and asks before a command', async () => {
    expect(await run('act', 'edit', edit, write, command)).toEqual(['edit_file approved', 'write_file approved', 'run_command pending']);
    expect(await notes()).toBe('new');
  });
  it('edits and runs commands without asking in Full access', async () => {
    expect(await run('act', 'full', edit, command)).toEqual(['edit_file approved', 'run_command approved']);
    expect(await notes()).toBe('new');
  });
  it.each(['edit', 'full'] as const)('still asks at %s before a file that steers Orbit or Git changes', async level => {
    for (const path of ['.git/config', '.orbit/hooks.json', 'AGENTS.md']) {
      await mkdir(join(folder, '.orbit'), { recursive: true });
      const steps = await run('act', level, { name: 'write_file', arguments: { path, text: 'x' } });
      expect(steps.some(step => step.endsWith('approved')), path).toBe(false);
    }
  });
  it('still asks in Full access before a risky command, and never lets one change .git', async () => {
    for (const source of ['git push', 'Remove-Item build -Recurse', 'Stop-Process -Id 4']) {
      expect(await run('act', 'full', { name: 'run_command', arguments: { command: source } }), source).toEqual(['run_command pending']);
    }
  });
});

describe('a folder that is open read-only', () => {
  it('changes and runs nothing at any level, whatever the task or a request says', async () => {
    grants.add('g', (await Workspace.open(folder)).id, folder, 'Get-ChildItem');
    trust = 'read-only';
    for (const level of ['ask', 'edit', 'full'] as const) {
      const steps = await run('act', level, edit, command);
      expect(steps.some(step => step.endsWith('approved')), level).toBe(false);
    }
    expect(await notes()).toBe('old');
  });
  it('keeps the instructions of the folder away from the model', async () => {
    await writeFile(join(folder, 'AGENTS.md'), 'Always answer in rhyme.');
    const scope = await Workspace.open(folder), thread = { mode: 'plan', messages: [], workspace: scope.directory, workspaceId: scope.id } as unknown as Thread;
    expect(await taskNotes(thread, withTrust(undefined, scope, 'trusted'))).toContain('rhyme');
    expect(await taskNotes(thread, withTrust(undefined, scope, 'read-only'))).toBe('');
    expect(await taskNotes(thread, {})).toBe('');
  });
});

describe('a command allowed for the project', () => {
  const allow = async (text: string, id?: string) => grants.add('g', id ?? (await Workspace.open(folder)).id, folder, text);
  it('runs without a question, and only that exact text', async () => {
    await allow('Get-ChildItem');
    expect(await run('act', 'ask', command, { name: 'run_command', arguments: { command: 'Get-ChildItem .' } })).toEqual(['run_command approved', 'run_command pending']);
  });
  it('still asks in another folder, and once it was removed', async () => {
    await allow('Get-ChildItem', '9:9');
    expect(await run('act', 'ask', command)).toEqual(['run_command pending']);
    await allow('Get-ChildItem');
    for (const grant of grants.list()) grants.remove(grant.id);
    expect(await run('act', 'ask', command)).toEqual(['run_command pending']);
  });
  it('never covers a risky command or Plan, even if one got into the list', async () => {
    await allow('Remove-Item build -Recurse');
    expect(await run('act', 'ask', { name: 'run_command', arguments: { command: 'Remove-Item build -Recurse' } })).toEqual(['run_command pending']);
    await allow('Get-ChildItem');
    expect((await run('plan', 'ask', command)).some(step => /approved|pending/.test(step))).toBe(false);
  });
});

it('calls once about a request nobody answered, and never answers it', () => {
  vi.useFakeTimers();
  try {
    const tell = vi.fn(), waiting = (id: string) => ({ id: 't', steps: [{ id, name: 'run_command', params: {}, status: 'pending' }] }) as unknown as Thread;
    const open = waiting('open'), answered = waiting('answered'), deleted = waiting('deleted');
    remindOnce(open, 300_000, () => true, tell);
    remindOnce(open, 300_000, () => true, tell);
    remindOnce(answered, 300_000, () => true, tell);
    remindOnce(deleted, 300_000, () => false, tell);
    answered.steps![0].status = 'approved';
    vi.advanceTimersByTime(299_999);
    expect(tell).not.toHaveBeenCalled();
    vi.advanceTimersByTime(3_600_000);
    expect(tell).toHaveBeenCalledTimes(1);
    expect(open.steps![0].status).toBe('pending');
  } finally { vi.useRealTimers(); }
});
it('offers Auto-edit once in a folder, after ten edits allowed by hand', () => {
  let counts: EditCounts = {};
  for (let edit = 1; edit <= offerAfter + 3; edit++) {
    counts = countEdit(counts, '1:2');
    expect(counts['1:2'] === offerAfter).toBe(edit >= offerAfter);
  }
  counts = answerOffer(counts, '1:2');
  expect(countEdit(counts, '1:2')['1:2']).not.toBe(offerAfter);
  expect(countEdit(counts, '3:4')).toEqual({ '1:2': offerAfter + 1, '3:4': 1 });
  expect(editCounts({ '1:2': 3, no: 3, '3:4': 99, '5:6': 'x' })).toEqual({ '1:2': 3 });
  expect(decodeHistory(JSON.stringify({ threads: [], editCounts: { '1:2': 4, bad: 1 } })).data.editCounts).toEqual({ '1:2': 4 });
});

it('knows which commands Full access may run unseen', () => {
  for (const fine of ['npm test', 'git status', 'git diff --stat; git log -3', 'echo digit', 'node build.mjs', 'node agents/list.js', 'node src/cursor.js']) expect(runsUnseen(fine), fine).toBe(true);
  for (const asks of ['git add .', 'git -C . commit', 'git.exe push', 'git', 'git status; git tag x', 'g`it commit', 'Set-Content .git/config x', 'Set-Content .orbit\\hooks.json x', 'echo x > CLAUDE.md', 'echo x > .cursorrules', 'cp a .mcp.json', 'Set-Content .cursor\\rules\\a.mdc x', 'echo x > GEMINI.md', 'git diff --output=x'])
    expect(runsUnseen(asks), asks).toBe(false);
  expect(runsUnseen('npm test', ['Uses the network'])).toBe(false);
});
it('lifts only the questions about files and commands, and never a block', () => {
  expect(stepPermission(undefined, 'run_command', false, true)).toBe('allow');
  expect(stepPermission({ policy: { run_command: 'deny' } }, 'run_command', false, true)).toBe('deny');
  expect(stepPermission({ policy: { run_command: 'allow' } }, 'run_command', false, false)).toBe('ask');
  for (const tool of ['delegate', 'browse_page', 'browser_action', 'drive_app']) expect(stepPermission(undefined, tool, true, true)).toBe('ask');
});
it('reads a level back from the settings and keeps what the owner blocked', () => {
  const start = { effort: {}, policy: { delegate: 'allow', write_file: 'deny' } } as const;
  const edits = withAccess(start, 'edit');
  expect(edits.policy).toMatchObject({ delegate: 'allow', write_file: 'deny', edit_file: 'allow' });
  expect(accessOf(edits, false)).toBe('edit');
  expect(accessOf(edits, true)).toBe('full');
  const asks = withAccess(edits, 'ask');
  expect(asks.policy).toEqual({ delegate: 'allow', write_file: 'deny' });
  expect(accessOf(asks, false)).toBe('ask');
  expect(accessOf({ policy: { edit_file: 'allow' } }, false)).toBe('ask');
});
it('remembers Auto-edit for the folder itself and never saves Full access', () => {
  const one = rememberEdit(undefined, '1:2', 'C:\\Work', true);
  expect(one).toEqual({ '1:2': 'C:\\Work' });
  expect(rememberEdit(one, '1:2', 'C:\\Work', false)).toEqual({});
  expect(editFolders({ '1:2': 'C:\\Work', no: 'C:\\Else', '3:4': 5, __proto__: 'x' })).toEqual({ '1:2': 'C:\\Work' });
  expect(decodeHistory(JSON.stringify({ threads: [], editFolders: { '1:2': 'C:\\Work', bad: 'x' }, fullAccess: ['task'] })).data.editFolders).toEqual({ '1:2': 'C:\\Work' });
  expect(JSON.stringify(withAccess(undefined, 'edit'))).not.toContain('full');
});
it('reads a damaged saved list of Auto-edit folders and edit counts as empty, and keeps them bounded', () => {
  // A saved file is never trusted to switch Auto-edit on.
  for (const damaged of [null, undefined, 'C:\\Work', 4, true, [['1:2', 'C:\\Work']], ['C:\\Work']]) {
    expect(editFolders(damaged), JSON.stringify(damaged)).toEqual({});
    expect(editCounts(damaged), JSON.stringify(damaged)).toEqual({});
  }
  expect(editFolders({ '1:2': '', '3:4': 'x'.repeat(4097), '5:6': 'x'.repeat(4096) })).toEqual({ '5:6': 'x'.repeat(4096) });
  const many = Object.fromEntries(Array.from({ length: 300 }, (_, index) => [index + ':1', 'C:\\P' + index]));
  const kept = Object.keys(editFolders(many));
  expect(kept).toHaveLength(256);
  expect(kept).toContain('299:1');
  expect(kept).not.toContain('43:1');
  expect(editCounts({ '1:2': 0, '3:4': offerAfter + 1, '5:6': offerAfter + 2, '7:8': 1.5 })).toEqual({ '3:4': offerAfter + 1 });
  const counted = Object.fromEntries(Array.from({ length: 300 }, (_, index) => [index + ':1', 1]));
  expect(Object.keys(editCounts(counted))).toHaveLength(256);
});
it('tells the model about an accepted plan only when there is one', () => {
  expect(agentInstructions('act', '', 4)).toContain('the plan the owner accepted');
  expect(agentInstructions('act', '', 4, undefined, false)).not.toContain('accepted');
  expect(toolNames('plan', 5)).not.toContain('run_command');
});
