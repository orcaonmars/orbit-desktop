import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { createTwoFilesPatch } from 'diff';
import { afterEach, describe, expect, it } from 'vitest';
import { applyChanges, previewWrite } from '../src/main/journal';
import { Workspace } from '../src/main/workspace';
import { DeskBridge, defaultBridgeConfig } from '../src/main/bridge/server';
import { DeskClient } from '../src/main/bridge/client';
import { PhoneHost, stepView, summary } from '../src/main/bridge/host';
import { generateKeyPair } from '../src/main/bridge/noise';
import { decodeQr } from '../src/main/bridge/protocol';
import { queueFromPhone } from '../src/main/follow-ups';
import type { Thread, ToolStep } from '../src/shared';

let root: string | undefined;
let bridge: DeskBridge | undefined;
let client: DeskClient | undefined;
afterEach(async () => {
  client?.close();
  await bridge?.close();
  if (root) await rm(root, { recursive: true, force: true });
  root = client = bridge = undefined;
});

describe('phone approvals on real files', () => {
  it('shows the diff on the phone and writes the file only after the phone approves', async () => {
    const parent = path.resolve('.cache', 'tests');
    await mkdir(parent, { recursive: true });
    root = await mkdtemp(path.join(parent, 'phone-'));
    const project = path.join(root, 'project');
    await mkdir(project);
    const target = path.join(project, 'math.ts');
    await writeFile(target, 'export const total = (a: number, b: number) => a + b;\n');
    const scope = await Workspace.open(project);
    const threads: Thread[] = [];
    const host: PhoneHost = new PhoneHost({
      name: () => 'PC', version: () => '1', threads: () => threads, busy: () => false,
      allows: value => bridge!.allows(value),
      async create() {
        const thread: Thread = { id: randomUUID(), title: 'Task', mode: 'act', updated: 1, messages: [], workspace: scope.directory, workspaceId: scope.id };
        threads.push(thread);
        return thread;
      },
      async send(thread) {
        const change = await previewWrite(scope, 'math.ts', 'export const total = (a: number, b: number): number => a + b;\n');
        (thread.steps ??= []).push({ id: randomUUID(), name: 'write_file', params: { path: 'math.ts' }, status: 'pending', changes: [change] });
      },
      async act() { /* unused */ },
      async decide(thread, step, approved) {
        if (step.status !== 'pending') throw new Error('This approval is no longer pending.');
        step.status = approved ? 'running' : 'rejected';
        if (approved) { await applyChanges(scope, path.join(root!, 'checkpoints'), thread.id, step.id, step.changes!); step.status = 'approved'; }
      },
      stop() { /* unused */ },
      publish: (task, event) => bridge!.publish(task, event),
    });
    bridge = new DeskBridge({ identity: generateKeyPair(), host, bind: '127.0.0.1', addresses: () => ['192.168.0.2'],
      config: { ...defaultBridgeConfig(), enabled: true, port: 0, folders: [{ id: 'p', name: 'project', path: project }] }, save: async () => undefined });
    await bridge.start();
    const offer = decodeQr(bridge.createOffer().qr);
    client = new DeskClient({ host: '127.0.0.1', port: bridge.port!, deskKey: offer.key, identity: generateKeyPair(), pair: { id: offer.pairing, code: offer.code } });
    await client.connect();
    await client.request('hello', { protocol: 1 });

    const { task } = await client.request<{ task: { id: string } }>('task.start', { folder: 'p', prompt: 'Add a return type' });
    await new Promise(done => setTimeout(done, 50));
    host.changed(threads[0]!);
    const event = await client.waitFor(item => item.event === 'step');
    const step = event.step as { id: string; diff: string; status: string };
    expect(step.status).toBe('pending');
    expect(step.diff).toContain('-export const total = (a: number, b: number) => a + b;');
    expect(step.diff).toContain('+export const total = (a: number, b: number): number => a + b;');
    expect(await readFile(target, 'utf8')).toBe('export const total = (a: number, b: number) => a + b;\n');

    await client.request('step.decide', { task: task.id, step: step.id, approve: true });
    await client.waitFor(item => item.event === 'step' && (item.step as { status: string }).status === 'approved');
    expect(await readFile(target, 'utf8')).toBe('export const total = (a: number, b: number): number => a + b;\n');
  });
});

describe('phone decision scope', () => {
  const step: ToolStep = { id: 's', name: 'run_command', params: { command: 'status' }, status: 'pending' };
  const task: Thread = { id: 't', title: 'Review', mode: 'act', updated: 1, messages: [], workspace: '/shared' };
  const restricted: ToolStep[][] = [
    [step, { ...step, status: 'approved' }],
    [{ ...step, risks: [' '] }],
    [{ ...step, risks: ['[hidden]'] }],
    [{ ...step, changes: [{ path: 'notes.txt', before: null, after: 'notes' }] }],
    [{ ...step, name: 'browser_action' }],
    [{ ...step, name: 'drive_app' }],
  ];
  it('keeps incomplete, ambiguous and desktop-only previews on the PC', async () => {
    let decisions = 0;
    let threads: Thread[] = [];
    const host = new PhoneHost({
      threads: () => threads, busy: () => false, allows: () => true,
      name: () => 'Desktop', version: () => '1', create: async () => task,
      send: async () => undefined, act: async () => undefined, stop: () => undefined, publish: () => undefined,
      decide: async () => { decisions++; },
    });
    for (const steps of restricted) {
      threads = [{ ...task, steps }];
      await expect(host.decide('t', 's', true, '', true)).rejects.toThrow();
    }
    threads = [{ ...task, steps: [step] }, { ...task, steps: [step] }];
    await expect(host.decide('t', 's', true, '', true)).rejects.toThrow();
    expect(decisions).toBe(0);
  });
});

