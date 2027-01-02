import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Server, type ListenOptions } from 'node:net';
import { DeskBridge, defaultBridgeConfig, insideFolder, type BridgeConfig, type BridgeFolder } from '../src/main/bridge/server';
import { DeskClient } from '../src/main/bridge/client';
import { PhoneHost, type HostDeps } from '../src/main/bridge/host';
import { generateKeyPair } from '../src/main/bridge/noise';
import { decodeQr, type TaskEvent } from '../src/main/bridge/protocol';
import type { Thread, ToolStep } from '../src/shared';
import { Fleet } from '../src/main/fleet/fleet';
import { KeyPool } from '../src/main/fleet/keys';
import type { FleetTaskView } from '../src/main/bridge/protocol';

const root = process.platform === 'win32' ? 'C:\\Work' : '/work';
const shared = root + (process.platform === 'win32' ? '\\site' : '/site');
const secret = root + (process.platform === 'win32' ? '\\private' : '/private');

/** A stand-in for the desktop agent: every proposal waits for a decision, and commands only "run" when approved. */
function fakeDesk() {
  const threads: Thread[] = [];
  const ran: string[] = [];
  const busy = new Set<string>();
  let bridge: DeskBridge;
  let host: PhoneHost;
  const deps: HostDeps = {
    name: () => 'TEST-PC', version: () => '0.3.0', threads: () => threads,
    busy: thread => busy.has(thread.id),
    allows: path => bridge.allows(path),
    async create(folder) {
      const thread: Thread = { id: randomUUID(), title: 'New task', mode: 'plan', updated: Date.now(), messages: [], workspace: folder.path, workspaceId: 'w' };
      threads.unshift(thread);
      return thread;
    },
    async send(thread, text) {
      thread.messages.push({ id: randomUUID(), role: 'user', text, status: 'done' });
      const reply = randomUUID();
      host.stream({ threadId: thread.id, messageId: reply, delta: 'I will run the tests.' });
      thread.messages.push({ id: reply, role: 'assistant', text: 'I will run the tests.', status: 'done' });
      const risky = text.includes('delete');
      (thread.steps ??= []).push({ id: randomUUID(), name: 'run_command', params: { command: risky ? 'Remove-Item -Recurse build' : 'npm test' },
        status: 'pending', shell: true, ...(risky ? { risks: ['Deletes a folder'] } : {}) });
      host.stream({ threadId: thread.id, messageId: reply, done: true });
    },
    async act(thread) { thread.mode = 'act'; },
    async decide(_thread, step: ToolStep, approved) {
      step.status = approved ? 'approved' : 'rejected';
      if (approved) { ran.push(String(step.params.command)); step.output = 'ok'; }
    },
    stop: thread => { busy.delete(thread.id); },
    publish: (task: string, event: TaskEvent) => bridge.publish(task, event),
  };
  host = new PhoneHost(deps);
  return { threads, ran, busy, host, deps, attach(value: DeskBridge) { bridge = value; } };
}

const bridges: DeskBridge[] = [];
const clients: DeskClient[] = [];
afterEach(async () => {
  for (const client of clients.splice(0)) client.close();
  for (const bridge of bridges.splice(0)) await bridge.close();
});

async function setup(config: Partial<BridgeConfig> = {}, now?: () => number, listen: { bind?: string } = { bind: '127.0.0.1' }) {
  const desk = fakeDesk();
  const identity = generateKeyPair();
  const saved: BridgeConfig[] = [];
  const logs: string[] = [];
  const bridge = new DeskBridge({
    identity, host: desk.host, ...listen, addresses: () => ['192.168.1.20', '100.100.1.2', '8.8.8.8'],
    config: { ...defaultBridgeConfig(), enabled: true, port: 0, folders: [{ id: 'site', name: 'site', path: shared }], ...config },
    save: async value => { saved.push(value); }, log: entry => logs.push(JSON.stringify(entry)), ...(now ? { now } : {}),
  });
  desk.attach(bridge);
  bridges.push(bridge);
  await bridge.start();
  return { desk, bridge, identity, saved, logs };
}

