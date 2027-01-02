import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DeskClient } from '../src/main/bridge/client';
import type { LeadBridge, LeadPhoneReview, LeadPhoneView } from '../src/main/bridge/fleet-lead';
import type { LeadPhoneOffer } from '../src/main/bridge/lead-start';
import { PhoneHost, type HostDeps } from '../src/main/bridge/host';
import { generateKeyPair } from '../src/main/bridge/noise';
import { decodeQr, parseRequest, ProtocolError } from '../src/main/bridge/protocol';
import { defaultBridgeConfig, DeskBridge } from '../src/main/bridge/server';
import { Workspace } from '../src/main/workspace';
import type { LeadApplyReview, LeadClosing, LeadPicks, LeadRunView, LeadStartInput } from '../src/fleet-lead';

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
let review: LeadApplyReview, beforeApply: () => void;

beforeEach(async () => {
  data = await mkdtemp(join(tmpdir(), 'orbit-bridge-lead-'));
  await mkdir(join(data, 'Receipts', 'inner'), { recursive: true });
  workspace = await Workspace.open(join(data, 'Receipts'));
  folder = workspace.directory;
  calls = [];
  run = { id: 'run-1', phase: 'plan-review', goal: 'Add a receipt column', folder, commit: 'a'.repeat(40), provider: 'openai', model: 'gpt-5-mini', models: [{ provider: 'openai', model: 'gpt-5-mini' }], preset: 'balanced',
    capMicros: 2_000_000, spentMicros: 10_000, parallel: 2, turns: 20, minutes: 30, revision: 'plan-1', full: false, createdAt: 1,
    tasks: [{ number: 1, name: 'Add the column', scope: 'src', after: [], state: 'waiting', attempt: 0, role: 'build', model: 0, note: 'private note', paths: ['src/a.md'], taskId: 'task-9' }],
    log: [{ seq: 1, at: 1, by: 'owner', kind: 'goal-set' }] };
  const record = (name: string) => async (...args: unknown[]) => { calls.push([name, ...args]); };
  lead = { status: () => ({ full: false, run }), approve: record('approve'), decline: record('decline'), assign: record('assign'), raiseCap: record('raiseCap'), resume: record('resume'), stop: record('stop'),
    review: async () => review, apply: async (id, allowed) => { beforeApply(); if (!allowed()) return false; calls.push(['apply', id]); return true; }, sendBack: record('sendBack'), comment: record('comment') };
  review = { id: 'review-1', branch: 'main', from: 'a'.repeat(40), to: 'b'.repeat(40), moved: false, tested: 'passed', expires: 5, open: [], touched: [], files: [{ path: 'src/a.md', change: { path: 'src/a.md', before: 'one\n', after: 'one\ntwo\n' } }] };
  beforeApply = () => undefined;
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
  run = { ...run!, about: ['Project 2, private-app: not started yet'] };
  const view = (await get())!;
  expect(view).toMatchObject({ run: 'run-1', folder: 'Receipts', revision: 'plan-1', capUsd: 2, spentUsd: 0.01, tasks: [{ number: 1, name: 'Add the column', scope: 'src' }] });
  for (const hidden of [data, JSON.stringify(folder).slice(1, -1), 'private note', 'task-9', 'src/a.md', 'private-app']) expect(JSON.stringify(view)).not.toContain(hidden);
  await act({ action: 'approve', revision: 'plan-1' });
  expect(calls).toEqual([['approve', 'plan-1']]);
});

it('says which part of the spending is unknown, and only when there is some', async () => {
  await hello();
  expect(await get()).not.toHaveProperty('unknownUsd');
  run = { ...run!, spentMicros: 210_000, unknownMicros: 200_000 };
  // It is part of what was spent, not on top of it.
  expect(await get()).toMatchObject({ capUsd: 2, spentUsd: 0.21, unknownUsd: 0.2, revision: 'plan-1' });
  run = { ...run, provider: 'lmstudio', models: [{ provider: 'lmstudio', model: 'local' }] };
  for (const field of ['capUsd', 'spentUsd', 'unknownUsd']) expect(await get()).not.toHaveProperty(field);
});

