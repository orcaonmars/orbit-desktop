import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DeskClient } from '../src/main/bridge/client';
import { PhoneHost, startPhoneFleet, type HostDeps } from '../src/main/bridge/host';
import { generateKeyPair } from '../src/main/bridge/noise';
import { decodeQr, parseRequest, ProtocolError, type FleetTaskView, type FolderView } from '../src/main/bridge/protocol';
import { defaultBridgeConfig, DeskBridge } from '../src/main/bridge/server';
import { parseBridgeConfig } from '../src/main/bridge/store';
import { FleetService } from '../src/main/fleet/service';
import { sanitizeTask } from '../src/main/fleet/store';
import * as providers from '../src/main/provider';
import { Workspace } from '../src/main/workspace';

vi.mock('electron', () => ({ safeStorage: {} }));

const draft = { goal: 'Review the notes', folder: 'project', folderName: 'Project', model: 'local' };

it('accepts only explicit selections and bounded limits, not extra permissions', () => {
  const request = (extra: Record<string, unknown>) =>
    parseRequest(Buffer.from(JSON.stringify({ id: 1, type: 'fleet.startShared', ...draft, ...extra })));
  expect(request({ maxTurns: 200, budgetHours: 0.1 })).toMatchObject({ ...draft, provider: 'any', maxTurns: 200, budgetHours: 0.1 });
  expect(request({ spendCapUsd: 2.5 })).toMatchObject({ ...draft, spendCapUsd: 2.5 });
  for (const extra of [{ folder: '' }, { folderName: undefined }, { workspace: 'other' }, { autonomy: 'auto' }, { separate: true },
    { browse: 'allow' }, { maxTurns: 0 }, { maxTurns: 1.5 }, { maxTurns: 201 }, { budgetHours: 0 }, { budgetHours: 73 },
    { spendCapUsd: 0 }, { spendCapUsd: 0.001 }, { spendCapUsd: 1001 }, { spendCapUsd: '2' }]) {
    expect(() => request(extra)).toThrow(ProtocolError);
  }
});

