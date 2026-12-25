import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accessOf, editFolders, rememberEdit, runsUnseen, stepPermission, withAccess, type Access } from '../src/access';
import { decodeHistory, defaultData } from '../src/main/history-codec';
import { fullAccess, respond } from '../src/main/index';
import { streamChat } from '../src/main/provider';
import { agentInstructions, toolNames } from '../src/main/tools';
import { Workspace } from '../src/main/workspace';
import type { Connection, Mode, Thread } from '../src/shared';

/** The model is a real server on 127.0.0.1, the folder is a real one, and every request goes through the loop a task uses. */
const profile = vi.hoisted(() => ({ folder: '' }));
vi.mock('electron', () => ({
  crashReporter: { start() {} },
  app: { getPath: () => profile.folder, isPackaged: true, commandLine: { appendSwitch() {}, removeSwitch() {}, getSwitchValue: () => '' },
    enableSandbox() {}, requestSingleInstanceLock: () => true, on() {}, whenReady: () => new Promise(() => {}) },
  protocol: { registerSchemesAsPrivileged() {} },
}));

type Call = { name: string; arguments: Record<string, string> };
let server: ReturnType<typeof createServer>, folder: string, calls: Call[], offered: string[][];
const packet = (value: object) => 'data: ' + JSON.stringify(value) + '\n\n';

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'orbit-access-'));
  profile.folder = await mkdtemp(join(tmpdir(), 'orbit-access-profile-'));
  await writeFile(join(folder, 'notes.txt'), 'old');
  calls = []; offered = [];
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
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  for (const path of [folder, profile.folder]) await rm(path, { recursive: true, force: true });
});

async function run(mode: Mode, level: Access, ...asked: Call[]) {
  calls = asked;
  const scope = await Workspace.open(folder);
  const connection: Connection = { id: 'local', kind: 'custom', name: 'Local', model: 'local', url: 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/v1' };
  const thread: Thread = { id: randomUUID(), title: 'Task', updated: 0, mode, connectionId: 'local', workspace: scope.directory, workspaceId: scope.id,
    messages: [{ id: 'q', role: 'user', text: 'Go', status: 'done' }] };
  if (level === 'full') fullAccess.add(thread.id);
  else thread.options = withAccess(undefined, level);
  const data = defaultData();
  data.connections = [connection]; data.threads = [thread];
  await respond(thread, connection, undefined, () => {}, { data, controller: new AbortController(), stream: streamChat, save: async () => {}, prompt: async () => 'Work.' });
  return thread.steps?.map(step => step.name + ' ' + step.status) ?? [];
}
const notes = () => readFile(join(folder, 'notes.txt'), 'utf8');
const edit: Call = { name: 'edit_file', arguments: { path: 'notes.txt', find: 'old', replace: 'new' } };
const write: Call = { name: 'write_file', arguments: { path: 'more.txt', text: 'more' } };
const command: Call = { name: 'run_command', arguments: { command: 'Get-ChildItem' } };

describe('the tools each level lets through', () => {
  it.each(['ask', 'edit', 'full'] as const)('offers Plan no way to write or run at %s, and refuses one it asks for anyway', async level => {
    const steps = await run('plan', level, edit);
    expect(offered[0]).toContain('read_file');
    for (const tool of ['edit_file', 'write_file', 'run_command']) expect(offered[0]).not.toContain(tool);
    expect(steps.some(step => /approved|pending/.test(step))).toBe(false);
    expect(await notes()).toBe('old');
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
  it('still asks in Full access before a risky command or one that changes Git', async () => {
    for (const source of ['git push', 'git commit -m done', 'Remove-Item build -Recurse', 'Stop-Process -Id 4']) {
      expect(await run('act', 'full', { name: 'run_command', arguments: { command: source } }), source).toEqual(['run_command pending']);
    }
  });
});

it('knows which commands Full access may run unseen', () => {
  for (const fine of ['npm test', 'git status', 'git diff --stat; git log -3', 'echo digit', 'node build.mjs']) expect(runsUnseen(fine), fine).toBe(true);
  for (const asks of ['git add .', 'git -C . commit', 'git.exe push', 'git', 'git status; git tag x', 'g`it commit', 'Set-Content .git/config x', 'Set-Content .orbit\\hooks.json x', 'echo x > CLAUDE.md', 'git diff --output=x'])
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
it('tells the model about an accepted plan only when there is one', () => {
  expect(agentInstructions('act', '', 4)).toContain('the plan the owner accepted');
  expect(agentInstructions('act', '', 4, undefined, false)).not.toContain('accepted');
  expect(toolNames('plan', 5)).not.toContain('run_command');
});