it('says that a cost is unknown when no amount is known for it', async () => {
  await hello();
  const local = { provider: 'ollama' as const, model: 'passed-on' };
  run = { ...run!, ...local, models: [local], spentMicros: 0, unknownMicros: undefined, costs: [{ kind: 'work', ...local, count: 1, micros: 0, unknown: 1, unknownMicros: 0 }] };
  expect(await get()).toMatchObject({ capUsd: 2, spentUsd: 0, unknownUsd: 0, problem: expect.stringContaining('Part of the cost is unknown') });
  // Known before the first cost arrives.
  run = { ...run, costs: [], passedOn: ['passed-on'], problem: 'It stopped.' };
  expect(await get()).toMatchObject({ unknownUsd: 0, problem: expect.stringMatching(/^It stopped\. Part of the cost is unknown/) });
  run = { ...run, passedOn: undefined, problem: undefined };
  for (const field of ['capUsd', 'spentUsd', 'unknownUsd', 'problem']) expect(await get()).not.toHaveProperty(field);
});

it('names paid work that was cut short with the same amounts as the PC, also in words for an older phone', async () => {
  await hello();
  const use = { kind: 'work' as const, provider: 'openai' as const, model: 'gpt-5-mini' };
  run = { ...run!, phase: 'interrupted', revision: undefined, unfinished: [{ ...use, task: 1, idle: true, paid: { micros: 5_000 } }, { ...use, task: 2, paid: { micros: 4_000, unknown: true } }, { ...use, task: 3, idle: true, paid: { micros: 0, unknown: true } }, { ...use, kind: 'review', task: 4 }] };
  const shown = { kind: 'work', provider: 'OpenAI', model: 'gpt-5-mini' };
  const view = (await get())!;
  expect(view.unfinished).toEqual([{ ...shown, task: 1, spentUsd: 0.005, idle: true }, { ...shown, task: 2, spentUsd: 0.004, unknown: true }, { ...shown, task: 3, unknown: true, idle: true }, { ...shown, kind: 'review', task: 4 }]);
  expect(view.problem).toBe('Continue this run on the PC. It costs more, because paid work was cut short in task 1, 2, 3. Already spent there: US$0.0090 and an unknown amount.');
  // Never less than what was spent.
  for (const [micros, text] of [[14_900, '0.02'], [10_000, '0.01'], [9_950, '0.01'], [5_010, '0.0051']] as const) {
    run = { ...run, unfinished: [{ ...use, task: 1, idle: true, paid: { micros } }] };
    expect((await get())!.problem).toContain('Already spent there: US$' + text + '.');
  }
  // It is part of the total already.
  expect(view.spentUsd).toBe(0.01);
  run = { ...run, unfinished: undefined };
  for (const field of ['unfinished', 'problem']) expect(await get()).not.toHaveProperty(field);
});

it('takes one exact shape for approving a result and sending work back', () => {
  expect(parse({ run: 'r', action: 'apply', review: 'v' })).toEqual({ id: 1, type: 'fleet.lead.act', run: 'r', action: 'apply', review: 'v' });
  expect(parse({ run: 'r', action: 'send-back', task: 2, note: 'Add a total', output: true })).toMatchObject({ task: 2, note: 'Add a total', output: true });
  expect(parse({ run: 'r', action: 'send-back', file: 'src/a.md', line: 3, note: 'Why?' })).toMatchObject({ file: 'src/a.md', line: 3 });
  for (const input of [{ action: 'apply', review: 'v', note: 'x' }, { action: 'apply', review: 'v', confirmed: true }, { action: 'send-back', note: 'x' }, { action: 'send-back', task: 1 },
    { action: 'send-back', task: 1, file: 'a', note: 'x' }, { action: 'send-back', file: 'a', line: 0, note: 'x' }, { action: 'send-back', file: 'a', output: true, note: 'x' },
    { action: 'send-back', task: 1, output: false, note: 'x' }, { action: 'send-back', task: 1, note: 'x'.repeat(501) }]) {
    expect(() => parse({ run: 'r', ...input }), JSON.stringify(input)).toThrow(ProtocolError);
  }
});

const read = () => phone.request<LeadPhoneReview>('fleet.lead.review', { run: 'run-1' });
const finished = () => { run = { ...run!, phase: 'ready', revision: undefined, branch: 'orbit/lead-1' }; };

