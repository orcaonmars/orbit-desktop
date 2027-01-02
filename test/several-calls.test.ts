import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { withAccess, type Access } from '../src/access';
import { withTrust } from '../src/main/folder-trust';
import { decodeHistory, defaultData } from '../src/main/history-codec';
import { fullAccess, respond } from '../src/main/index';
import type { streamChat } from '../src/main/provider';
import { recentTurns } from '../src/main/run-limits';
import { fitResult, notRun, openCalls, resultRoom, separateCalls } from '../src/main/tool-calls';
import { Workspace } from '../src/main/workspace';
import type { Connection, Message, Thread, ToolCall } from '../src/shared';
import { activePath, addChild, treeOf } from '../src/tree';

const profile = vi.hoisted(() => ({ folder: '' }));
vi.mock('electron', () => ({
  crashReporter: { start() {} },
  app: { exit() {}, getPath: () => profile.folder, isPackaged: true, commandLine: { appendSwitch() {}, removeSwitch() {}, getSwitchValue: () => '' },
    enableSandbox() {}, requestSingleInstanceLock: () => true, on() {}, whenReady: () => new Promise(() => {}) },
  protocol: { registerSchemesAsPrivileged() {} },
}));

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'orbit-several-'));
  profile.folder = await mkdtemp(join(tmpdir(), 'orbit-several-profile-'));
  for (const name of ['a', 'b', 'c']) await writeFile(join(folder, name + '.txt'), 'text of ' + name);
});
afterEach(async () => {
  vi.restoreAllMocks();
  fullAccess.clear();
  for (const path of [folder, profile.folder]) await rm(path, { recursive: true, force: true, maxRetries: 3 });
});

const call = (id: string, name: string, args: object = {}): ToolCall => ({ id, name, arguments: JSON.stringify(args) });
const read = (name: string) => call('read-' + name, 'read_file', { path: name + '.txt' });
const edit = (name: string, text: string) => call('edit-' + name, 'edit_file', { path: name + '.txt', find: 'text of ' + name, replace: text });
const file = (name: string) => readFile(join(folder, name + '.txt'), 'utf8');
const connection: Connection = { id: 'local', kind: 'custom', name: 'Local', model: 'local', url: 'http://localhost' };

async function task(level: Access, replies: ToolCall[][]) {
  const scope = await Workspace.open(folder);
  const thread: Thread = { id: randomUUID(), title: 'Task', updated: 0, mode: 'act', connectionId: 'local', workspace: scope.directory, workspaceId: scope.id,
    messages: [{ id: 'q', role: 'user', text: 'Go', status: 'done' }] };
  if (level === 'full') fullAccess.add(thread.id); else thread.options = withAccess(undefined, level);
  const data = { ...defaultData(), connections: [connection], threads: [thread], approveReads: true, folderTrust: withTrust(undefined, scope, 'trusted') };
  const sent: Message[][] = [];
  const stream = (async (_connection, _key, messages, _signal, text) => {
    sent.push(structuredClone(messages));
    const calls = replies.shift() ?? [];
    if (!calls.length) text('Done.');
    return { content: calls.length ? '' : 'Done.\nSTATUS: DONE', calls, tokens: 1 };
  }) as typeof streamChat;
  const controller = new AbortController();
  const go = () => respond(thread, connection, undefined, () => {}, { data, controller, stream, save: async () => {}, prompt: async () => '' });
  return { thread, sent, go, controller, steps: () => thread.steps?.map(step => step.name + ' ' + step.status) ?? [] };
}
const results = (messages: readonly Message[]) => messages.filter(message => message.role === 'tool').map(message => [message.toolId, message.text]);
/** Every request must hold exactly one result for each call, right after the reply that made it. */
function balanced(messages: readonly Message[]) {
  for (const [index, { toolCalls }] of messages.entries()) {
    if (!toolCalls) continue;
    expect(messages.slice(index + 1, index + 1 + toolCalls.length).map(message => message.toolId).sort()).toEqual(toolCalls.map(item => item.id).sort());
    expect(messages[index + 1 + toolCalls.length]?.role).not.toBe('tool');
  }
}

