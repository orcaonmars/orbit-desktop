import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DeskClient } from '../src/main/bridge/client';
import type { LeadBridge, LeadPhoneView } from '../src/main/bridge/fleet-lead';
import { PhoneHost, type HostDeps } from '../src/main/bridge/host';
import { generateKeyPair } from '../src/main/bridge/noise';
import { decodeQr, parseRequest, ProtocolError } from '../src/main/bridge/protocol';
import { defaultBridgeConfig, DeskBridge } from '../src/main/bridge/server';
import { Workspace } from '../src/main/workspace';
import type { LeadRunView } from '../src/fleet-lead';

vi.mock('electron', () => ({ safeStorage: {} }));

const parse = (input: object) => parseRequest(Buffer.from(JSON.stringify({ id: 1, type: 'fleet.lead.act', ...input })));

it('needs the exact plan for a decision and takes nothing extra', () => {
  expect(parse({ run: 'r', action: 'approve', revision: 'p' })).toEqual({ id: 1, type: 'fleet.lead.act', run: 'r', action: 'approve', revision: 'p' });
  expect(parse({ run: 'r', action: 'decline', revision: 'p', note: 'Smaller' })).toMatchObject({ note: 'Smaller' });
  expect(parse({ run: 'r', action: 'stop' })).toMatchObject({ action: 'stop' });
  for (const input of [{}, { run: 'r' }, { action: 'stop' }, { run: 'r', action: 'approve' }, { run: 'r', action: 'decline' },
    { run: 'r', action: 'stop', revision: 'p' }, { run: 'r', action: 'continue', note: 'x' }, { run: 'r', action: 'approve', revision: 'p', note: 'x' },
    { run: 'r', action: 'decline', revision: 'p', note: 'x'.repeat(501) }, { run: 'r', action: 'apply' }, { run: 'r', action: 'dismiss' },
    { run: 'r', action: 'start' }, { run: 'r', action: 'approve', revision: 'p', full: true }]) {
    expect(() => parse(input), JSON.stringify(input)).toThrow(ProtocolError);
  }
});

let data: string, folder: string, shared: string, workspace: Workspace, bridge: DeskBridge, phone: DeskClient, run: LeadRunView | undefined;
let calls: unknown[][];
let lead: LeadBridge | undefined;

beforeEach(async () => {
  data = await mkdtemp(join(tmpdir(), 'orbit-bridge-lead-'));
  await mkdir(join(data, 'Receipts', 'inner'), { recursive: true });
  workspace = await Workspace.open(join(data, 'Receipts'));
  folder = workspace.directory;
  calls = [];
  run = { id: 'run-1', phase: 'plan-review', goal: 'Add a receipt column', folder, commit: 'a'.repeat(40), provider: 'openai', model: 'gpt-5-mini',
    capMicros: 2_000_000, spentMicros: 10_000, parallel: 2, turns: 20, minutes: 30, revision: 'plan-1', full: false, createdAt: 1,
    tasks: [{ number: 1, name: 'Add the column', scope: 'src', after: [], state: 'waiting', attempt: 0, note: 'private note', paths: ['src/a.md'], taskId: 'task-9' }],
    log: [{ seq: 1, at: 1, by: 'owner', kind: 'goal-set' }] };
  const record = (name: string) => async (...args: unknown[]) => { calls.push([name, ...args]); };
  lead = { status: () => ({ full: false, run }), approve: record('approve'), decline: record('decline'), resume: record('resume'), stop: record('stop') };
  const host = new PhoneHost({ name: () => 'Desktop', version: () => '1', allows: (path: string) => bridge.allows(path),
    fleet: { tasks: () => [], get lead() { return lead; } } } as unknown as HostDeps);
  bridge = new DeskBridge({ identity: generateKeyPair(), host, bind: '127.0.0.1', addresses: () => ['192.168.1.20'],
    config: { ...defaultBridgeConfig(), enabled: true, fleetAccess: true, port: 0 }, save: async () => undefined });
  await bridge.start();
  shared = (await bridge.addFolder(folder, 'Receipts', workspace.id)).id;
  const offer = decodeQr(bridge.createOffer().qr);
  phone = new DeskClient({ host: '127.0.0.1', port: bridge.port!, deskKey: offer.key, identity: generateKeyPair(), pair: { id: offer.pairing, code: offer.code } });
  await phone.connect();
});
afterEach(async () => {
  phone?.close();
  await bridge?.close();
  await rm(data, { recursive: true, force: true, maxRetries: 3 });
});
const hello = () => phone.request<Record<string, unknown>>('hello', { protocol: 1 });
const get = async () => (await phone.request<{ run?: LeadPhoneView }>('fleet.lead.get')).run;
const act = (input: object) => phone.request('fleet.lead.act', { run: 'run-1', ...input });