it('shows and approves finished work only while the owner allows it', async () => {
  finished();
  await hello();
  expect(bridge.status().approveResults).toBe(false);
  expect(await get()).not.toHaveProperty('canReview');
  await expect(read()).rejects.toMatchObject({ code: 'denied' });
  for (const input of [{ action: 'apply', review: 'review-1' }, { action: 'send-back', task: 1, note: 'x' }, { action: 'send-back', file: 'src/a.md', note: 'x' }]) {
    await expect(act(input), JSON.stringify(input)).rejects.toMatchObject({ code: 'denied' });
  }
  expect(calls).toEqual([]);

  await bridge.update({ approveResults: true });
  expect(await get()).toMatchObject({ canReview: true });
  expect(await read()).toEqual({ run: 'run-1', review: 'review-1', expires: 5, branch: 'main', from: 'a'.repeat(12), to: 'b'.repeat(12), moved: false, tested: 'passed',
    files: [{ path: 'src/a.md', patch: expect.stringContaining('+two') }] });
  await act({ action: 'send-back', file: 'src/a.md', line: 2, note: 'Say three.' });
  await act({ action: 'send-back', task: 1, note: 'Again', output: true });
  // Turned off while the PC prepares to change the branch.
  beforeApply = () => { void bridge.update({ approveResults: false }); };
  await expect(act({ action: 'apply', review: 'review-1' })).rejects.toMatchObject({ code: 'denied' });
  beforeApply = () => undefined;
  await bridge.update({ approveResults: true });
  await act({ action: 'apply', review: 'review-1' });
  expect(calls).toEqual([['comment', 'src/a.md', 2, 'Say three.'], ['sendBack', 1, 'Again', true], ['apply', 'review-1']]);

  // Without the shared folder there is no run to review.
  await bridge.removeFolder(shared);
  await expect(read()).rejects.toMatchObject({ code: 'not-found' });
  await expect(act({ action: 'apply', review: 'review-1' })).rejects.toMatchObject({ code: 'not-found' });
});

it('leaves a result for the PC when the phone can’t show all of it or the checks haven’t passed', async () => {
  finished();
  await hello();
  await bridge.update({ approveResults: true });
  const file = review.files[0];
  const text = (after: string) => ({ path: 'src/b.md', change: { path: 'src/b.md', before: null, after } });
  for (const other of [{ path: 'logo.png' }, text('password = hunter2secret\n'), text('safe \u202e txt\n'), text('x'.repeat(70_000) + '\n'), text('')]) {
    review = { ...review, files: [file, other] };
    const shown = await read();
    expect(shown).toMatchObject({ applyOnPc: true, files: [{ patch: expect.any(String) }, { path: other.path }] });
    expect(shown.files[1]).not.toHaveProperty('patch');
    expect(shown).not.toHaveProperty('review');
  }
  review = { ...review, files: [file], tested: 'needed' };
  const untested = await read();
  expect(untested).toMatchObject({ tested: 'needed', files: [{ patch: expect.any(String) }] });
  expect(untested).not.toHaveProperty('touched');
  expect(untested).not.toHaveProperty('review');
  expect(untested).not.toHaveProperty('applyOnPc');
  review = { ...review, tested: 'passed', open: [{ task: 2, name: 'Reader', state: 'done', outdatedBy: 1 }] };
  const outdated = await read();
  expect(outdated).toMatchObject({ applyOnPc: true });
  expect(outdated).not.toHaveProperty('review');
  review = { ...review, open: [], whole: { state: 'problems', reason: 'The parts do not fit.' } };
  const clashing = await read();
  expect(clashing).toMatchObject({ applyOnPc: true });
  expect(clashing).not.toHaveProperty('review');
  review = { ...review, whole: { state: 'passed' } };
  expect(await read()).toHaveProperty('review');
});