it('runs every call of a reply and returns each result to its own call', async () => {
  const { thread, sent, go, steps } = await task('full', [[read('a'), edit('b', 'new b'), read('b'), call('odd', 'no_such_tool')]]);
  await go();
  expect(sent).toHaveLength(2);
  expect(steps()).toEqual(['read_file approved', 'edit_file approved', 'read_file approved']);
  const answers = Object.fromEntries(results(sent[1]));
  expect(Object.keys(answers)).toEqual(['read-a', 'edit-b', 'read-b', 'odd']);
  expect(answers['read-a']).toContain('text of a');
  // In order: the second read sees the edit before it.
  expect(answers['read-b']).toContain('new b');
  expect(answers.odd).toContain('Unknown or unavailable tool');
  balanced(sent[1]);
  expect(thread.messages.at(-1)).toMatchObject({ role: 'assistant', status: 'done' });
});

it('reads side by side, and changes files one at a time', async () => {
  const resolved = Workspace.prototype.resolve;
  let now = 0, most = 0;
  vi.spyOn(Workspace.prototype, 'resolve').mockImplementation(async function (this: Workspace, ...args) {
    most = Math.max(most, ++now);
    await new Promise(done => setTimeout(done, 20));
    try { return await resolved.apply(this, args); } finally { now--; }
  });
  const reads = await task('full', [[read('a'), read('b'), read('c')]]);
  await reads.go();
  expect(most).toBe(3);
  expect(results(reads.sent[1]).map(([id]) => id)).toEqual(['read-a', 'read-b', 'read-c']);
  most = 0;
  const edits = await task('full', [[edit('a', '1'), edit('b', '2')]]);
  await edits.go();
  expect(await file('a') + await file('b')).toBe('12');
  expect(most).toBe(1);
});

it('asks for each change by itself, and goes on with the same reply after the answer', async () => {
  const { thread, sent, go, steps } = await task('ask', [[read('a'), edit('b', 'new b'), edit('c', 'new c'), read('c')]]);
  await go();
  expect(steps()).toEqual(['read_file approved', 'edit_file pending']);
  expect(await file('b')).toBe('text of b');
  expect(openCalls(thread.messages)?.calls.map(item => item.id)).toEqual(['edit-b', 'edit-c', 'read-c']);
  // The owner says yes to the first one only.
  answer(thread, 'approved', 'Updated b.txt.');
  await go();
  expect(steps()).toEqual(['read_file approved', 'edit_file approved', 'edit_file pending']);
  expect(await file('c')).toBe('text of c');
  expect(sent).toHaveLength(1);
  answer(thread, 'approved', 'Updated c.txt.');
  await go();
  expect(sent).toHaveLength(2);
  expect(results(sent[1]).map(([id]) => id)).toEqual(['read-a', 'edit-b', 'edit-c', 'read-c']);
  balanced(sent[1]);
});

it('does not run the rest of a reply after the owner said no', async () => {
  const { thread, sent, go, steps } = await task('ask', [[edit('b', 'new b'), edit('c', 'new c'), read('a')]]);
  await go();
  answer(thread, 'rejected', 'The owner rejected this step.');
  await go();
  expect(steps()).toEqual(['edit_file rejected']);
  expect(results(sent[1])).toEqual([['edit-b', 'The owner rejected this step.'], ['edit-c', notRun.rejected], ['read-a', notRun.rejected]]);
  balanced(sent[1]);
});

it('stops every call of a reply when the task is stopped', async () => {
  const { thread, sent, go, controller } = await task('full', [[edit('a', '1'), edit('b', '2'), read('c')]]);
  const written = Workspace.prototype.resolve;
  vi.spyOn(Workspace.prototype, 'resolve').mockImplementation(async function (this: Workspace, ...args) { controller.abort(); return written.apply(this, args); });
  await go();
  expect(sent).toHaveLength(1);
  expect(await file('b')).toBe('text of b');
  expect(openCalls(thread.messages)).toBeUndefined();
  expect(results(thread.messages).slice(-2)).toEqual([['edit-b', notRun.stopped], ['read-c', notRun.stopped]]);
  balanced(thread.messages);
});

