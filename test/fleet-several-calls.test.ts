import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { FleetAutonomy } from '../src/fleet-types';
import { FleetService } from '../src/main/fleet/service';
import { notRun } from '../src/main/tool-calls';
import { Workspace } from '../src/main/workspace';

vi.mock('electron', () => ({ safeStorage: {} }));

type Call = { id: string; type: 'function'; function: { name: string; arguments: string }; extra_content?: object };
type Sent = { role: string; content: string; tool_call_id?: string; tool_calls?: Call[] }[];
let directory: string, service: FleetService, sent: Sent[], replies: Call[][];

const call = (id: string, name: string, args: object = {}, sealed = false): Call => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) },
  ...(sealed ? { extra_content: { google: { thought_signature: 'seal-' + id } } } : {}) });
const read = (name: string, sealed = false) => call('read-' + name, 'read_file', { path: name + '.txt' }, sealed);
const edit = (name: string) => call('edit-' + name, 'edit_file', { path: name + '.txt', find: 'Note', replace: 'Changed' });
const file = (name: string) => readFile(join(directory, name + '.txt'), 'utf8');
const open = () => new FleetService({ directory, userData: directory, secrets: { read: vi.fn(), store: vi.fn(), forget: vi.fn() } });
const now = () => service.snapshot().tasks[0];
const waits = (path: string) => vi.waitFor(() => expect(now().approval?.params.path).toBe(path), { timeout: 30_000 });
const done = () => vi.waitFor(() => expect(now().status).toBe('done'), { timeout: 30_000 });
const answer = (yes: boolean) => service.approve(now().id, now().approval!.id, yes);

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'orbit-fleet-several-'));
  for (const name of ['a', 'b', 'c']) await writeFile(join(directory, name + '.txt'), 'Note ' + name);
  sent = [];
  vi.stubGlobal('fetch', async (_url: unknown, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)).messages);
    const calls = replies.shift();
    const delta = calls ? { tool_calls: calls.map((item, index) => ({ index, ...item })) } : { content: 'All done.\nSTATUS: DONE' };
    return new Response('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: calls ? 'tool_calls' : 'stop' }] }) + '\n\ndata: [DONE]\n\n',
      { headers: { 'Content-Type': 'text/event-stream' } });
  });
  service = open();
  await service.start();
});
afterEach(async () => {
  await service.dispose();
  vi.unstubAllGlobals();
  await rm(directory, { recursive: true, force: true, maxRetries: 3 });
});
const start = async (autonomy: FleetAutonomy, ...asked: Call[][]) => {
  replies = asked;
  return service.createTask({ provider: 'lmstudio', workspace: directory, goal: 'Work on the notes', model: 'local', autonomy, confirmedWorkspace: (await Workspace.open(directory)).directory });
};
const said = () => sent[1].at(-1)!.content;

it('runs every call of a reply in order and returns each result by number', async () => {
  await start('auto', [read('a'), edit('b'), read('b'), edit('missing'), call('end', 'finish', { summary: 'Early' })]);
  await done();
  expect(sent).toHaveLength(2);
  expect(await file('b')).toBe('Changed b');
  const text = said();
  expect(text).toContain('Results of the 5 tool calls in your last reply, in order:');
  const parts = text.split(/\n\n(?=\d\. )/);
  expect(parts[0]).toContain('Note a');
  expect(parts[1]).toContain('Updated b.txt.');
  expect(parts[2]).toContain('Changed b');
  // A later step that can't start is a result like any other, not an interrupted change.
  expect(parts[3]).toContain('The tool could not run');
  expect(parts[4]).toContain(notRun.finish);
});

it('reviews each change by itself and goes on with the same reply after every answer', async () => {
  await start('review', [edit('a'), read('a'), edit('b'), read('c')]);
  await waits('a.txt');
  answer(true);
  await waits('b.txt');
  expect(await file('a')).toBe('Changed a');
  expect(await file('b')).toBe('Note b');
  expect(sent).toHaveLength(1);
  answer(true);
  await done();
  expect(sent).toHaveLength(2);
  const text = said();
  for (const part of ['1. edit_file', 'Updated a.txt.', 'Changed a', 'Updated b.txt.', '4. read_file', 'Note c']) expect(text).toContain(part);
});

it('does not run the rest after the owner declined, and runs nothing more once stopped', async () => {
  await start('review', [edit('a'), edit('b')]);
  await waits('a.txt');
  answer(false);
  await done();
  expect(said()).toContain('The owner declined');
  expect(said()).toContain(notRun.rejected);
  expect(await file('a') + await file('b')).toBe('Note aNote b');
});

it('stops all calls of a reply with the task', async () => {
  const { id } = await start('review', [edit('a'), edit('b')]);
  await waits('a.txt');
  service.control(id, 'stop');
  expect(now().status).toBe('stopped');
  expect(now().approval).toBeUndefined();
  expect(await file('a') + await file('b')).toBe('Note aNote b');
  expect(sent).toHaveLength(1);
});

it('hands signed calls back with one result each, when only the first is signed', async () => {
  await start('review', [read('a', true), edit('b'), read('c')]);
  await waits('b.txt');
  answer(true);
  await done();
  const asked = sent[1].find(message => message.tool_calls);
  expect(asked?.tool_calls?.map(item => [item.id, Boolean(item.extra_content)])).toEqual([['read-a', true], ['edit-b', false], ['read-c', false]]);
  const results = sent[1].filter(message => message.role === 'tool');
  expect(results.map(message => message.tool_call_id)).toEqual(['read-a', 'edit-b', 'read-c']);
  expect(results.map(message => message.content).join()).toMatch(/Note a.*Updated b\.txt\..*Note c/s);
});

it('tells the model to ask again when Pagoda was closed before the other results arrived', async () => {
  await start('review', [read('a'), edit('b'), read('c')]);
  await waits('b.txt');
  await service.dispose();
  service = open();
  await service.start();
  expect(now().approval?.params.path).toBe('b.txt');
  answer(true);
  await done();
  expect(said()).toContain('Updated b.txt.');
  expect(said()).toContain('Ask again for what you still need.');
});