it('names the files the checks rely on, and still offers the approval', async () => {
  await hello();
  await bridge.update({ approveResults: true });
  review = { ...review, touched: ['test/a.test.ts', 'src/safe\u202e.md'] };
  expect(await read()).toMatchObject({ review: 'review-1', tested: 'passed', touched: ['test/a.test.ts', 'src/safe .md'] });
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
    log: [{ seq: 1, at: 1, by: 'orbit', kind: 'interrupted', detail: `Lost ${folder}` }, { seq: 2, at: 2, by: 'lead', kind: 'result-accepted', detail: 'src/new.md and/or test' },
      { seq: 3, at: 3, by: 'lead', kind: 'model-raised', task: 1, detail: 'local → hosted', leaves: true }] };
  const view = (await get())!;
  expect(JSON.stringify(view)).not.toContain(JSON.stringify(folder).slice(1, -1));
  expect(view.log[1].detail).toBe('src/new.md and/or test');
  // The phone has no words of its own for this yet, and its reader takes only the fields it knows.
  expect(view.log[2]).toEqual({ seq: 3, at: 3, by: 'lead', kind: 'model-raised', task: 1, detail: 'local → hosted. This task no longer stays on the PC.' });
  lead!.resume = async () => { throw new Error(`Cannot read ${folder}`); };
  await expect(act({ action: 'continue' })).rejects.toMatchObject({ code: 'denied', message: 'See the PC for details.' });
  const twice = 'Pagoda closed before a paid request was finished, and sending it again may be billed a second time. Continue this run in Pagoda on the PC.';
  lead!.resume = async () => { throw new Error(twice); };
  await expect(act({ action: 'continue' })).rejects.toMatchObject({ code: 'denied', message: twice });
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
  for (const type of ['fleet.lead.start', 'fleet.lead.apply', 'fleet.lead.review', 'fleet.lead.full', 'fleet.lead.undo', 'fleet.lead.undo-review']) {
    await expect(phone.request(type, {})).rejects.toMatchObject({ code: expect.stringMatching(/unsupported|bad-request/) });
  }
});

it('shows a phone that applied work was undone, but gives it no way to start or approve that', async () => {
  await hello();
  await bridge.update({ approveResults: true });
  run = { ...run!, phase: 'applied', revision: undefined, canUndo: true };
  const applied = (await get())!;
  expect(applied).toMatchObject({ phase: 'applied' });
  for (const key of ['undone', 'canUndo', 'canReview']) expect(applied).not.toHaveProperty(key);
  // Even a lead that could undo is never asked to.
  const undo = vi.fn();
  Object.assign(lead!, { undo, undoReview: undo });
  for (const input of [{ action: 'undo' }, { action: 'undo', review: 'review-1' }, { action: 'undo', revision: 'plan-1' }, { action: 'apply', review: 'review-1', undo: true }]) {
    await expect(act(input), JSON.stringify(input)).rejects.toMatchObject({ code: 'bad-request' });
  }
  expect([undo.mock.calls, calls]).toEqual([[], []]);
  run = { ...run, canUndo: undefined, undone: 'd'.repeat(40), log: [...run.log, { seq: 2, at: 2, by: 'owner', kind: 'undone', detail: 'main dddddddddddd' }] };
  // `phase` keeps a value that older phones know.
  expect(await get()).toMatchObject({ phase: 'applied', undone: true, log: [{}, { by: 'owner', kind: 'undone' }] });
});

const mixed = () => {
  run = { ...run!, models: [{ provider: 'openai', model: 'gpt-5-mini', price: { input: .25, output: 2 } }, { provider: 'anthropic', model: 'claude-sonnet-5-5' }],
    tasks: [{ ...run!.tasks[0], model: 1, why: 'Hard part' }] };
};

it('lets only a phone that shows each model approve a plan with mixed models', async () => {
  expect(await hello()).toMatchObject({ fleetLeadPicks: true });
  mixed();
  expect(await get()).toMatchObject({ reviewOnPc: true });
  expect(await get()).not.toHaveProperty('models');
  await expect(act({ action: 'approve', revision: 'plan-1' })).rejects.toMatchObject({ code: 'denied' });
  const { run: view } = await phone.request<{ run?: LeadPhoneView }>('fleet.lead.get', { picks: true });
  expect(view).toMatchObject({ revision: 'plan-1', models: [{ provider: 'OpenAI', model: 'gpt-5-mini' }, { model: 'claude-sonnet-5-5' }],
    tasks: [{ role: 'build', model: 1, why: 'Hard part' }] });
  expect(view!.tasks[0]).not.toHaveProperty('estimateUsd');
  await act({ action: 'approve', revision: 'plan-1', picks: true });
  expect(calls).toEqual([['approve', 'plan-1']]);
});