it('does not finish in the same reply as other steps, and keeps a question after their results', async () => {
  const early = await task('full', [[read('a'), call('end', 'finish', { summary: 'All done.' })]]);
  await early.go();
  expect(early.thread.finished).not.toBe(true);
  expect(results(early.sent[1])[1]).toEqual(['end', notRun.finish]);
  const asking = await task('full', [[read('a'), call('ask', 'ask_user', { question: 'Which one?' }), read('b')]]);
  await asking.go();
  expect(asking.sent).toHaveLength(1);
  expect(asking.thread.messages.at(-1)).toMatchObject({ role: 'assistant', text: 'Which one?' });
  expect(results(asking.thread.messages).at(-1)).toEqual(['read-b', notRun.stopped]);
  balanced(asking.thread.messages);
});

it('gives repeated or missing ids their own, and never runs a call it cannot read', async () => {
  const same = separateCalls([read('a'), read('a'), { ...read('b'), id: '' }, { ...read('c'), arguments: '{"path":' }]);
  expect(new Set(same.calls.map(item => item.id)).size).toBe(4);
  expect([...same.unreadable]).toEqual(['read-c']);
  expect(same.calls[3].arguments).toBe('{}');
  const { sent, go, steps } = await task('full', [[read('a'), read('a'), { id: 'cut', name: 'list_files', arguments: '{"path":' }]]);
  await go();
  expect(steps()).toEqual(['read_file approved', 'read_file approved']);
  expect(results(sent[1]).find(([id]) => id === 'cut')).toEqual(['cut', notRun.unreadable]);
  balanced(sent[1]);
});

it('answers the open calls of a reply when Pagoda was closed while one of them waited', async () => {
  const { thread, go } = await task('ask', [[edit('b', 'new b'), read('a')]]);
  await go();
  const saved = decodeHistory(JSON.stringify({ ...defaultData(), connections: [connection], threads: [thread] })).data.threads[0];
  expect(openCalls(saved.messages)).toBeUndefined();
  expect(results(saved.messages).map(([id]) => id)).toEqual(['edit-b', 'read-a']);
  balanced(saved.messages);
});

it('keeps all new results together when the conversation is cut to fit', () => {
  const calls = Array.from({ length: 16 }, (_, index) => call('c' + index, 'read_file'));
  const messages: Message[] = [{ id: 'q', role: 'user', text: 'Go' }, { id: 'old', role: 'assistant', text: 'x'.repeat(9000) },
    { id: 'r', role: 'assistant', text: '', toolCalls: calls }, ...calls.map(({ id }) => ({ id: 't' + id, role: 'tool' as const, toolId: id, text: 'y'.repeat(5000) }))];
  const { turns } = recentTurns(messages, 8000);
  expect(turns.map(turn => turn.id)).toEqual(['q', 'r', ...calls.map(({ id }) => 't' + id)]);
  expect(turns.at(3)?.text).toHaveLength(5000);
  balanced(turns);
  expect(resultRoom(1)).toBe(60_000);
  expect(resultRoom(16)).toBe(8000);
  expect(fitResult('z'.repeat(9000), 16)).toMatch(/Shortened by Pagoda/);
  expect(fitResult('z'.repeat(9000), 16)).toHaveLength(8000);
});

/** What the approval card does with the owner's answer, before the task goes on. */
function answer(thread: Thread, status: 'approved' | 'rejected', text: string) {
  const step = thread.steps!.at(-1)!;
  step.status = status;
  const tree = addChild(treeOf(thread), thread.messages.at(-1)!.id, { id: 'answer-' + step.callId, role: 'tool', status: 'done', toolId: step.callId, text });
  Object.assign(thread, tree, { messages: activePath(tree) });
}
