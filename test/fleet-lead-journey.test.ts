import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LeadBridge, LeadPhoneReview, LeadPhoneView } from '../src/main/bridge/fleet-lead';
import type { LeadPhoneOffer } from '../src/main/bridge/lead-start';
import { DeskClient } from '../src/main/bridge/client';
import { PhoneHost, type HostDeps } from '../src/main/bridge/host';
import { generateKeyPair } from '../src/main/bridge/noise';
import { decodeQr } from '../src/main/bridge/protocol';
import { defaultBridgeConfig, DeskBridge } from '../src/main/bridge/server';
import { FleetService } from '../src/main/fleet/service';
import { Workspace } from '../src/main/workspace';

vi.mock('electron', () => ({ safeStorage: {} }));

/** The whole way with nothing replaced but the provider's answers: goal, plan, guidance, failure, another try, review and apply, all from the phone after the start. */
let directory: string, root: string, service: FleetService, bridge: DeskBridge, phone: DeskClient;
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
type Body = { messages: { role: string; content: string }[]; tools?: unknown[] };

const stream = (delta: object) => new Response('data: ' + JSON.stringify({ model: 'served-by-fake', choices: [{ delta }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }) + '\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
const call = (name: string, input: object) => stream({ tool_calls: [{ index: 0, id: 'call-1', function: { name, arguments: JSON.stringify(input) } }] });

beforeEach(async () => {
  directory = await realpath(await mkdtemp(join(tmpdir(), 'orbit-lead-journey-')));
  root = join(directory, 'Receipts');
  const data = join(directory, 'data');
  await mkdir(data);
  for (const scope of ['src', 'test']) await mkdir(join(root, scope), { recursive: true });
  git('init', '--quiet', '--initial-branch=main');
  git('config', 'user.name', 'Orcaonmars');
  git('config', 'user.email', '338427511+orcaonmars@users.noreply.github.com');
  git('config', 'core.autocrlf', 'false');
  for (const scope of ['src', 'test']) await writeFile(join(root, scope, 'notes.md'), 'first line\n');
  git('add', '-A');
  git('commit', '--quiet', '-m', 'First column');
  const saved = new Map<string, string>();
  service = new FleetService({ directory: data, userData: data, picture: bytes => Buffer.from('small ' + bytes), secrets: {
    store: async (id, secret) => { saved.set(id, secret); }, read: async id => saved.get(id)!, forget: async id => { saved.delete(id); } } });
  await service.start();
  service.lead.picked(root);
  const { lead } = service;
  const phoneLead: LeadBridge = {
    status: () => lead.status(), approve: revision => lead.approve(revision, 'phone'), decline: (revision, note) => lead.decline(revision, 'phone', note),
    assign: (revision, task, model) => lead.assign(revision, task, model, 'phone'), raiseCap: (task, raise) => lead.raiseCap(task, raise, 'phone'),
    resume: () => lead.resume('phone'), stop: () => lead.stop('phone'), steer: (note, task) => lead.steer(note, task, 'phone'), retry: note => lead.retry(note, 'phone'),
    closing: () => lead.closing(), startShared: (input, grant, cleared, picture) => lead.startShared(input, grant, cleared, picture), get looks() { return lead.looks; },
    review: () => lead.review(), apply: (review, allowed) => lead.apply(review, async () => allowed(), 'phone'),
    sendBack: (task, note, output) => lead.sendBack(task, note, output, 'phone'), comment: (file, line, note) => lead.comment(file, line, note, 'phone'),
  };
  const host = new PhoneHost({ name: () => 'Desktop', version: () => '1', allows: (path: string) => bridge.allows(path), fleet: { tasks: () => [], lead: phoneLead } } as unknown as HostDeps);
  bridge = new DeskBridge({ identity: generateKeyPair(), host, bind: '127.0.0.1', addresses: () => ['192.168.1.20'],
    config: { ...defaultBridgeConfig(), enabled: true, fleetAccess: true, port: 0 }, save: async () => undefined });
  await bridge.start();
  const workspace = await Workspace.open(root);
  await bridge.addFolder(workspace.directory, 'Receipts', workspace.id);
  const offer = decodeQr(bridge.createOffer().qr);
  phone = new DeskClient({ host: '127.0.0.1', port: bridge.port!, deskKey: offer.key, identity: generateKeyPair(), pair: { id: offer.pairing, code: offer.code } });
  await phone.connect();
});
afterEach(async () => {
  phone?.close();
  await bridge?.close();
  await service?.dispose();
  vi.unstubAllGlobals();
  await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

it('takes a goal through guidance, a failure, another try and the phone’s approval', async () => {
  let broken = true, release!: () => void;
  const held = new Promise<void>(done => { release = done; }), wrote = new Set<string>(), workers: { scope: string; text: string }[] = [];
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Body, text = JSON.stringify(body.messages);
    if (text.includes('You lead a small team')) return stream({ content: JSON.stringify({ tasks: [{ name: 'Add the receipt column', folder: 'src', after: [], done: ['The column is added'] }, { name: 'Cover the receipt column', folder: 'test', after: [], done: ['A test covers the column'] }] }) });
    if (!body.tools) return stream({ content: '{"accept":true,"reason":"Fits the task."}' });
    const scope = text.includes('Work only inside src') ? 'src' : 'test';
    workers.push({ scope, text });
    if (scope === 'test' && broken) return stream({ content: '' });
    if (wrote.has(scope)) return call('finish', { summary: 'Wrote the file.' });
    if (scope === 'src') await held;
    wrote.add(scope);
    return call('write_file', { path: 'new.md', text: scope + '\n' });
  });
  const run = async () => (await phone.request<{ run?: LeadPhoneView }>('fleet.lead.get', { picks: true })).run!;
  const act = async (input: object) => phone.request('fleet.lead.act', { run: (await run()).run, ...input });
  const until = (check: (view: LeadPhoneView) => boolean) => vi.waitFor(async () => { const view = await run(); if (!check(view)) throw new Error(view.phase + ' ' + (view.problem ?? '') + JSON.stringify(view.tasks)); }, { timeout: 60_000, interval: 50 });

  await service.addKeys({ provider: 'openai', text: 'sk-test-000000000000000000000001' });
  expect(await phone.request('hello', { protocol: 1 })).toMatchObject({ fleetLead: true, fleetLeadSteer: true });
  const base = git('rev-parse', 'HEAD');
  await service.lead.start({ goal: 'Add a receipt column', folder: root, provider: 'openai', model: 'gpt-5-mini', capUsd: 1 });
  await until(view => view.phase === 'plan-review');
  await act({ action: 'approve', revision: (await run()).revision, picks: true });

  await vi.waitFor(() => { if (!workers.some(item => item.scope === 'src')) throw new Error('Not started.'); }, { timeout: 30_000 });
  await act({ action: 'steer', note: 'Store amounts in cents' });
  release();
  await until(view => view.phase === 'ready');
  expect(await run()).toMatchObject({ canRetry: true, notes: [{ text: 'Store amounts in cents' }], tasks: [{ state: 'done' }, { state: 'failed' }] });
  expect(workers.filter(item => item.scope === 'src').at(-1)!.text).toContain('Store amounts in cents');

  const paid = workers.filter(item => item.scope === 'src').length;
  broken = false;
  await act({ action: 'retry', note: 'Use the new test runner' });
  await until(view => view.phase === 'ready' && view.tasks[1].state === 'done');
  expect(workers.filter(item => item.scope === 'src')).toHaveLength(paid);
  expect(workers.at(-1)!.text).toContain('Use the new test runner');

  await expect(phone.request('fleet.lead.review', { run: (await run()).run })).rejects.toThrow(/Turn on approving/);
  await bridge.update({ approveResults: true });
  const review = await phone.request<LeadPhoneReview>('fleet.lead.review', { run: (await run()).run });
  expect(review.files.map(file => file.path)).toEqual(['src/new.md', 'test/new.md']);
  expect(git('rev-parse', 'HEAD')).toBe(base);
  await act({ action: 'apply', review: review.review });
  expect((await run()).phase).toBe('applied');
  expect(await readFile(join(root, 'test', 'new.md'), 'utf8')).toBe('test\n');
  expect((await run()).log.filter(entry => entry.by === 'phone').map(entry => entry.kind)).toEqual(['plan-approved', 'steered', 'tried-again', 'applied']);
}, 180_000);

it('takes a screenshot from the phone to a fix that the phone approves', async () => {
  const sent: string[] = [];
  let wrote = false;
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const text = String(init.body), body = JSON.parse(text) as Body;
    sent.push(text);
    if (text.includes('You look at one screenshot')) return stream({ content: 'The receipt page shows “NaN” as its total.' });
    if (text.includes('You lead a small team')) return stream({ content: JSON.stringify({ tasks: [{ name: 'Show the right total', folder: 'src', after: [], done: ['The total is a number'] }] }) });
    if (!body.tools) return stream({ content: '{"accept":true,"reason":"Fits the task."}' });
    if (wrote) return call('finish', { summary: 'Wrote the file.' });
    wrote = true;
    return call('write_file', { path: 'total.md', text: 'fixed\n' });
  });
  const run = async () => (await phone.request<{ run?: LeadPhoneView }>('fleet.lead.get', { picks: true })).run!;
  const act = async (input: object) => phone.request('fleet.lead.act', { run: (await run()).run, ...input });
  const until = (phase: string) => vi.waitFor(async () => { const view = await run(); if (view.phase !== phase) throw new Error(view.phase + ' ' + (view.problem ?? '')); }, { timeout: 60_000, interval: 50 });

  await service.addKeys({ provider: 'openai', text: 'sk-test-000000000000000000000001' });
  await bridge.update({ approveResults: true });
  expect(await phone.request('hello', { protocol: 1 })).toMatchObject({ fleetLeadPicture: true });
  // The owner chose this project's models on the PC before.
  await service.lead.start({ goal: 'Something else', folder: root, provider: 'openai', model: 'gpt-5-mini', capUsd: 1 });
  await until('plan-review');
  await service.lead.stop('owner');
  sent.length = 0;

  const { projects, last } = await phone.request<LeadPhoneOffer>('fleet.lead.projects');
  expect(projects[0].look).toEqual({ provider: 'OpenAI', model: 'gpt-5-mini' });
  await phone.request('fleet.lead.start', { folder: projects[0].folder, folderName: projects[0].name, goal: 'Fix the bug in this screenshot', choice: projects[0].choice, capUsd: 1, clear: last!.clear,
    picture: Buffer.from('bug').toString('base64') });
  await until('plan-review');
  expect(await run()).toMatchObject({ goal: 'Fix the bug in this screenshot', shot: 'The receipt page shows “NaN” as its total.' });
  await act({ action: 'approve', revision: (await run()).revision, picks: true });
  await until('ready');

  const pictures = sent.filter(text => text.includes('image_url'));
  expect(pictures).toHaveLength(1);
  expect(pictures[0]).toContain('data:image/jpeg;base64,' + Buffer.from('small bug').toString('base64'));
  expect(pictures[0]).toContain('max_completion_tokens');
  expect(sent.filter(text => text.includes('“NaN”')).length).toBeGreaterThanOrEqual(3);

  const base = git('rev-parse', 'HEAD');
  const review = await phone.request<LeadPhoneReview>('fleet.lead.review', { run: (await run()).run });
  expect(review.files.map(file => file.path)).toEqual(['src/total.md']);
  expect(git('rev-parse', 'HEAD')).toBe(base);
  await act({ action: 'apply', review: review.review });
  expect((await run()).phase).toBe('applied');
  expect(await readFile(join(root, 'src', 'total.md'), 'utf8')).toBe('fixed\n');
}, 180_000);