it('changes a model from the phone on the plan it showed, and later without one', async () => {
  await hello();
  mixed();
  await expect(act({ action: 'assign', task: 1, model: 0 })).rejects.toMatchObject({ code: 'denied' });
  await act({ action: 'assign', revision: 'plan-1', task: 1, model: 0 });
  run = { ...run!, phase: 'running', revision: undefined };
  await act({ action: 'assign', task: 1, model: null });
  expect(calls).toEqual([['assign', 'plan-1', 1, 0], ['assign', undefined, 1, null]]);
  for (const input of [{ task: 0, model: 0 }, { task: 1 }, { task: 1, model: 1.5 }, { task: 1, model: 0, note: 'x' }]) {
    expect(() => parse({ run: 'r', action: 'assign', ...input }), JSON.stringify(input)).toThrow(ProtocolError);
  }
  expect(() => parse({ run: 'r', action: 'stop', task: 1 })).toThrow(ProtocolError);
});

it('raises a capped task only by the amounts the phone names', async () => {
  await hello();
  run = { ...run!, phase: 'running', revision: undefined,
    tasks: [{ ...run!.tasks[0], state: 'capped', capped: { spentMicros: 90_000, capMicros: 100_000, raise: { addMicros: 100_000, runCapMicros: 2_500_000 } } }] };
  const { run: view } = await phone.request<{ run?: LeadPhoneView }>('fleet.lead.get', { picks: true });
  expect(view!.tasks[0].capped).toEqual(run.tasks[0].capped);
  await act({ action: 'raise', task: 1, addMicros: 100_000, runCapMicros: 2_500_000 });
  expect(calls).toEqual([['raiseCap', 1, { addMicros: 100_000, runCapMicros: 2_500_000 }]]);
  for (const input of [{ task: 1 }, { addMicros: 1 }, { task: 1, addMicros: 1.5 }, { task: 1, addMicros: -1 }, { task: 1, addMicros: 1, runCapMicros: 2_000_000_000 }, { task: 1, addMicros: 1, model: 0 }]) {
    expect(() => parse({ run: 'r', action: 'raise', ...input }), JSON.stringify(input)).toThrow(ProtocolError);
  }
  expect(() => parse({ run: 'r', action: 'continue', addMicros: 1 })).toThrow(ProtocolError);
});

const startShape = { type: 'fleet.lead.start', folder: 'f', folderName: 'Receipts', goal: 'Add a total', choice: 'c', capUsd: 2 };
it('takes one exact shape for a new goal, with a cap and nothing that widens it', () => {
  expect(parse(startShape)).toEqual({ id: 1, ...startShape });
  expect(parse({ ...startShape, clear: 'x' })).toMatchObject({ clear: 'x' });
  expect(parse({ type: 'fleet.lead.projects' })).toEqual({ id: 1, type: 'fleet.lead.projects' });
  for (const patch of [{ capUsd: undefined }, { capUsd: 0 }, { capUsd: 1001 }, { capUsd: '2' }, { goal: ' ' }, { goal: 'x'.repeat(4001) }, { choice: undefined }, { full: true }, { models: [] }, { model: 'other' }, { path: 'C:/x' }, { others: [] }]) {
    expect(() => parse({ ...startShape, ...patch }), JSON.stringify(patch)).toThrow(ProtocolError);
  }
  expect(() => parse({ type: 'fleet.lead.projects', all: true })).toThrow(ProtocolError);
});

const chosen: LeadPicks = { provider: 'openai', model: 'gpt-5-mini', models: [{ provider: 'ollama', model: 'qwen3' }, { provider: 'openai', model: 'gpt-5-mini', effort: 'high' }], preset: 'cheapest', maxOutputUsd: 5 };
let picks: Record<string, LeadPicks>, closing: LeadClosing, starts: { input: LeadStartInput; cleared?: string; current: boolean }[];
const startable = () => {
  picks = { [folder]: chosen };
  closing = { run: 'run-1', copies: [] };
  starts = [];
  lead = { ...lead!, status: () => ({ full: true, picks, run }), closing: async () => closing,
    startShared: async (input, grant, cleared) => { starts.push({ input, cleared, current: grant.current() }); run = { ...run!, id: 'run-2', phase: 'planning' }; } };
};
const offer = () => phone.request<LeadPhoneOffer>('fleet.lead.projects');
const begin = async (patch: object = {}) => {
  const { projects, last } = await offer();
  return phone.request<{ run: string }>('fleet.lead.start', { folder: shared, folderName: 'Receipts', goal: 'Add a total', choice: projects[0].choice, capUsd: 2, ...(last?.clear ? { clear: last.clear } : {}), ...patch });
};