describe('explicit Fleet folders over a paired connection', () => {
  let data: string;
  let workspace: Workspace;
  let fleet: FleetService;
  let bridge: DeskBridge;
  let phone: DeskClient;
  let request: typeof draft;

  beforeEach(async () => {
    data = await mkdtemp(join(tmpdir(), 'orbit-shared-fleet-'));
    await mkdir(join(data, 'Project'));
    workspace = await Workspace.open(join(data, 'Project'));
    // Use the real queue but never start its timer or contact a provider.
    fleet = new FleetService({ directory: data, userData: data,
      secrets: { read: async () => '', store: async () => undefined, forget: async () => undefined } });
    const host = new PhoneHost({
      name: () => 'Desktop', version: () => '1', allows: path => bridge.allows(path),
      fleet: {
        tasks: () => fleet.snapshot().tasks,
        start: input => startPhoneFleet(input, false, task => fleet.createTask(task)),
        startShared: (input, grant) => fleet.createSharedTask(input, grant),
        control: (id, action) => fleet.control(id, action),
        steer: (id, text) => fleet.steer(id, text),
        answer: (id, text, revision) => fleet.answer(id, text, revision),
      },
    } as HostDeps);
    bridge = new DeskBridge({ identity: generateKeyPair(), host, bind: '127.0.0.1', addresses: () => ['192.168.1.20'],
      config: { ...defaultBridgeConfig(), enabled: true, fleetAccess: true, port: 0,
        folders: [{ id: 'legacy', name: 'Old', path: join(data, 'Old') }] },
      save: async () => undefined });
    await bridge.start();
    const folder = await bridge.addFolder(workspace.directory, 'Project', workspace.id);
    request = { ...draft, folder: folder.id };
    const offer = decodeQr(bridge.createOffer().qr);
    phone = new DeskClient({ host: '127.0.0.1', port: bridge.port!, deskKey: offer.key, identity: generateKeyPair(),
      pair: { id: offer.pairing, code: offer.code } });
    await phone.connect();
    await phone.request('hello', { protocol: 1 });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    phone?.close();
    await bridge?.close();
    await fleet?.dispose();
    await rm(data, { recursive: true, force: true, maxRetries: 3 });
  });

  it('runs a capped text start through the production adapter and pauses before another provider turn', async () => {
    const stream = vi.spyOn(providers, 'streamChat').mockImplementation(async (...args) => {
      args[9]?.usage?.({ total: 25, credits: 0.03 });
      return { content: 'Reviewed the first part of the report. More notes remain.\nSTATUS: CONTINUE', tokens: 25, calls: [] };
    });
    await fleet.start();
    await fleet.addKeys({ provider: 'openrouter', text: 'offline-fixture-not-a-real-key' });
    const text = { goal: draft.goal, model: 'fixture', provider: 'openrouter' };
    const view = await phone.request<FleetTaskView>('fleet.startCappedText', { ...text, spendCapUsd: 0.02 });
    await vi.waitFor(() => expect(fleet.snapshot().tasks[0]).toMatchObject({ id: view.id, autonomy: 'review',
      status: 'paused', spendCapMicros: 20_000, spentMicros: 30_000 }), { timeout: 4000 });
    await expect(phone.request('fleet.control', { task: view.id, action: 'resume' })).rejects.toThrow();
    expect(stream).toHaveBeenCalledTimes(1);
    const [task] = fleet.snapshot().tasks;
    for (const field of ['workspace', 'readPage', 'browse', 'worktree']) expect(task).not.toHaveProperty(field, expect.anything());
    expect((await phone.request<FleetTaskView>('fleet.start', text)).id).not.toBe(view.id);
    expect(fleet.snapshot().tasks.find(other => other.id !== view.id)?.spendCapMicros).toBeUndefined();
  });

  it('does not create a capped task without a valid limit or with a folder or a page', async () => {
    const text = { goal: draft.goal, model: 'fixture' };
    for (const extra of [{}, { spendCapUsd: null }, { spendCapUsd: '2' }, { spendCapUsd: 0 }, { spendCapUsd: 0.009 },
      { spendCapUsd: 1001 }, { spendCapUsd: 2, folder: 'project' }, { spendCapUsd: 2, readPage: 'https://example.com/' },
      { spendCapUsd: 2, autonomy: 'auto' }]) {
      await expect(phone.request('fleet.startCappedText', { ...text, ...extra })).rejects.toMatchObject({ code: 'bad-request' });
    }
    await expect(phone.request('fleet.start', { ...text, spendCapUsd: 2 })).rejects.toMatchObject({ code: 'bad-request' });
    await bridge.update({ fleetAccess: false });
    await expect(phone.request('fleet.startCappedText', { ...text, spendCapUsd: 2 })).rejects.toMatchObject({ code: 'fleet-disabled' });
    expect(fleet.snapshot().tasks).toHaveLength(0);
  });

  it('shares the same per-phone start limit as uncapped starts', async () => {
    const text = { goal: draft.goal, model: 'fixture' };
    for (let i = 0; i < 5; i++) await phone.request('fleet.start', text);
    await phone.request('fleet.startCappedText', { ...text, spendCapUsd: 0.01 });
    await expect(phone.request('fleet.startCappedText', { ...text, spendCapUsd: 1000 })).rejects.toMatchObject({ code: 'rate-limited' });
    await expect(phone.request('fleet.start', text)).rejects.toMatchObject({ code: 'rate-limited' });
    expect(fleet.snapshot().tasks).toHaveLength(6);
  });

  it('pins the selected folder, grants review only, and hides the path and disk identity', async () => {
    expect(parseBridgeConfig(JSON.stringify(bridge.config)).folders[1].workspaceId).toBe(workspace.id);
    expect(await phone.request('folders.list')).toEqual([{ id: 'legacy', name: 'Old' }, { id: request.folder, name: 'Project', fleet: true }]);
    const result = await phone.request<FleetTaskView>('fleet.startShared', { ...request, maxTurns: 9, budgetHours: 0.5, spendCapUsd: 3 });
    expect(result).toMatchObject({ status: 'queued', maxTurns: 9 });
    expect(result).not.toHaveProperty('workspace');
    expect(result).not.toHaveProperty('workspaceId');
    const [task] = fleet.snapshot().tasks;
    expect(task).toMatchObject({ id: result.id, workspace: workspace.directory, workspaceId: workspace.id, autonomy: 'review', budgetMs: 1_800_000,
      spendCapMicros: 3_000_000, spentMicros: 0 });
    expect(task.browse).toBeUndefined();
    expect(task.worktree).toBeUndefined();
    await bridge.removeFolder(request.folder);
    expect(await phone.request('fleet.list')).toEqual([]);
    await expect(phone.request('fleet.control', { task: task.id, action: 'resume' })).rejects.toMatchObject({ code: 'not-found' });
  });

  it('keeps a task private after its separate copy ends, also after a restart', async () => {
    const make = async (folder: string) => {
      await mkdir(folder, { recursive: true });
      const git = (...args: string[]) => execFileSync('git', args, { cwd: folder, stdio: 'ignore' });
      git('init', '--quiet');
      git('-c', 'user.name=Orcaonmars', '-c', 'user.email=orcaonmars@users.noreply.github.com', 'commit', '--quiet', '--allow-empty', '-m', 'Start');
      return fleet.createTask({ goal: 'Work in ' + folder, provider: 'any', model: 'm', workspace: folder, separate: true });
    };
    const hidden = await make(join(data, 'Private'));
    const shared = await make(workspace.directory);
    const { source } = hidden.worktree!;
    const listed = async () => (await phone.request<FleetTaskView[]>('fleet.list')).map(task => task.id);
    expect(await listed()).toEqual([shared.id]);
    for (const task of [hidden, shared]) {
      fleet.control(task.id, 'stop');
      await fleet.finishCopy(task.id, 'keep');
    }
    expect(await listed()).toEqual([shared.id]);
    await expect(phone.request('fleet.control', { task: hidden.id, action: 'stop' })).rejects.toMatchObject({ code: 'not-found' });

    const saved = JSON.parse(JSON.stringify(fleet.snapshot().tasks.find(task => task.id === hidden.id)));
    expect(sanitizeTask(saved)?.endedSource).toBe(source);
    delete saved.endedSource;
    expect(sanitizeTask(saved)?.endedSource).toBe('');
    expect(sanitizeTask({ ...saved, healthNote: 'The goal is complete.' })).not.toHaveProperty('endedSource');
  }, 30_000);

  it('does not substitute an old, stale, ambiguous or unselected folder', async () => {
    for (const extra of [{ folder: 'legacy', folderName: 'Old' }, { folderName: 'Other' }, { folder: 'unknown' }]) {
      await expect(phone.request('fleet.startShared', { ...request, ...extra })).rejects.toMatchObject({ code: 'denied' });
    }
    await bridge.addFolder(join(data, 'Other'), 'Project', '1:2');
    const folders = await phone.request<FolderView[]>('folders.list');
    expect(folders.every(folder => !folder.fleet)).toBe(true);
    await expect(phone.request('fleet.startShared', request)).rejects.toMatchObject({ code: 'denied' });
    expect(fleet.snapshot().tasks).toHaveLength(0);
    await phone.request('fleet.start', { goal: draft.goal, model: draft.model });
    expect(fleet.snapshot().tasks[0].workspace).toBeUndefined();
  });

  it('does not offer a truncated label for a folder start', async () => {
    const name = 'p'.repeat(81);
    const folder = await bridge.addFolder(join(data, name), name, '1:3');
    const folders = await phone.request<FolderView[]>('folders.list');
    const view = folders.find(entry => entry.id === folder.id)!;
    expect(view.name).toHaveLength(80);
    expect(view.fleet).toBeUndefined();
    await expect(phone.request('fleet.startShared', { ...request, folder: view.id, folderName: view.name })).rejects.toMatchObject({ code: 'denied' });
    expect(fleet.snapshot().tasks).toHaveLength(0);
  });

  it('refuses the replacement when a different directory occupies the approved path', async () => {
    await rename(workspace.directory, join(data, 'Prior'));
    await mkdir(workspace.directory);
    await expect(phone.request('fleet.startShared', request)).rejects.toMatchObject({ code: 'denied' });
    expect(fleet.snapshot().tasks).toHaveLength(0);
  });

  it.each(['remove', 'toggle', 'revoke'])('rechecks an in-flight grant after the folder opens: %s', async change => {
    const start = vi.spyOn(fleet, 'createSharedTask');
    const open = Workspace.open;
    const check = vi.spyOn(Workspace, 'open').mockImplementationOnce(async (path, id) => {
      const result = await open(path, id);
      if (change === 'remove') await bridge.removeFolder(request.folder);
      else if (change === 'revoke') await bridge.revoke(bridge.config.devices[0].id);
      else {
        await bridge.update({ fleetAccess: false });
        await bridge.update({ fleetAccess: true });
      }
      return result;
    });
    const response = phone.request('fleet.startShared', request);
    if (change === 'revoke') await expect(response).rejects.toThrow('closed');
    else await expect(response).rejects.toMatchObject({ code: 'denied' });
    expect(check).toHaveBeenCalledWith(workspace.directory, workspace.id);
    await expect(start.mock.results[0].value).rejects.toThrow('shared folder changed');
    expect(fleet.snapshot().tasks).toHaveLength(0);
  });
});
