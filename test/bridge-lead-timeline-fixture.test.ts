import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { DeskClient } from '../src/main/bridge/client';
import { PhoneHost, type HostDeps } from '../src/main/bridge/host';
import { generateKeyPair, type KeyPair } from '../src/main/bridge/noise';
import { decodeQr } from '../src/main/bridge/protocol';
import { defaultBridgeConfig, DeskBridge } from '../src/main/bridge/server';
import { createLeadCoordinator, proposeLeadAttempt } from '../src/main/fleet/lead-coordinator';
import { projectLeadTimeline } from '../src/main/fleet/lead-projection';
import { createLeadRun, reduceLeadRun } from '../src/main/fleet/lead-reducer';

const read = 'fleet.lead.timeline';
const job = { job: 'synthetic-lead-job', revision: 1 };
const shared = { id: 'synthetic-share', name: 'FixtureProject', path: join(tmpdir(), 'FixtureProject'), workspaceId: '1:2' };
const plan = { goal: 'Review fixture notes', folder: shared.path, parallel: 2, turns: 8, minutes: 15,
  tasks: [{ name: 'Check guide', scope: 'guide', after: [] }, { name: 'Check examples', scope: 'examples', after: [] }] };
const caps = [{ id: 'fixture-guide', capMicros: 40 }, { id: 'fixture-examples', capMicros: 40 }];
const unavailable = { version: 1, timeline: { state: 'unavailable' } };

function states() {
  const draft = createLeadRun({ ...job, plan, now: 1000, deadline: 2000 })!;
  const waiting = createLeadCoordinator(reduceLeadRun(draft, { ...job, now: 1001, type: 'approve-plan' }), 80, caps)!;
  const attempt = proposeLeadAttempt(waiting, { ...job, task: 1, attempt: 1, attemptId: 'synthetic-attempt', now: 1002, quoteMicros: 4 });
  if (attempt.status !== 'reserved') throw new Error('Expected a fixture reservation.');
  return { waiting, reserved: attempt.state };
}

function barrier() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}

async function harness(withFixture = true) {
  const { waiting, reserved } = states();
  let current: Readonly<{ coordinator: typeof waiting; waitForRead?: () => Promise<void> }> = Object.freeze({ coordinator: waiting });
  const identity = generateKeyPair(), selected = generateKeyPair();
  const mutate = vi.fn((): never => { throw new Error('The lead timeline cannot mutate tasks.'); });
  const mutateAsync = async () => mutate();
  const list = vi.fn(() => []);
  const listThreads = vi.fn(() => []);
  const save = vi.fn(async () => undefined);
  const deps: HostDeps = {
    name: () => 'Fixture PC', version: () => '0.3.0', threads: listThreads, busy: () => false, allows: () => false,
    create: mutateAsync, send: mutateAsync, act: mutateAsync, decide: mutateAsync, stop: mutate, publish: mutate,
    fleet: { tasks: list, start: mutateAsync, startShared: mutateAsync, control: mutate, steer: mutate, answer: mutate },
  };
  const source = Object.freeze({ deviceKey: selected.publicKey.toString('base64url'),
    folderId: shared.id, workspaceId: shared.workspaceId, current: () => current });
  const bridge = new DeskBridge({ identity, host: new PhoneHost(deps), bind: '127.0.0.1', addresses: () => [], save,
    config: { ...defaultBridgeConfig(), enabled: true, fleetAccess: true, port: 0, folders: [shared] },
    ...(withFixture ? { fixtureLeadTimeline: source } : {}) });
  const phones: DeskClient[] = [];
  await bridge.start();
  return {
    bridge, waiting, reserved, mutate, list, listThreads, save,
    select(coordinator: typeof waiting, waitForRead?: () => Promise<void>) {
      current = Object.freeze({ coordinator, waitForRead });
    },
    async connect(key: KeyPair = selected) {
      const offer = decodeQr(bridge.createOffer().qr);
      const phone = new DeskClient({ host: '127.0.0.1', port: bridge.port!, deskKey: offer.key, identity: key,
        pair: { id: offer.pairing, code: offer.code } });
      phones.push(phone);
      const welcome = await phone.connect();
      expect(welcome.error).toBeUndefined();
      return { phone, welcome };
    },
    async pair(key: KeyPair = selected) {
      const { phone, welcome } = await this.connect(key);
      const hello = await phone.request('hello', { protocol: 1 });
      expect(hello).toMatchObject({ protocol: 1, device: { id: welcome.device } });
      return { phone, hello, device: welcome.device as string };
    },
    async close() {
      phones.forEach(phone => phone.close());
      await bridge.close();
    },
  };
}

