import { randomUUID } from 'node:crypto';
import { link, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DeskClient } from '../src/main/bridge/client';
import { fileReviewDialog } from '../src/main/bridge/file-review-dialog';
import type { ReviewFiles } from '../src/main/bridge/files';
import { generateKeyPair } from '../src/main/bridge/noise';
import { decodeQr, parseRequest, ProtocolError } from '../src/main/bridge/protocol';
import { defaultBridgeConfig, DeskBridge, type DeskHost } from '../src/main/bridge/server';
import { Workspace } from '../src/main/workspace';

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

it('parses only the selected folder, typed references and ticket fields', () => {
  const parse = (type: string, fields: object) => parseRequest(Buffer.from(JSON.stringify({ id: 1, type, ...fields })));
  const selected = { folder: 'project', folderName: 'Project' };
  const ref = randomUUID();
  expect(parse('files.list', { ...selected, directory: ref })).toHaveProperty('directory', ref);
  expect(parse('files.preview', { ...selected, file: ref })).toHaveProperty('file', ref);
  for (const fields of [{ file: 'notes.txt' }, { directory: ref }, { file: ref, path: 'notes.txt' }, { file: ref, approve: true }]) {
    expect(() => parse('files.preview', { ...selected, ...fields })).toThrow(ProtocolError);
  }
  expect(() => parse('files.list', { ...selected, directory: 'Notes' })).toThrow(ProtocolError);
  expect(() => parse('files.poll', { ticket: ref, extra: true })).toThrow(ProtocolError);
  expect(() => parse('files.cancel', { ticket: 'old' })).toThrow(ProtocolError);
});

it('requires a foreground owner, names the exact operation and device, and defaults to decline', async () => {
  let focused = false;
  const owner = { isFocused: () => focused, isMinimized: () => false, isVisible: () => true, isDestroyed: () => false };
  const show = vi.fn(async () => ({ response: 1 }));
  const review = fileReviewDialog(() => owner, show);
  const controller = new AbortController();
  const request = { fingerprint: '1234 5678', folder: 'Project', item: 'Notes/report.txt', preview: true, signal: controller.signal };
  expect(await review(request)).toBe(false);
  expect(show).not.toHaveBeenCalled();
  focused = true;
  expect(await review(request)).toBe(true);
  expect(show).toHaveBeenCalledWith(owner, expect.objectContaining({ cancelId: 0, defaultId: 0, buttons: ['Decline', 'Share once'],
    detail: expect.stringMatching(/1234 5678.*Project.*Notes\/report.txt.*16 KB/s), signal: controller.signal }));
  show.mockResolvedValueOnce({ response: 0 });
  expect(await review({ ...request, item: '', preview: false })).toBe(false);
  expect(show).toHaveBeenLastCalledWith(owner, expect.objectContaining({ detail: expect.stringContaining('names only') }));
  show.mockImplementationOnce(async () => { controller.abort(); return { response: 1 }; });
  expect(await review(request)).toBe(false);
});

type Receipt = { ticket: string; expiresInMs: number };
type Listing = { state: 'listed'; entries: { name: string; kind: string; ref: string }[]; limited: boolean };