it('offers the shared projects with the models chosen on the PC, newest first and without paths', async () => {
  expect(await hello()).not.toHaveProperty('fleetLeadStart');
  await expect(offer()).rejects.toThrow('Update Pagoda on the PC');
  startable();
  run = undefined;
  expect(await hello()).toMatchObject({ fleetLeadStart: true });
  const add = async (name: string) => { await mkdir(join(data, name)); const other = await Workspace.open(join(data, name)); await bridge.addFolder(other.directory, name, other.id); return other.directory; };
  await add('Untouched');
  const later = await add('Later');
  picks = { [join(data, 'Private')]: chosen, [folder]: chosen, [later.toUpperCase()]: { provider: 'lmstudio', model: 'local', models: [], preset: 'balanced' } };
  const view = await offer();
  expect(view.projects.map(item => item.name)).toEqual(['Later', 'Receipts', 'Untouched']);
  expect(view.projects[0].use).toEqual({ lead: { provider: 'LM Studio', model: 'local', local: true }, workers: [{ provider: 'LM Studio', model: 'local', local: true }], preset: 'balanced', paid: false });
  expect(view.projects[1]).toMatchObject({ folder: shared, use: { paid: true, preset: 'cheapest', workers: [{ provider: 'Ollama', model: 'qwen3', local: true }, { provider: 'OpenAI', model: 'gpt-5-mini', effort: 'high' }] } });
  // Nobody chose models for this one yet, so it starts with the newest choice and says so.
  expect(view.projects[2]).toMatchObject({ name: 'Untouched', choice: view.projects[0].choice, use: { ...view.projects[0].use, defaults: true } });
  expect(view.projects[0].use).not.toHaveProperty('defaults');
  expect(view).not.toHaveProperty('last');
  for (const hidden of ['Private', JSON.stringify(data).slice(1, -1)]) expect(JSON.stringify(view)).not.toContain(hidden);
});

it('starts dictated words as one goal with exactly the models and cap that were shown', async () => {
  await hello();
  startable();
  run = { ...run!, phase: 'applied', revision: undefined };
  expect(await begin({ goal: '  Add a total\nto  the receipt ' })).toEqual({ run: 'run-2' });
  expect(starts.at(-1)).toEqual({ cleared: 'run-1', current: true, input: { provider: 'openai', model: 'gpt-5-mini', models: chosen.models, preset: 'cheapest', maxOutputUsd: 5, goal: 'Add a total to the receipt', folder, capUsd: 2 } });
});

it('starts a first goal in a project with the default models it showed, and never with others', async () => {
  await hello();
  startable();
  run = undefined;
  picks = {};
  expect((await offer()).projects).toEqual([{ folder: shared, name: 'Receipts' }]);
  await expect(begin({ choice: 'any' })).rejects.toThrow('on the PC first');
  picks = { [join(data, 'Private')]: chosen };
  const { choice, use } = (await offer()).projects[0];
  expect(use).toMatchObject({ defaults: true, paid: true, preset: 'cheapest' });
  picks = { ...picks, [join(data, 'Other')]: { ...chosen, model: 'gpt-5' } };
  await expect(begin({ choice })).rejects.toThrow('models for this project changed');
  await expect(begin({ capUsd: undefined })).rejects.toThrow();
  expect(starts).toEqual([]);
  await begin();
  expect(starts).toMatchObject([{ input: { model: 'gpt-5', models: chosen.models, folder, capUsd: 2 } }]);
});