describe('Fleet lead timeline over the isolated authenticated bridge', () => {
  it('refuses the selected key before the authenticated hello completes', async () => {
    const fixture = await harness();
    try {
      const { phone } = await fixture.connect();
      await expect(phone.request(read)).rejects.toThrow('closed');
      expect(fixture.bridge.config.devices).toEqual([]);
      expect(fixture.save).not.toHaveBeenCalled();
      expect(fixture.list).not.toHaveBeenCalled();
      expect(fixture.mutate).not.toHaveBeenCalled();
      expect(phone.events).toEqual([]);
    } finally { await fixture.close(); }
  });

  it('keeps the ordinary bridge unsupported without falling back or changing legacy reads', async () => {
    const fixture = await harness(false);
    try {
      const { phone, hello } = await fixture.pair();
      const saves = fixture.save.mock.calls.length;
      expect(hello).not.toHaveProperty('fleetLeadTimeline');
      await expect(phone.request(read)).rejects.toMatchObject({ code: 'unsupported' });
      await expect(phone.request(read, { task: job.job })).rejects.toMatchObject({ code: 'unsupported' });
      expect(fixture.list).not.toHaveBeenCalled();
      expect(fixture.listThreads).not.toHaveBeenCalled();
      expect(fixture.mutate).not.toHaveBeenCalled();
      expect(fixture.save).toHaveBeenCalledTimes(saves);
      expect(phone.events).toEqual([]);
      await expect(phone.request('ping')).resolves.toEqual({});
      await expect(phone.request('fleet.list')).resolves.toEqual([]);
      expect(fixture.list).toHaveBeenCalledTimes(1);
    } finally { await fixture.close(); }
  });

  it('delivers only the exact selected projection and a fresh display revision on change', async () => {
    const fixture = await harness();
    try {
      const { phone, hello } = await fixture.pair();
      const other = await fixture.pair(generateKeyPair());
      const saves = fixture.save.mock.calls.length;
      expect(hello).toHaveProperty('fleetLeadTimeline', true);
      expect(other.hello).not.toHaveProperty('fleetLeadTimeline');
      await expect(other.phone.request(read)).resolves.toEqual(unavailable);
      for (const extra of [{ job: job.job }, { folder: shared.id }, { path: shared.path }, { approval: 'fixture' }]) {
        await expect(phone.request(read, extra)).rejects.toMatchObject({ code: 'bad-request' });
      }
      const first = await phone.request<{ revision: string }>(read);
      expect(first).toEqual({ version: 1, revision: expect.stringMatching(/^[a-f0-9]{32}$/),
        timeline: projectLeadTimeline(fixture.waiting) });
      await expect(phone.request(read)).resolves.toEqual(first);
      fixture.select(fixture.reserved);
      const next = await phone.request<{ revision: string }>(read);
      expect(next).toEqual({ version: 1, revision: expect.stringMatching(/^[a-f0-9]{32}$/),
        timeline: projectLeadTimeline(fixture.reserved) });
      expect(next.revision).not.toBe(first.revision);
      expect(fixture.list).not.toHaveBeenCalled();
      expect(fixture.listThreads).not.toHaveBeenCalled();
      expect(fixture.mutate).not.toHaveBeenCalled();
      expect(fixture.save).toHaveBeenCalledTimes(saves);
      expect([phone.events, other.phone.events]).toEqual([[], []]);
      await fixture.bridge.update({ fleetAccess: false });
      await expect(phone.request(read)).resolves.toEqual(unavailable);
      await expect(phone.request('hello', { protocol: 1 })).resolves.not.toHaveProperty('fleetLeadTimeline');
    } finally { await fixture.close(); }
  });

  it.each(['selection', 'share', 'toggle', 'revoke'] as const)('drops a held read before send when %s changes', async change => {
    const fixture = await harness();
    const entered = barrier(), release = barrier();
    try {
      const { phone, device } = await fixture.pair();
      fixture.select(fixture.waiting, () => { entered.release(); return release.promise; });
      const result = phone.request(read).then(value => ({ value }), (error: unknown) => ({ error }));
      await entered.promise;
      if (change === 'selection') fixture.select(fixture.reserved);
      if (change === 'share') await fixture.bridge.removeFolder(shared.id);
      if (change === 'toggle') {
        await fixture.bridge.update({ fleetAccess: false });
        await fixture.bridge.update({ fleetAccess: true });
      }
      if (change === 'revoke') await fixture.bridge.revoke(device);
      release.release();
      if (change === 'revoke') expect(await result).toEqual({ error: expect.objectContaining({ message: 'closed' }) });
      else expect(await result).toEqual({ value: unavailable });
      if (change === 'selection') await expect(phone.request(read)).resolves.toEqual({ version: 1,
        revision: expect.stringMatching(/^[a-f0-9]{32}$/), timeline: projectLeadTimeline(fixture.reserved) });
      expect(fixture.list).not.toHaveBeenCalled();
      expect(fixture.listThreads).not.toHaveBeenCalled();
      expect(fixture.mutate).not.toHaveBeenCalled();
      expect(phone.events).toEqual([]);
    } finally { release.release(); await fixture.close(); }
  });
});
