import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ safeStorage: {} }));
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });
import type { GithubWork } from '../src/github-work';
import { DeskClient } from '../src/main/bridge/client';
import { PhoneHost, type HostDeps } from '../src/main/bridge/host';
import { generateKeyPair } from '../src/main/bridge/noise';
import { decodeQr, parseRequest, ProtocolError } from '../src/main/bridge/protocol';
import type { PullPhoneReview, PullPhoneWork } from '../src/main/bridge/pulls';
import { defaultBridgeConfig, DeskBridge } from '../src/main/bridge/server';
import { parseBridgeConfig } from '../src/main/bridge/store';
import { GithubWorks } from '../src/main/github/work';
import { Workspace } from '../src/main/workspace';
import { check, openHub, openTeam } from './fixtures/github-hub';

let hub: Awaited<ReturnType<typeof openHub>>, works: GithubWorks, bridge: DeskBridge, phone: DeskClient, crew: ReturnType<typeof openTeam>, folder: { id: string; name: string; path: string; workspaceId: string };
let script: ((root: string) => Promise<unknown>)[];
const yes = async () => true, denied = { code: 'denied' };
const slow = { timeout: 30_000, interval: 20 };
const current = (): GithubWork => works.status().works.at(-1)!;
const until = (state: GithubWork['state']) => vi.waitFor(() => expect([current()?.state, current()?.problem]).toEqual([state, undefined]), slow);
const get = () => phone.request<{ works: PullPhoneWork[]; mayAllow?: boolean }>('fleet.pulls.get');
const review = () => phone.request<PullPhoneReview>('fleet.pulls.review', { work: current().id });
const allow = (name: string) => phone.request('fleet.pulls.allow', { work: current().id, review: name });

beforeEach(async () => {
  hub = await openHub();
  script = [root => writeFile(join(root, 'a.md'), 'right\n')];
  crew = openTeam(hub, [(root: string) => script[0]!(root), (root: string) => script[1]!(root)]);
  works = new GithubWorks({ directory: hub.data, pollMs: 20, workers: crew.workers });
  await works.load();
  await works.enable(hub.root, yes);
  const workspace = await Workspace.open(hub.root);
  folder = { id: 'receipts', name: 'Receipts', path: workspace.directory, workspaceId: workspace.id };
  const host = new PhoneHost({ name: () => 'Desktop', version: () => '1', allows: () => false, pulls: () => works } as unknown as HostDeps);
  bridge = new DeskBridge({ identity: generateKeyPair(), host, bind: '127.0.0.1', addresses: () => ['192.168.1.20'],
    config: { ...defaultBridgeConfig(), enabled: true, fleetAccess: true, approvePulls: true, port: 0, folders: [folder] }, save: async () => undefined });
  await bridge.start();
  const offer = decodeQr(bridge.createOffer().qr);
  phone = new DeskClient({ host: '127.0.0.1', port: bridge.port!, deskKey: offer.key, identity: generateKeyPair(), pair: { id: offer.pairing, code: offer.code } });
  await phone.connect();
  expect(await phone.request('hello', { protocol: 1 })).toMatchObject({ pullRequests: true });
});
afterEach(async () => { phone?.close(); await bridge?.close(); await works?.dispose(); vi.unstubAllEnvs(); await hub.close(); });

async function fixing() {
  const head = await hub.pull(1, { 'a.md': 'wrong\n' });
  await hub.set({ checks: { [head]: [check('test', 'FAILURE', 9, 7)] }, logs: { 7: 'test\tRun\t2026-01-01T00:00:00Z wrong\n' } });
  await works.fix(hub.root, { number: 1, head, use: { provider: 'ollama', model: 'coder' }, attempts: 2 });
  await until('review');
  return head;
}

it('is off by default and in older files, and has no request that starts or changes work', async () => {
  expect(defaultBridgeConfig().approvePulls).toBe(false);
  expect(parseBridgeConfig('{"fleetAccess":true,"approveResults":true,"approvePulls":"yes"}').approvePulls).toBe(false);
  expect(parseBridgeConfig('{"approvePulls":true}').approvePulls).toBe(true);
  const parse = (input: object) => parseRequest(Buffer.from(JSON.stringify({ id: 1, ...input })));
  expect(parse({ type: 'fleet.pulls.allow', work: 'w', review: 'r' })).toEqual({ id: 1, type: 'fleet.pulls.allow', work: 'w', review: 'r' });
  for (const input of [{ type: 'fleet.pulls.get', folder: 'x' }, { type: 'fleet.pulls.review' }, { type: 'fleet.pulls.allow', work: 'w' }, { type: 'fleet.pulls.allow', work: 'w', review: 'r', commit: 'c' }]) expect(() => parse(input), JSON.stringify(input)).toThrow(ProtocolError);
  for (const type of ['fleet.pulls.fix', 'fleet.pulls.merge', 'fleet.pulls.sendBack', 'fleet.pulls.resume']) await expect(phone.request(type, { work: 'w' })).rejects.toThrow();
});