it('refuses a new goal when the models, the folder or the goal text are not what they should be', async () => {
  await hello();
  startable();
  run = { ...run!, phase: 'applied', revision: undefined };
  await expect(begin({ choice: 'old' })).rejects.toThrow('models for this project changed');
  await expect(begin({ folderName: 'Other' })).rejects.toThrow('Choose a current Fleet folder');
  await expect(begin({ goal: 'x'.repeat(1001) })).rejects.toThrow('up to 1000 characters');
  await expect(begin({ goal: 'Use sk-proj-' + 'a1B2'.repeat(12) + ' for this' })).rejects.toThrow('looks like it holds a key');
  await expect(begin({ goal: 'Add \u202Etotal' })).rejects.toThrow('can’t be shown');
  picks = {};
  await expect(begin({ choice: 'any' })).rejects.toThrow('on the PC first');
  await bridge.update({ fleetAccess: false });
  await expect(offer()).rejects.toThrow('Enable fleet access');
  expect(starts).toEqual([]);
});

it('never replaces a run that is under way, and clears a finished one only as listed', async () => {
  await hello();
  startable();
  expect(await offer()).toMatchObject({ busy: true });
  await expect(begin()).rejects.toThrow('Finish or stop');
  run = { ...run!, phase: 'failed', revision: undefined };
  closing = { run: 'run-1', branch: 'orbit/lead-1', copies: [{ task: 2, name: 'Totals', state: 'failed', root: join(data, 'copy'), files: ['src/a.md'], more: 4 }] };
  const { last } = await offer();
  expect(last).toEqual({ clear: expect.any(String), phase: 'failed', branch: 'orbit/lead-1', copies: [{ task: 2, name: 'Totals', files: ['src/a.md'], count: 5 }] });
  await expect(begin({ clear: undefined })).rejects.toThrow('The last run changed');
  // One more file appeared in the copy after the phone showed the list.
  closing = { ...closing, copies: [{ ...closing.copies[0], more: 5 }] };
  await expect(begin({ clear: last!.clear })).rejects.toThrow('The last run changed');
  expect(starts).toEqual([]);
  await begin();
  expect(starts).toMatchObject([{ cleared: 'run-1' }]);
});

it('says nothing about a finished run in a project that is not shared, and leaves it alone', async () => {
  await hello();
  startable();
  run = { ...run!, phase: 'failed', folder: join(data, 'Private'), branch: 'orbit/secret' };
  expect((await offer()).last).toEqual({});
  await expect(begin()).rejects.toThrow('Clear the last run on the PC');
  expect(starts).toEqual([]);
});

it('ends the permission to start when the phone is revoked or the folder is no longer shared', async () => {
  await hello();
  startable();
  run = { ...run!, phase: 'applied', revision: undefined };
  let current: (() => boolean) | undefined;
  lead = { ...lead!, startShared: async (_input, grant) => { current = grant.current; } };
  await begin();
  expect(current!()).toBe(true);
  await bridge.removeFolder(shared);
  expect(current!()).toBe(false);
});

it('guides a run and tries it again from the phone, only on a PC that can', async () => {
  expect(parse({ run: 'r', action: 'steer', note: 'Use cents' })).toEqual({ id: 1, type: 'fleet.lead.act', run: 'r', action: 'steer', note: 'Use cents' });
  expect(parse({ run: 'r', action: 'steer', note: 'Use cents', task: 2 })).toMatchObject({ task: 2 });
  expect(parse({ run: 'r', action: 'retry' })).toEqual({ id: 1, type: 'fleet.lead.act', run: 'r', action: 'retry' });
  for (const input of [{ action: 'steer' }, { action: 'steer', note: '' }, { action: 'steer', note: 'x'.repeat(501) }, { action: 'steer', note: 'x', task: 0 }, { action: 'steer', note: 'x', task: 13 },
    { action: 'steer', note: 'x', full: true }, { action: 'retry', task: 1 }, { action: 'retry', note: 'x', revision: 'p' }]) expect(() => parse({ run: 'r', ...input }), JSON.stringify(input)).toThrow(ProtocolError);
  expect(await hello()).not.toHaveProperty('fleetLeadSteer');
  await expect(act({ action: 'steer', note: 'Use cents' })).rejects.toThrow(/Update Pagoda/);
  lead = { ...lead!, steer: async (...args) => { calls.push(['steer', ...args]); }, retry: async (...args) => { calls.push(['retry', ...args]); } };
  expect(await hello()).toMatchObject({ fleetLeadSteer: true });
  run = { ...run!, phase: 'running', revision: undefined };
  await act({ action: 'steer', note: 'Use cents', task: 1 });
  run = { ...run, phase: 'failed', canRetry: true, notes: [{ text: 'Use cents', task: 1 }, { text: 'The key is sk-test-000000000000000000000001' }] };
  const view = (await get())!;
  expect(view).toMatchObject({ canRetry: true, notes: [{ text: 'Use cents', task: 1 }, {}] });
  expect(JSON.stringify(view)).not.toContain('sk-test-');
  await act({ action: 'retry' });
  await act({ action: 'retry', note: 'Smaller' });
  expect(calls).toEqual([['steer', 'Use cents', 1], ['retry', undefined], ['retry', 'Smaller']]);
  // The plan was made from the guidance, so a phone that can't show all of it can't approve that plan.
  run = { ...run, phase: 'plan-review', revision: 'plan-2' };
  expect(await get()).toMatchObject({ reviewOnPc: true });
});