async function pairPhone(setupResult: Awaited<ReturnType<typeof setup>>, phone = generateKeyPair()) {
  const offer = decodeQr(setupResult.bridge.createOffer().qr);
  const client = new DeskClient({ host: '127.0.0.1', port: setupResult.bridge.port!, deskKey: offer.key, identity: phone,
    device: 'Pixel', pair: { id: offer.pairing, code: offer.code } });
  clients.push(client);
  const welcome = await client.connect();
  const hello = await client.request<{ folders: { id: string }[] }>('hello', { protocol: 1 });
  return { client, phone, welcome, hello, offer };
}

describe('pairing', () => {
  it('pairs by QR code, saves the phone, and reconnects with the saved key', async () => {
    const setupResult = await setup();
    const { welcome, hello, phone, offer } = await pairPhone(setupResult);
    expect(welcome.error).toBeUndefined();
    expect(offer.hosts).toEqual(['192.168.1.20']);
    expect(hello.folders).toEqual([{ id: 'site', name: 'site' }]);
    expect(setupResult.bridge.config.devices).toHaveLength(1);
    expect(setupResult.bridge.status().devices[0]).toMatchObject({ name: 'Pixel', connected: true });
    expect(setupResult.bridge.status().offer).toBeUndefined();

    const again = new DeskClient({ host: '127.0.0.1', port: setupResult.bridge.port!, deskKey: setupResult.identity.publicKey, identity: phone });
    clients.push(again);
    expect((await again.connect()).error).toBeUndefined();
    await expect(again.request('hello', { protocol: 1 })).resolves.toMatchObject({ desk: { name: 'TEST-PC' } });
  });

  it('tells a paired phone that the PC is in use, and nothing more about it', async () => {
    const current = await setup();
    const { client } = await pairPhone(current);
    expect(await client.request('ping')).toEqual({});
    let inUse = true;
    current.desk.deps.inUse = () => inUse;
    expect(await client.request('ping')).toEqual({ inUse: true });
    inUse = false;
    expect(await client.request('ping')).toEqual({});
  });

  it('forwards one page proposal over the paired link, but approval stays on the PC', async () => {
    const current = await setup({ fleetAccess: true });
    const fleet = new Fleet({ pool: new KeyPool(), runTurn: async () => { throw new Error('No turn before review'); } });
    current.desk.deps.fleet = {
      tasks: () => fleet.snapshot().tasks,
      start: async input => fleet.create({ ...input, provider: 'ollama' }),
      control: (id, action) => fleet[action](id),
      steer: () => {}, answer: (id, text, revision) => fleet.answer(id, text, revision),
    };
    const { client, hello } = await pairPhone(current);
    expect(hello).toMatchObject({ fleetReadPage: true });
    const input = { goal: 'Summarize a bulletin', model: 'sample', provider: 'ollama', readPage: 'https://example.com/news' };
    const view = await client.request<FleetTaskView>('fleet.start', input);
    const pending = fleet.require(view.id);
    expect(pending.readPage).toBe(input.readPage);
    expect(pending.approval?.kind).toBe('browse_page');
    expect(view.status).toBe('needs-attention');
    expect(view.healthNote).toContain('review on the PC');
    expect(view).not.toHaveProperty('approval');
    expect(view).not.toHaveProperty('questionRevision');
    expect(JSON.stringify(view)).not.toContain(input.readPage);
    expect(JSON.stringify(view)).not.toContain(pending.approval!.id);
    await expect(client.request('fleet.answer', { task: view.id, text: 'Proceed' })).rejects.toMatchObject({ code: 'denied' });
    await expect(client.request('fleet.control', { task: view.id, action: 'resume' })).rejects.toThrow();
    expect(pending.status).toBe('needs-attention');
    expect(pending.turns).toHaveLength(0);
    await client.request('fleet.control', { task: view.id, action: 'stop' });
    expect(pending.status).toBe('stopped');
    fleet.dispose();
  });

  it('binds an encrypted answer to a live question across reconnects and competing devices', async () => {
    const current = await setup({ fleetAccess: true });
    const fleet = new Fleet({ pool: new KeyPool(), clock: () => 100,
      runTurn: async () => ({ text: 'Which version?', question: 'Which version?', tokens: 1 }) });
    current.desk.deps.fleet = {
      tasks: () => fleet.snapshot().tasks,
      start: async () => { throw new Error('Unexpected start'); },
      control: () => {}, steer: () => {},
      answer: (id, text, revision) => fleet.answer(id, text, revision),
    };
    const task = fleet.create({ goal: 'List versions', provider: 'ollama', model: 'local' });
    fleet.tick();
    await fleet.drain();
    const { client, phone } = await pairPhone(current);
    const [initial] = await client.request<FleetTaskView[]>('fleet.list');
    expect(initial.questionRevision).toBeTruthy();
    const request = { task: task.id, text: 'First' };
    await expect(client.request('fleet.answer', request)).rejects.toMatchObject({ code: 'denied' });
    expect(task.question).toBe('Which version?');
    client.close();
    const again = new DeskClient({ host: '127.0.0.1', port: current.bridge.port!, deskKey: current.identity.publicKey, identity: phone });
    clients.push(again);
    await again.connect();
    await again.request('hello', { protocol: 1 });
    expect(await again.request('fleet.list')).toEqual([initial]);
    const other = (await pairPhone(current)).client;
    const answer = { ...request, questionRevision: initial.questionRevision };
    const replies = await Promise.allSettled([again.request('fleet.answer', answer), other.request('fleet.answer', answer)]);
    expect(replies.filter(item => item.status === 'fulfilled')).toHaveLength(1);
    expect(replies.find(item => item.status === 'rejected')).toMatchObject({ reason: { code: 'denied' } });
    expect(task.status).toBe('queued');
    fleet.tick();
    await fleet.drain();
    const [next] = await again.request<FleetTaskView[]>('fleet.list');
    expect(next.question).toBe(initial.question);
    expect(next.updated).toBe(initial.updated);
    expect(next.questionRevision).not.toBe(initial.questionRevision);
    await expect(again.request('fleet.answer', answer)).rejects.toMatchObject({ code: 'denied' });
    await current.bridge.update({ fleetAccess: false });
    await expect(again.request('fleet.answer', { ...request, questionRevision: next.questionRevision })).rejects.toMatchObject({ code: 'fleet-disabled' });
    expect(task).toMatchObject({ status: 'needs-attention', questionRevision: next.questionRevision });
  });

  it('consumes a fresh offer even for a phone that has paired before', async () => {
    const current = await setup();
    const { phone } = await pairPhone(current);
    await pairPhone(current, phone);
    expect(current.bridge.status().offer).toBeUndefined();
    expect(current.bridge.config.devices).toHaveLength(1);
  });

  it('does not save a pairing for an incompatible first hello', async () => {
    const { bridge } = await setup();
    const offer = decodeQr(bridge.createOffer().qr);
    const client = new DeskClient({ host: '127.0.0.1', port: bridge.port!, deskKey: offer.key, identity: generateKeyPair(),
      pair: { id: offer.pairing, code: offer.code } });
    clients.push(client);
    await client.connect();
    await expect(client.request('hello', { protocol: 2 })).rejects.toThrow();
    expect(bridge.config.devices).toEqual([]);
  });

  it('gates all fleet methods independently from pairing, including an existing session', async () => {
    const current = await setup();
    const { client } = await pairPhone(current);
    await expect(client.request('fleet.list')).rejects.toMatchObject({ code: 'fleet-disabled' });
    await expect(client.request('fleet.start', { goal: 'Review', model: 'local' })).rejects.toMatchObject({ code: 'fleet-disabled' });
    await current.bridge.update({ fleetAccess: true });
    await expect(client.request('fleet.list')).rejects.toMatchObject({ code: 'unsupported' });
    await current.bridge.update({ fleetAccess: false });
    await expect(client.request('fleet.control', { task: 'x', action: 'stop' })).rejects.toMatchObject({ code: 'fleet-disabled' });
  });

  it('refuses a wrong code, an unknown phone, and a reused code', async () => {
    const setupResult = await setup();
    const offer = decodeQr(setupResult.bridge.createOffer().qr);
    const wrong = new DeskClient({ host: '127.0.0.1', port: setupResult.bridge.port!, deskKey: offer.key, identity: generateKeyPair(), pair: { id: offer.pairing, code: 'guess' } });
    clients.push(wrong);
    expect((await wrong.connect()).error).toBe('pairing-failed');
    expect(await wrong.closedSoon()).toBe(true);

    const stranger = new DeskClient({ host: '127.0.0.1', port: setupResult.bridge.port!, deskKey: offer.key, identity: generateKeyPair() });
    clients.push(stranger);
    expect((await stranger.connect()).error).toBe('not-paired');

    const first = new DeskClient({ host: '127.0.0.1', port: setupResult.bridge.port!, deskKey: offer.key, identity: generateKeyPair(), pair: { id: offer.pairing, code: offer.code } });
    clients.push(first);
    await first.connect();
    await first.request('hello', { protocol: 1 });
    const reuse = new DeskClient({ host: '127.0.0.1', port: setupResult.bridge.port!, deskKey: offer.key, identity: generateKeyPair(), pair: { id: offer.pairing, code: offer.code } });
    clients.push(reuse);
    expect((await reuse.connect()).error).toBe('pairing-expired');
    expect(setupResult.bridge.config.devices).toHaveLength(1);
  });

  it('expires a code after five minutes and after five wrong tries', async () => {
    let time = 1_000_000;
    const setupResult = await setup({}, () => time);
    const offer = decodeQr(setupResult.bridge.createOffer().qr);
    time += 5 * 60_000 + 1;
    const late = new DeskClient({ host: '127.0.0.1', port: setupResult.bridge.port!, deskKey: offer.key, identity: generateKeyPair(), pair: { id: offer.pairing, code: offer.code } });
    clients.push(late);
    expect((await late.connect()).error).toBe('pairing-expired');

    const fresh = decodeQr(setupResult.bridge.createOffer().qr);
    for (let attempt = 0; attempt < 5; attempt++) {
      const guess = new DeskClient({ host: '127.0.0.1', port: setupResult.bridge.port!, deskKey: fresh.key, identity: generateKeyPair(), pair: { id: fresh.pairing, code: 'x' + attempt } });
      clients.push(guess);
      await guess.connect();
    }
    const real = new DeskClient({ host: '127.0.0.1', port: setupResult.bridge.port!, deskKey: fresh.key, identity: generateKeyPair(), pair: { id: fresh.pairing, code: fresh.code } });
    clients.push(real);
    expect((await real.connect()).error).toBe('pairing-expired');
  });

  it('cuts off a revoked phone at once and refuses it afterwards', async () => {
    const setupResult = await setup();
    const { client, phone, welcome } = await pairPhone(setupResult);
    await setupResult.bridge.revoke(welcome.device as string);
    expect(await client.closedSoon()).toBe(true);
    const again = new DeskClient({ host: '127.0.0.1', port: setupResult.bridge.port!, deskKey: setupResult.identity.publicKey, identity: phone });
    clients.push(again);
    expect((await again.connect()).error).toBe('not-paired');
  });

  it('never writes the pairing code or keys to its log', async () => {
    const setupResult = await setup();
    const { offer, phone } = await pairPhone(setupResult);
    const log = setupResult.logs.join('\n');
    for (const secretValue of [offer.code, offer.pairing, phone.privateKey.toString('base64url'), phone.publicKey.toString('base64url'),
      setupResult.identity.privateKey.toString('base64url'), phone.privateKey.toString('hex')]) expect(log).not.toContain(secretValue);
    expect(log).toContain('paired');
  });
});