it('shows the plan without the path, worker notes or task ids, and approves exactly that plan', async () => {
  expect(await hello()).toMatchObject({ fleetLead: true });
  const view = (await get())!;
  expect(view).toMatchObject({ run: 'run-1', folder: 'Receipts', revision: 'plan-1', capUsd: 2, spentUsd: 0.01, tasks: [{ number: 1, name: 'Add the column', scope: 'src' }] });
  for (const hidden of [data, JSON.stringify(folder).slice(1, -1), 'private note', 'task-9', 'src/a.md']) expect(JSON.stringify(view)).not.toContain(hidden);
  await act({ action: 'approve', revision: 'plan-1' });
  expect(calls).toEqual([['approve', 'plan-1']]);
});

it('refuses a stale plan or an earlier run', async () => {
  await hello();
  await expect(act({ action: 'approve', revision: 'plan-0' })).rejects.toMatchObject({ code: 'denied' });
  await expect(act({ run: 'run-0', action: 'stop' })).rejects.toMatchObject({ code: 'not-found' });
  run = { ...run!, phase: 'running', revision: undefined };
  await expect(act({ action: 'approve', revision: 'plan-1' })).rejects.toMatchObject({ code: 'denied' });
  expect(calls).toEqual([]);
});

it.each([
  ['a hidden credential', { goal: 'Use password=hunter2222 to sign in' }],
  ['a shortened goal', { goal: 'g'.repeat(1001) }],
  ['a control character', { goal: 'Add a ‮column' }],
])('leaves approval to the PC when the phone cannot show all of it: %s', async (_name, change) => {
  await hello();
  run = { ...run!, ...change };
  const view = (await get())!;
  expect(view.reviewOnPc).toBe(true);
  expect(view.revision).toBeUndefined();
  expect(JSON.stringify(view)).not.toContain('hunter2222');
  for (const action of ['approve', 'decline']) await expect(act({ action, revision: 'plan-1' })).rejects.toMatchObject({ code: 'denied' });
  await act({ action: 'stop' });
  expect(calls).toEqual([['stop']]);
});

it('keeps local paths out of problems, decisions and refusals', async () => {
  await hello();
  run = { ...run!, phase: 'interrupted', revision: undefined, problem: `fatal: cannot change to '${folder}'`,
    log: [{ seq: 1, at: 1, by: 'orbit', kind: 'interrupted', detail: `Lost ${folder}` }, { seq: 2, at: 2, by: 'lead', kind: 'result-accepted', detail: 'src/new.md and/or test' }] };
  const view = (await get())!;
  expect(JSON.stringify(view)).not.toContain(JSON.stringify(folder).slice(1, -1));
  expect(view.log[1].detail).toBe('src/new.md and/or test');
  lead!.resume = async () => { throw new Error(`Cannot read ${folder}`); };
  await expect(act({ action: 'continue' })).rejects.toMatchObject({ code: 'denied', message: 'See the PC for details.' });
  lead!.resume = async () => { throw new Error('Your branch moved.'); };
  await expect(act({ action: 'continue' })).rejects.toMatchObject({ message: 'Your branch moved.' });
});

it('hides a run outside the exact shared folder, and stops at once when sharing ends', async () => {
  await hello();
  run = { ...run!, folder: join(folder, 'inner') };
  expect(await get()).toBeUndefined();
  await expect(act({ action: 'approve', revision: 'plan-1' })).rejects.toMatchObject({ code: 'not-found' });
  run = { ...run, folder };
  expect(await get()).toBeDefined();
  await bridge.removeFolder(shared);
  expect(await get()).toBeUndefined();
  await expect(act({ action: 'stop' })).rejects.toMatchObject({ code: 'not-found' });
  expect(calls).toEqual([]);
});

it('follows the Fleet access switch and reports a PC without the lead', async () => {
  await hello();
  await bridge.update({ fleetAccess: false });
  await expect(get()).rejects.toMatchObject({ code: 'fleet-disabled' });
  await expect(act({ action: 'approve', revision: 'plan-1' })).rejects.toMatchObject({ code: 'fleet-disabled' });
  await bridge.update({ fleetAccess: true });
  lead = undefined;
  expect(await hello()).not.toHaveProperty('fleetLead');
  await expect(get()).rejects.toMatchObject({ code: 'unsupported' });
  expect(calls).toEqual([]);
});

it('has no phone route to start a run, apply a result or switch on Full autonomy', async () => {
  await hello();
  for (const type of ['fleet.lead.start', 'fleet.lead.apply', 'fleet.lead.review', 'fleet.lead.full']) {
    await expect(phone.request(type, {})).rejects.toMatchObject({ code: expect.stringMatching(/unsupported|bad-request/) });
  }
});