it('names files the owner changed too and has them redone only for a phone that may approve', async () => {
  expect(parse({ run: 'r', action: 'update' })).toEqual({ id: 1, type: 'fleet.lead.act', run: 'r', action: 'update' });
  expect(() => parse({ run: 'r', action: 'update', note: 'x' })).toThrow(ProtocolError);
  expect(await hello()).not.toHaveProperty('fleetLeadUpdate');
  lead = { ...lead!, update: async () => { calls.push(['update']); }, review: async () => { throw new Error('Your branch changed src/a.md'); } };
  expect(await hello()).toMatchObject({ fleetLeadUpdate: true });
  run = { ...run!, phase: 'ready', revision: undefined, branch: 'orbit/lead-1', clash: ['src/a.md'] };
  expect(await get()).not.toHaveProperty('clash');
  await expect(act({ action: 'update' })).rejects.toThrow(/Turn on approving/);
  await bridge.update({ approveResults: true });
  expect(await get()).toMatchObject({ canReview: true, clash: ['src/a.md'] });
  await expect(phone.request('fleet.lead.review', { run: 'run-1' })).rejects.toThrow(/Have a worker redo them first/);
  await act({ action: 'update' });
  expect(calls).toEqual([['update']]);
});

it('takes a screenshot with a goal, only on a PC that can use it, and names the one model that gets it', async () => {
  const picture = Buffer.from('a picture').toString('base64');
  expect(parse({ ...startShape, picture })).toEqual({ id: 1, ...startShape, picture: Buffer.from('a picture') });
  for (const wrong of ['', 'not base64!', 'abc', 5, null, 'A'.repeat(3_400_000)]) expect(() => parse({ ...startShape, picture: wrong })).toThrow(ProtocolError);
  startable();
  run = undefined;
  expect(await hello()).not.toHaveProperty('fleetLeadPicture');
  expect((await offer()).projects[0]).not.toHaveProperty('look');
  await expect(begin({ picture })).rejects.toThrow(/can read a screenshot/);
  const given: unknown[] = [];
  lead = { ...lead!, looks: true, startShared: async (_input, _grant, _cleared, file) => { given.push(file); run = { id: 'run-2', phase: 'planning' } as LeadRunView; } };
  expect(await hello()).toMatchObject({ fleetLeadPicture: true });
  expect((await offer()).projects[0].look).toEqual({ provider: 'OpenAI', model: 'gpt-5-mini' });
  // The largest one still fits in one message with the rest of the request.
  const large = Buffer.alloc(2_500_000, 7);
  await begin({ picture: large.toString('base64') });
  expect(large.equals(given[0] as Buffer)).toBe(true);
  run = undefined;
  picks = { [folder]: { ...chosen, model: 'o3-mini', models: [] } };
  expect((await offer()).projects[0]).not.toHaveProperty('look');
  await expect(begin({ picture })).rejects.toThrow(/can read a screenshot/);
});

it('shows what a model saw in the screenshot as part of the plan', async () => {
  await hello();
  run = { ...run!, shot: 'The total shows NaN.' };
  expect(await get()).toMatchObject({ shot: 'The total shows NaN.', revision: 'plan-1' });
  run = { ...run, shot: 'The page shows sk-test-000000000000000000000001' };
  const view = await get();
  expect(view).toMatchObject({ reviewOnPc: true });
  expect(JSON.stringify(view)).not.toContain('sk-test-');
});