it('shows a waiting fix in full and pushes it after a yes on the phone', async () => {
  const head = await fixing();
  expect(await get()).toEqual({ mayAllow: true, works: [{ id: current().id, folder: 'Receipts', repo: 'museum/receipts', kind: 'fix', state: 'review', at: 0, attempt: 1, attempts: 2, asks: 'push', items: [{ number: 1, title: 'Change 1', step: 'review' }] }] });
  const shown = await review();
  expect(shown).toMatchObject({ kind: 'push', number: 1, branch: 'change-1', base: 'main', from: head.slice(0, 12), files: [{ path: 'a.md', patch: expect.stringContaining('-wrong\n+right') }], review: expect.any(String) });
  expect(JSON.stringify([shown, await get()])).not.toContain(hub.directory.replaceAll('\\', '\\\\'));
  await expect(allow('another')).rejects.toMatchObject(denied);
  expect([hub.head('change-1'), current().state]).toEqual([head, 'review']);
  const commit = current().items[0]!.commit!;
  const answers = await Promise.allSettled([allow(shown.review!), allow(shown.review!)]);
  expect(answers.map(answer => answer.status).sort()).toEqual(['fulfilled', 'rejected']);
  await until('done');
  expect(hub.head('change-1')).toBe(commit);
  expect(current().log.map(entry => entry.kind)).toContain('phone-allowed');
});

it('refuses without the setting, without Fleet access and for a folder that isn’t shared', async () => {
  const head = await fixing(), name = (await review()).review!;
  await bridge.update({ approvePulls: false });
  expect(await get()).not.toHaveProperty('mayAllow');
  expect((await get()).works).toHaveLength(1);
  await expect(review()).rejects.toMatchObject(denied);
  await expect(allow(name)).rejects.toMatchObject(denied);
  await bridge.update({ approvePulls: true, fleetAccess: false });
  for (const ask of [get, review, () => allow(name)]) await expect(ask()).rejects.toMatchObject({ code: 'fleet-disabled' });
  await bridge.update({ fleetAccess: true });
  await bridge.removeFolder(folder.id);
  expect((await get()).works).toEqual([]);
  await expect(review()).rejects.toMatchObject(denied);
  await expect(allow(name)).rejects.toMatchObject(denied);
  expect(hub.head('change-1')).toBe(head);
});

it('stops when the setting is turned off while the PC checks the answer', async () => {
  const head = await fixing(), name = (await review()).review!, real = works.review.bind(works);
  vi.spyOn(works, 'review').mockImplementation(async id => { const found = await real(id); await bridge.update({ approvePulls: false }); return found; });
  await expect(allow(name)).rejects.toMatchObject(denied);
  expect([hub.head('change-1'), current().state]).toEqual([head, 'review']);
});

it.each([['a key in the text', 'a.md', 'password = hunter2hunter2\n'], ['a file that may hold keys', '.env', 'A=1\n'], ['text that isn’t what it looks like', 'a.md', 'right ‮ thgir\n'], ['a file without text', 'photo.bin', '\0\0']])('leaves %s to the PC', async (_why, path, text) => {
  script = [root => writeFile(join(root, path), text)];
  await fixing();
  const shown = await review();
  expect(shown).toMatchObject({ onPc: true });
  expect(shown.review).toBeUndefined();
  expect(JSON.stringify(shown)).not.toContain('hunter2');
});

it('refuses a yes to a fix that was sent back on the PC', async () => {
  script = [root => writeFile(join(root, 'a.md'), 'right\n'), root => writeFile(join(root, 'a.md'), 'better\n')];
  const head = await fixing(), name = (await review()).review!;
  await works.sendBack(current().id, current().items[0]!.commit, 'Better');
  await until('review');
  await expect(allow(name)).rejects.toMatchObject(denied);
  expect(hub.head('change-1')).toBe(head);
});

it('allows one merge of a list, for exactly the commit it showed', async () => {
  const head = await hub.pull(1, { 'a.md': 'a\n' });
  await works.mergeList(hub.root, { pulls: [{ number: 1, head }], method: 'squash', each: true }, yes);
  await until('review');
  expect((await get()).works[0]).toMatchObject({ asks: 'merge', kind: 'list' });
  const shown = await review();
  expect(shown).toMatchObject({ kind: 'merge', method: 'squash', checks: 'passed', commit: head.slice(0, 12), review: expect.any(String) });
  expect(shown.files).toBeUndefined();
  await allow(shown.review!);
  await until('done');
  expect(hub.remote('show', 'main:a.md')).toBe('a');
});