describe('messages while a task works', () => {
  it('queues them, and refuses with a reason when no more can wait', async () => {
    const thread: Thread = { id: 't', title: 'T', mode: 'act', updated: 1, messages: [], workspace: '/w/site' };
    let busy = true, sent = 0;
    const host = new PhoneHost({
      threads: () => [thread], busy: () => busy, allows: () => true,
      name: () => 'Desktop', version: () => '1', create: async () => thread,
      send: async () => { sent++; }, act: async () => undefined, stop: () => undefined, publish: () => undefined, decide: async () => undefined,
      queue: async (item, text) => { queueFromPhone(item, text); },
    });
    await host.send('t', 'Check the links too.');
    expect(host.snapshot('t').queued).toEqual(['Check the links too.']);
    for (let i = 1; i < 10; i++) await host.send('t', 'More ' + i);
    await expect(host.send('t', 'One too many')).rejects.toThrow('Up to 10 messages can wait.');
    expect(sent).toBe(0);
    // A step that waits for approval counts as work as well.
    busy = false;
    delete thread.queued;
    thread.steps = [{ id: 's', name: 'run_command', params: { command: 'ls' }, status: 'pending' }];
    await host.send('t', 'Then stop.');
    expect(thread.queued).toEqual(['Then stop.']);
    thread.steps = [];
    await host.send('t', 'Now.');
    expect(sent).toBe(1);
  });
});

describe('task views', () => {
  it('reports waiting while a review is pending and marks new files in the diff', () => {
    const thread: Thread = { id: 't', title: 'T', mode: 'plan', updated: 1, messages: [], workspace: '/w/site',
      steps: [{ id: 's', name: 'write_file', params: { path: 'a.txt' }, status: 'pending', changes: [{ path: 'a.txt', before: null, after: 'hi\n' }] }] };
    expect(summary(thread, false)).toMatchObject({ state: 'waiting', pending: 1, folder: 'site', mode: 'plan' });
    const view = stepView(thread.steps![0]!);
    expect(view.diff).toContain('--- /dev/null');
    expect(view.diff).toContain('+hi');
    thread.steps![0]!.status = 'approved';
    thread.finished = true;
    expect(summary(thread, false).state).toBe('finished');
    expect(summary(thread, true).state).toBe('working');
  });

  it('directs phone users to review external tool arguments on the desktop', () => {
    const step: ToolStep = { id: 's', name: 'mcp__notes__save', status: 'pending',
      params: { server: 'notes', tool: 'save', arguments: '{"text":"private"}' } };
    expect(stepView(step).title).toBe('Review notes on the desktop');
    expect(JSON.stringify(stepView(step))).not.toContain('private');
  });

  it('requires desktop review when a rewrite exceeds the phone diff budget', () => {
    const view = stepView({ id: 's', name: 'edit_file', params: {}, status: 'pending',
      changes: [{ path: 'list.txt', before: 'old\n'.repeat(6000), after: 'new\n'.repeat(6000) }] });
    expect(view.diffTruncated).toBe(true);
  });

  it('tells the phone when a command gets the network', () => {
    const command = (more: object) => stepView({ id: 's', name: 'run_command', params: { command: 'npm ci' }, status: 'pending', shell: true, ...more });
    expect(command({ network: true }).risks).toEqual(['Uses the network']);
    expect(command({ network: true, risks: ['Stops other programs'] }).risks).toEqual(['Stops other programs', 'Uses the network']);
    expect(command({ network: false }).risks).toBeUndefined();
  });

  it('filters sensitive content before taking the output tail', () => {
    const view = stepView({ id: 's', name: 'run_command', params: {}, status: 'approved',
      output: 'Authorization: Bearer ' + 'q'.repeat(40) + ' ' + 'z'.repeat(7980) });
    expect(view.output).not.toContain('qqq');
  });

  it('shortens very large diffs for the phone', () => {
    const view = stepView({ id: 's', name: 'write_file', params: {}, status: 'pending', changes: [{ path: 'big.txt', before: '', after: 'x\n'.repeat(50_000) }] });
    expect(view.diff!.length).toBe(60_000);
    expect(view.diffTruncated).toBe(true);
  });

  it('keeps the unified diff format for whole-file additions and deletions', () => {
    const path = 'café.txt';
    for (const text of ['', '\n', 'one\ntwo', 'one\r\n\r\ntwo\r\n', 'a\n\n']) {
      for (const [before, after] of [[null, text], [text, null], ['', text], [text, '']]) {
        const view = stepView({ id: 's', name: 'write_file', params: {}, status: 'pending', changes: [{ path, before, after }] });
        expect(view.diff).toBe(createTwoFilesPatch(before === null ? '/dev/null' : 'a/' + path,
          after === null ? '/dev/null' : 'b/' + path, before ?? '', after ?? ''));
        expect(view.diffTruncated).toBeUndefined();
      }
    }
  });

  it('redacts a large deletion before shortening the phone preview', () => {
    const before = 'password=' + 'q'.repeat(80_000) + '\n';
    const view = stepView({ id: 's', name: 'write_file', params: {}, status: 'pending', changes: [{ path: 'old.txt', before, after: null }] });
    expect(view.diff).toContain('-password=[hidden]');
    expect(view.diff).not.toContain('qqq');
    expect(view.diffTruncated).toBe(true);
  });
});