describe('protocol', () => {
  it('starts a task, streams it, and runs a command only after the phone approves', async () => {
    const setupResult = await setup();
    const { client } = await pairPhone(setupResult);
    const started = await client.request<{ task: { id: string } }>('task.start', { folder: 'site', prompt: 'Run the tests' });
    const task = started.task.id;
    const stepEvent = await client.waitFor(event => event.event === 'step' && (event.step as { status: string }).status === 'pending');
    await client.waitFor(event => event.event === 'text');
    const step = stepEvent.step as { id: string; command: string };
    expect(step.command).toBe('npm test');
    expect(setupResult.desk.ran).toEqual([]);
    const listed = await client.request<{ id: string; state: string; pending: number }[]>('tasks.list');
    expect(listed[0]).toMatchObject({ id: task, state: 'waiting', pending: 1 });

    await client.request('step.decide', { task, step: step.id, approve: true });
    await client.waitFor(event => event.event === 'step' && (event.step as { status: string }).status === 'approved');
    expect(setupResult.desk.ran).toEqual(['npm test']);
    await expect(client.request('step.decide', { task, step: step.id, approve: true })).rejects.toThrow('no longer pending');
    expect(setupResult.desk.ran).toEqual(['npm test']);
  });

  it('asks twice for a risky command and runs nothing on a rejection', async () => {
    const setupResult = await setup();
    const { client } = await pairPhone(setupResult);
    const { task } = await client.request<{ task: { id: string } }>('task.start', { folder: 'site', prompt: 'delete the build folder' });
    const event = await client.waitFor(item => item.event === 'step');
    const step = event.step as { id: string; risks: string[] };
    expect(step.risks).toEqual(['Deletes a folder']);
    await expect(client.request('step.decide', { task: task.id, step: step.id, approve: true })).rejects.toMatchObject({ code: 'denied' });
    expect(setupResult.desk.ran).toEqual([]);
    await client.request('step.decide', { task: task.id, step: step.id, approve: false, note: 'Keep it' });
    expect(setupResult.desk.ran).toEqual([]);
  });

  it('keeps the phone inside the shared folders', async () => {
    const setupResult = await setup();
    setupResult.desk.threads.push({ id: 'hidden', title: 'Private', mode: 'act', updated: 1, messages: [], workspace: secret, workspaceId: 'x' },
      { id: 'chat', title: 'Chat', mode: 'chat', updated: 2, messages: [] });
    const { client } = await pairPhone(setupResult);
    await expect(client.request('task.start', { folder: 'nope', prompt: 'hi' })).rejects.toMatchObject({ code: 'denied' });
    expect(await client.request('tasks.list')).toEqual([]);
    await expect(client.request('task.get', { task: 'hidden' })).rejects.toMatchObject({ code: 'not-found' });
    await expect(client.request('step.decide', { task: 'hidden', step: 'a', approve: true })).rejects.toMatchObject({ code: 'not-found' });
    await expect(client.request('task.stop', { task: 'chat' })).rejects.toMatchObject({ code: 'not-found' });
  });

  it('replays missed events after a reconnect and asks for a fresh copy when the gap is too old', async () => {
    const setupResult = await setup();
    const { client, phone } = await pairPhone(setupResult);
    const { task } = await client.request<{ task: { id: string } }>('task.start', { folder: 'site', prompt: 'Run the tests' });
    const step = (await client.waitFor(item => item.event === 'step')).step as { id: string };
    const seen = Math.max(...client.events.map(item => item.seq as number));
    client.close();
    setupResult.bridge.publish(task.id, { event: 'output', delta: 'while away' });
    const again = new DeskClient({ host: '127.0.0.1', port: setupResult.bridge.port!, deskKey: setupResult.identity.publicKey, identity: phone });
    clients.push(again);
    await again.connect();
    await again.request('hello', { protocol: 1 });
    expect(await again.request('task.subscribe', { task: task.id, after: seen })).toMatchObject({ reset: false });
    expect((await again.waitFor(item => item.event === 'output')).delta).toBe('while away');
    expect(await again.request('task.subscribe', { task: task.id, after: 99_999 })).toMatchObject({ reset: true });
    const snapshot = await again.request<{ task: { steps: { id: string }[] } }>('task.get', { task: task.id });
    expect(snapshot.task.steps[0]!.id).toBe(step.id);
  });

  it.each(['a folder is removed', 'other tasks push it out'] as const)('keeps event numbers rising after %s', async reason => {
    const setupResult = await setup();
    const { client } = await pairPhone(setupResult);
    const { task } = await client.request<{ task: { id: string } }>('task.start', { folder: 'site', prompt: 'Run the tests' });
    for (let index = 0; index < 5; index++) setupResult.bridge.publish(task.id, { event: 'output', delta: 'before' });
    const { seq } = await client.request<{ seq: number }>('task.get', { task: task.id });
    expect(seq).toBeGreaterThanOrEqual(5);
    if (reason === 'a folder is removed') await setupResult.bridge.removeFolder('other');
    else for (let index = 0; index < 50; index++) setupResult.bridge.publish('other-' + index, { event: 'output', delta: 'x' });
    // The saved events are gone, so a phone that missed some needs a fresh copy. One that is up to date does not.
    expect(await client.request('task.subscribe', { task: task.id, after: seq - 1 })).toEqual({ reset: true, seq });
    expect(await client.request('task.subscribe', { task: task.id, after: seq })).toEqual({ reset: false, seq });
    setupResult.bridge.publish(task.id, { event: 'output', delta: 'after' });
    expect((await client.waitFor(item => item.delta === 'after')).seq).toBe(seq + 1);
  });

  it('answers malformed and unknown requests without dropping the session', async () => {
    const setupResult = await setup();
    const { client } = await pairPhone(setupResult);
    await expect(client.request('format.disk')).rejects.toMatchObject({ code: 'unsupported' });
    await expect(client.request('task.start', { folder: 'site', prompt: 7 })).rejects.toMatchObject({ code: 'bad-request' });
    await expect(client.request('task.get', { task: '../etc' })).rejects.toMatchObject({ code: 'bad-request' });
    await expect(client.request('hello', { protocol: 2 })).rejects.toMatchObject({ code: 'unsupported' });
    await expect(client.request('ping')).resolves.toEqual({});
  });

  it('sends a large snapshot in pieces', async () => {
    const setupResult = await setup();
    const { client } = await pairPhone(setupResult);
    const { task } = await client.request<{ task: { id: string } }>('task.start', { folder: 'site', prompt: 'x'.repeat(60_000) });
    await client.waitFor(item => item.event === 'step');
    const thread = setupResult.desk.threads[0]!;
    thread.messages.push({ id: 'big', role: 'assistant', text: 'y'.repeat(19_000), status: 'done' }, { id: 'big2', role: 'assistant', text: 'z'.repeat(19_000), status: 'done' },
      { id: 'big3', role: 'assistant', text: 'w'.repeat(19_000), status: 'done' });
    const snapshot = await client.request<{ task: { messages: { text: string }[] } }>('task.get', { task: task.id });
    expect(snapshot.task.messages.map(message => message.text.length)).toEqual([20_026, 'I will run the tests.'.length, 19_000, 19_000, 19_000]);
  });

  it('limits how fast one phone can send requests', async () => {
    const setupResult = await setup();
    const { client } = await pairPhone(setupResult);
    const results = await Promise.allSettled(Array.from({ length: 80 }, () => client.request('ping')));
    expect(results.filter(result => result.status === 'rejected').length).toBeGreaterThan(0);
    expect((results.find(result => result.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ code: 'rate-limited' });
  });

  it('closes a session whose sealed message is tampered with', async () => {
    const setupResult = await setup();
    const { client } = await pairPhone(setupResult);
    client.writeRaw(Buffer.from([0, 20, ...Array.from({ length: 20 }, () => 7)]));
    expect(await client.closedSoon()).toBe(true);
  });
});

describe('network policy', () => {
  it('refuses connections from outside the shared networks', async () => {
    const { reachOf, allowedReach } = await import('../src/main/bridge/policy');
    expect(reachOf('::ffff:192.168.0.4')).toBe('lan');
    expect(reachOf('10.1.2.3')).toBe('lan');
    expect(reachOf('172.31.0.1')).toBe('lan');
    expect(reachOf('172.32.0.1')).toBe('outside');
    expect(reachOf('fe80::1%eth0')).toBe('lan');
    expect(reachOf('fd12::1')).toBe('lan');
    expect(reachOf('100.101.1.1')).toBe('tailnet');
    expect(reachOf('fd7a:115c:a1e0::1')).toBe('tailnet');
    expect(reachOf('8.8.8.8')).toBe('outside');
    expect(reachOf('2001:4860::8888')).toBe('outside');
    expect(allowedReach('tailnet', false)).toBe(false);
    expect(allowedReach('tailnet', true)).toBe(true);
    expect(allowedReach('outside', true)).toBe(false);
  });

  it('blocks an address after repeated failed handshakes', async () => {
    const { AddressGuard } = await import('../src/main/bridge/policy');
    let time = 0;
    const guard = new AddressGuard(() => time);
    for (let index = 0; index < 10; index++) guard.fail('10.0.0.9');
    expect(guard.admit('10.0.0.9')).toBe(false);
    expect(guard.admit('10.0.0.8')).toBe(true);
    time += 600_001;
    expect(guard.admit('10.0.0.9')).toBe(true);
  });

  it('matches folders by containment, not by name prefix', () => {
    expect(insideFolder('/work/site/src', '/work/site', false)).toBe(true);
    expect(insideFolder('/work/site', '/work/site', false)).toBe(true);
    expect(insideFolder('/work/site-evil', '/work/site', false)).toBe(false);
    expect(insideFolder('/work/site/../private', '/work/site', false)).toBe(false);
    expect(insideFolder('C:\\Work\\SITE\\src', 'c:\\work\\site', true)).toBe(process.platform === 'win32');
  });

  it('lets a phone in when the PC has IPv6 turned off', async () => {
    const listen = Server.prototype.listen, tried: unknown[] = [];
    const spy = vi.spyOn(Server.prototype, 'listen').mockImplementation(function (this: Server, options: ListenOptions, done: () => void) {
      tried.push(options.host);
      if (options.host === '::') {
        process.nextTick(() => this.emit('error', Object.assign(new Error('listen EAFNOSUPPORT'), { code: 'EAFNOSUPPORT' })));
        return this;
      }
      return listen.call(this, { ...options, host: '127.0.0.1' }, done);
    } as never);
    try {
      const current = await setup({}, undefined, {});
      expect(tried).toEqual(['::', '0.0.0.0']);
      expect(current.bridge.status()).toMatchObject({ listening: true });
      expect(current.bridge.status().error).toBeUndefined();
      expect((await pairPhone(current)).welcome.error).toBeUndefined();
    } finally { spy.mockRestore(); }
  });

  it('turns off and on, and lists only LAN addresses unless Tailscale is allowed', async () => {
    const setupResult = await setup();
    expect(setupResult.bridge.status()).toMatchObject({ listening: true, hosts: ['192.168.1.20'] });
    await setupResult.bridge.update({ tailnet: true });
    expect(setupResult.bridge.status().hosts).toEqual(['192.168.1.20', '100.100.1.2']);
    await setupResult.bridge.update({ enabled: false });
    expect(setupResult.bridge.status().listening).toBe(false);
    expect(() => setupResult.bridge.createOffer()).toThrow('Turn on phone access');
    expect(setupResult.saved.at(-1)).toMatchObject({ enabled: false, tailnet: true });
  });
});

export type { BridgeFolder };