describe('reviewed files over an encrypted loopback connection', () => {
  let data: string, project: string, now: number;
  let bridge: DeskBridge;
  let phone: DeskClient;
  let selected: { folder: string; folderName: string };
  let client: () => Promise<DeskClient>;
  const review = vi.fn<ReviewFiles>();
  const logs = vi.fn();

  beforeEach(async () => {
    data = await mkdtemp(join(tmpdir(), 'orbit-file-review-'));
    project = join(data, 'Project');
    await mkdir(project);
    await writeFile(join(project, 'notes.txt'), 'A small test note.');
    const workspace = await Workspace.open(project);
    now = Date.now();
    review.mockReset().mockResolvedValue(true);
    logs.mockClear();
    const host = { name: () => 'Desktop', version: () => '1' } as DeskHost;
    bridge = new DeskBridge({ identity: generateKeyPair(), host, bind: '127.0.0.1', addresses: () => ['192.168.1.20'],
      config: { ...defaultBridgeConfig(), enabled: true, port: 0, folders: [{ id: 'legacy', name: 'Old', path: join(data, 'Old') }] },
      reviewFiles: review, save: async () => undefined, now: () => now, log: logs });
    await bridge.start();
    const folder = await bridge.addFolder(workspace.directory, 'Project', workspace.id);
    selected = { folder: folder.id, folderName: folder.name };
    const offer = decodeQr(bridge.createOffer().qr);
    const options = { host: '127.0.0.1', port: bridge.port!, deskKey: offer.key, identity: generateKeyPair() };
    phone = new DeskClient({ ...options, pair: { id: offer.pairing, code: offer.code } });
    await phone.connect();
    const hello = await phone.request('hello', { protocol: 1 });
    const folders = [{ id: 'legacy', name: 'Old' }, { id: folder.id, name: 'Project', browse: true }];
    expect(hello).toMatchObject({ fileReview: true, folders });
    expect(await phone.request('folders.list')).toEqual(folders);
    client = async () => {
      const peer = new DeskClient(options);
      await peer.connect();
      await peer.request('hello', { protocol: 1 });
      return peer;
    };
  });

  afterEach(async () => {
    phone?.close();
    await bridge?.close();
    await rm(data, { recursive: true, force: true, maxRetries: 3 });
    vi.restoreAllMocks();
  });

  async function ask(fields: { directory?: string; file?: string } = {}) {
    const before = review.mock.calls.length;
    const result = await phone.request<Receipt>(fields.file ? 'files.preview' : 'files.list', { ...selected, ...fields });
    expect(result).toEqual({ ticket: expect.stringMatching(uuid), expiresInMs: 60_000 });
    await vi.waitFor(() => expect(review).toHaveBeenCalledTimes(before + 1), { interval: 5, timeout: 5000 });
    return { ticket: result.ticket };
  }

  async function list(directory?: string) {
    return phone.request<Listing>('files.poll', await ask({ directory }));
  }

  it('separates folder, subfolder and file reviews, returning only plain, explicitly collected results', async () => {
    await mkdir(join(project, 'Notes'));
    await writeFile(join(project, 'Notes', 'report.md'), 'Line one\n第二行');
    const listing = await list();
    expect(listing).toEqual({ state: 'listed', limited: false, entries: [
      { name: 'Notes', kind: 'folder', ref: expect.stringMatching(uuid) },
      { name: 'notes.txt', kind: 'file', ref: expect.stringMatching(uuid) },
    ] });
    const nested = await list(listing.entries[0].ref);
    expect(nested.entries).toEqual([{ name: 'report.md', kind: 'file', ref: expect.stringMatching(uuid) }]);
    const read = vi.spyOn(Workspace.prototype, 'text');
    const receipt = await ask({ file: nested.entries[0].ref });
    expect(read).not.toHaveBeenCalled();
    expect(review.mock.calls.map(([r]) => [r.folder, r.item, r.preview])).toEqual([
      ['Project', '', false], ['Project', 'Notes', false], ['Project', 'Notes/report.md', true],
    ]);
    expect(await phone.request('files.poll', receipt)).toEqual({ state: 'preview', name: 'report.md', text: 'Line one\n第二行' });
    expect(read).toHaveBeenCalledTimes(1);
    await expect(phone.request('files.poll', receipt)).rejects.toMatchObject({ code: 'not-found' });
    expect(phone.events).toEqual([]);
    expect(JSON.stringify(logs.mock.calls)).not.toMatch(/report|Line one|Project/);
  });

  it('keeps the connection responsive without listing while pending, and never shares on decline', async () => {
    let answer!: (approved: boolean) => void;
    review.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
    const scan = vi.spyOn(Workspace.prototype, 'list');
    const receipt = await ask();
    expect(await phone.request('files.poll', receipt)).toEqual({ state: 'pending' });
    expect(await phone.request('ping')).toEqual({});
    await expect(phone.request('files.list', selected)).rejects.toMatchObject({ code: 'busy' });
    answer(false);
    await expect(phone.request('files.poll', receipt)).rejects.toMatchObject({ code: 'denied' });
    expect(scan).not.toHaveBeenCalled();
  });

  it('lets one request wait for the owner at a time, and one request per connection', async () => {
    let answer!: (approved: boolean) => void;
    review.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
    const first = await ask();
    const peer = await client();
    try {
      await expect(peer.request('files.list', selected)).rejects.toMatchObject({ code: 'busy' });
      answer(true);
      // Once the owner has answered, another connection may ask, but this one still has a result to collect.
      const second = await vi.waitFor(() => peer.request<Receipt>('files.list', selected), { interval: 5, timeout: 5000 });
      expect(second.ticket).toMatch(uuid);
      await expect(phone.request('files.list', selected)).rejects.toMatchObject({ code: 'busy' });
      expect(await phone.request('files.poll', first)).toMatchObject({ state: 'listed' });
    } finally { peer.close(); }
  });

  it('lists 50 names at most, keeps names to 128 characters and skips a file with a second link', async () => {
    for (let index = 0; index < 49; index++) await writeFile(join(project, 'f' + String(index).padStart(2, '0') + '.txt'), 'x');
    expect((await list()).limited).toBe(false);
    await writeFile(join(project, 'f49.txt'), 'x');
    expect((await list()).limited).toBe(true);
    for (let index = 30; index < 50; index++) await rm(join(project, 'f' + index + '.txt'));
    await writeFile(join(project, 'a'.repeat(124) + '.txt'), 'x');
    await writeFile(join(project, 'b'.repeat(125) + '.txt'), 'x');
    await link(join(project, 'notes.txt'), join(project, 'f47-link.txt'));
    const names = (await list()).entries.map(entry => entry.name);
    expect(names).toContain('a'.repeat(124) + '.txt');
    expect(names).not.toContain('b'.repeat(125) + '.txt');
    expect(names).toContain('f29.txt');
    expect(names).not.toContain('notes.txt');
    expect(names).not.toContain('f47-link.txt');
  });

  it('expires or cancels the prompt and never applies a late decision to another ticket', async () => {
    let answer!: (approved: boolean) => void;
    review.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
    const old = await ask();
    expect(await phone.request('files.cancel', old)).toEqual({});
    expect(review.mock.calls[0][0].signal.aborted).toBe(true);
    const receipt = await ask();
    answer(true);
    await expect(phone.request('files.poll', old)).rejects.toMatchObject({ code: 'not-found' });
    now += 60_000;
    await expect(phone.request('files.poll', receipt)).rejects.toMatchObject({ code: 'not-found' });
    expect(review.mock.calls[1][0].signal.aborted).toBe(true);
  });

  it('refuses stale, ambiguous and unpinned shares without prompting', async () => {
    for (const fields of [{ ...selected, folderName: 'Different' }, { folder: 'legacy', folderName: 'Old' }]) {
      await expect(phone.request('files.list', fields)).rejects.toMatchObject({ code: 'denied' });
    }
    await bridge.addFolder(join(data, 'Second'), 'Project', '1:2');
    await expect(phone.request('files.list', selected)).rejects.toMatchObject({ code: 'denied' });
    expect(review).not.toHaveBeenCalled();
  });

  it('pins the selected disk folder and unchanged file throughout review', async () => {
    const file = (await list()).entries[0].ref;
    const receipt = await ask({ file });
    await writeFile(join(project, 'notes.txt'), 'Changed while waiting.');
    await expect(phone.request('files.poll', receipt)).rejects.toMatchObject({ code: 'denied' });
    const listing = await ask();
    await rename(project, join(data, 'Previous'));
    await mkdir(project);
    await expect(phone.request('files.poll', listing)).rejects.toMatchObject({ code: 'denied' });
  });

  it('isolates references and receipts even from another session with the same paired phone', async () => {
    const file = (await list()).entries[0].ref;
    await expect(phone.request('files.list', { ...selected, directory: file })).rejects.toMatchObject({ code: 'denied' });
    const ticket = await ask({ file });
    const peer = await client();
    await expect(peer.request('files.poll', ticket)).rejects.toMatchObject({ code: 'not-found' });
    await expect(peer.request('files.preview', { ...selected, file })).rejects.toMatchObject({ code: 'denied' });
    phone.close();
    phone = peer;
    await vi.waitFor(() => expect(review.mock.calls[1][0].signal.aborted).toBe(true));
    now += 300_000;
    await expect(phone.request('files.preview', { ...selected, file })).rejects.toMatchObject({ code: 'denied' });
  });

  it('invalidates the receipt during a pending read and aborts outstanding reviews on revocation', async () => {
    const file = (await list()).entries[0].ref;
    const receipt = await ask({ file });
    let finish!: (text: string) => void;
    const read = vi.spyOn(Workspace.prototype, 'text').mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const result = expect(phone.request('files.poll', receipt)).rejects.toMatchObject({ code: 'not-found' });
    await vi.waitFor(() => expect(read).toHaveBeenCalledOnce(), { timeout: 5000 });
    await expect(phone.request('files.poll', receipt)).rejects.toMatchObject({ code: 'not-found' });
    expect(read).toHaveBeenCalledOnce();
    await bridge.removeFolder(selected.folder);
    finish('No longer shared.');
    await result;
    await expect(phone.request('files.poll', receipt)).rejects.toMatchObject({ code: 'not-found' });
    const scope = await Workspace.open(project);
    selected.folder = (await bridge.addFolder(scope.directory, 'Project', scope.id)).id;
    await ask();
    await bridge.revoke(bridge.config.devices[0].id);
    expect(review.mock.calls.at(-1)![0].signal.aborted).toBe(true);
    expect(await phone.closedSoon()).toBe(true);
  });

  it('limits disclosure to supported, visible names and bounded UTF-8 text', async () => {
    await writeFile(join(project, 'large.md'), 'x'.repeat(16_385));
    await writeFile(join(project, 'sample.txt'), Buffer.from([255]));
    await writeFile(join(project, '.hidden.txt'), 'Hidden');
    await writeFile(join(project, 'picture.png'), 'Image');
    await writeFile(join(project, 'ignored.md'), 'Ignored');
    await writeFile(join(project, '.gitignore'), 'ignored.md');
    const result = await list();
    expect(result.entries.map(item => item.name)).toEqual(['notes.txt', 'sample.txt']);
    const receipt = await ask({ file: result.entries[1].ref });
    await expect(phone.request('files.poll', receipt)).rejects.toMatchObject({ code: 'denied' });
    now += 300_000;
    await expect(phone.request('files.preview', { ...selected, file: result.entries[0].ref })).rejects.toMatchObject({ code: 'denied' });
  });

  it('keeps declined bytes unread and refuses a pairing-shaped note even when approved', async () => {
    await writeFile(join(project, 'link.md'), 'orbit-desk:1:fixture');
    const file = (await list()).entries.find(entry => entry.name === 'link.md')!.ref;
    const read = vi.spyOn(Workspace.prototype, 'text');
    review.mockResolvedValueOnce(false);
    await expect(phone.request('files.poll', await ask({ file }))).rejects.toMatchObject({ code: 'denied' });
    expect(read).not.toHaveBeenCalled();
    await expect(phone.request('files.poll', await ask({ file }))).rejects.toMatchObject({ code: 'denied' });
    expect(read).toHaveBeenCalledOnce();
    expect(JSON.stringify(logs.mock.calls)).not.toContain('fixture');
  });

  it('bounds each listing and throttles repeated dialogs without blocking ping', async () => {
    await Promise.all(Array.from({ length: 51 }, (_, i) => writeFile(join(project, 'entry-' + i + '.txt'), 'Note')));
    const result = await list();
    expect(result.limited).toBe(true);
    expect(result.entries).toHaveLength(50);
    for (let i = 0; i < 3; i++) await phone.request('files.cancel', await ask());
    await expect(phone.request('files.list', selected)).rejects.toMatchObject({ code: 'rate-limited' });
    expect(await phone.request('ping')).toEqual({});
  });
});
