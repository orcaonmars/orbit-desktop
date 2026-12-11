import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyChanges, previewWrite } from '../src/main/journal';
import { Workspace } from '../src/main/workspace';
import { DeskBridge, defaultBridgeConfig } from '../src/main/bridge/server';
import { DeskClient } from '../src/main/bridge/client';
import { PhoneHost, stepView, summary } from '../src/main/bridge/host';
import { generateKeyPair } from '../src/main/bridge/noise';
import { decodeQr } from '../src/main/bridge/protocol';
import type { Thread } from '../src/shared';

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

  it('shortens very large diffs for the phone', () => {
    const view = stepView({ id: 's', name: 'write_file', params: {}, status: 'pending', changes: [{ path: 'big.txt', before: '', after: 'x\n'.repeat(50_000) }] });
    expect(view.diff!.length).toBe(60_000);
    expect(view.diffTruncated).toBe(true);
  });
});
