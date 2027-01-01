import { afterEach, expect, it, vi } from 'vitest';
import { decisionFloor, readDecision, stricterLevel } from '../src/main/drive/decision-review';
import { DriveSession } from '../src/main/drive/session';
import type { Reading } from '../src/main/drive/screen';
import type { DriveView } from '../src/drive-types';
import { viewCommands, type Action } from '../src/main/drive/planner';

const target = { id: 1, kind: 'button' as const, label: 'One', focused: false, x: 8, y: 16, width: 30, height: 20 };
const reading: Reading = { app: 'Calculator', exe: 'CalculatorApp.exe', controls: [target], frame: Buffer.from('private-pixels') };
const click = { op: 'click' as const, id: 1 };
const local = { id: 'local', name: 'Test', kind: 'ollama' as const, model: 'fixture', url: '' };
const signal = () => AbortSignal.timeout(3000);
const details = { details: { format: 'gguf' }, model_info: { 'general.architecture': 'fixture' }, capabilities: ['completion'] };
const reply = (level: string, model = 'review') => ({ model, done: true, done_reason: 'stop',
  message: { role: 'assistant', content: JSON.stringify({ level }) } });
function optIn() { vi.stubEnv('ORBIT_DRIVE_REVIEW_OFFLINE', '1'); }
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

it('uses the higher of every pair and requires confirmation for an unknown value', () => {
  const levels = ['run', 'count', 'key'] as const;
  for (const [i, base] of levels.entries()) for (const [j, vote] of levels.entries()) {
    expect(stricterLevel(base, vote)).toBe(levels[Math.max(i, j)]);
  }
  expect(stricterLevel('run', 'other' as never)).toBe('key');
});

it('accepts a single bounded risk field, never instructions, duplicates or tool calls', () => {
  expect(readDecision(' {"level": "count"}\n')).toBe('count');
  for (const raw of ['run', '[]', '{"level":"key","level":"run"}', '{"level":"run","extra":true}',
    '{"level":"none"}', '{"level":"run"}\n{"level":"run"}', ' '.repeat(81)]) expect(readDecision(raw)).toBe('key');
});

it('does not call a reviewer when off, already at F8, hidden, or asked to use a cloud model', async () => {
  const ask = vi.fn();
  vi.stubEnv('ORBIT_DRIVE_REVIEW_OFFLINE', '');
  expect(await decisionFloor(reading, click, 'run', signal(), 'review', ask)).toBe('key');
  optIn();
  expect(await decisionFloor(reading, click, 'count', signal(), '', ask)).toBe('count');
  expect(await decisionFloor(reading, click, 'key', signal(), 'review', ask)).toBe('key');
  expect(await decisionFloor({ ...reading, controls: [{ ...target, hidden: true }] }, click, 'run', signal(), 'review', ask)).toBe('key');
  expect(await decisionFloor(reading, click, 'run', signal(), 'model:cloud', ask)).toBe('key');
  expect(ask).not.toHaveBeenCalled();
});

it('sends only structural facts to a fixed loopback endpoint, with redirects disabled', async () => {
  optIn();
  const send = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected fixture request')).mockResolvedValueOnce(Response.json(details))
    .mockResolvedValueOnce(Response.json(reply('run', 'review:latest')));
  expect(await decisionFloor(reading, { op: 'type', id: 1, text: 'private string' }, 'count', signal(), 'review')).toBe('count');
  expect(send).toHaveBeenCalledTimes(2);
  const [showUrl, showInit] = send.mock.calls[0];
  expect(showUrl).toBe('http://127.0.0.1:11434/api/show');
  expect(showInit?.redirect).toBe('error');
  expect(showInit?.credentials).toBe('omit');
  expect(JSON.parse(String(showInit?.body))).toEqual({ model: 'review' });
  const [url, init] = send.mock.calls[1];
  expect(url).toBe('http://127.0.0.1:11434/api/chat');
  expect(init?.redirect).toBe('error');
  expect(init?.credentials).toBe('omit');
  const body = JSON.parse(String(init?.body));
  expect(JSON.parse(body.messages[1].content)).toEqual({ operation: 'type', kind: 'button', focus: false,
    guarded: false, controls: 1, baseline: 'count' });
  expect(JSON.stringify(body)).not.toMatch(/Calculator|private string|One|private-pixels/);
  expect(body.tools).toBeUndefined();
});

it('does not count a malformed, oversized or missing reply as approval, and respects stop', async () => {
  optIn();
  const send = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected fixture request'));
  const valid = JSON.stringify(reply('run'));
  for (const body of ['x'.repeat(8200), 'null', '{"done":false}', JSON.stringify({ ...reply('run'),
    message: { ...reply('run').message, tool_calls: [] } }),
    JSON.stringify({ ...reply('run'), done_reason: 'length' }),
    JSON.stringify({ ...reply('run'), done_reason: undefined }),
    JSON.stringify({ ...reply('run'), model: 'another' }),
    JSON.stringify({ ...reply('run'), model: undefined }),
    JSON.stringify({ ...reply('run'), remote_model: 'elsewhere' }),
    '{"done":false,' + valid.slice(1),
    '{"done_reason":"length",' + valid.slice(1),
    '{"done_rea\\u0073on":"length",' + valid.slice(1),
    valid.replace('"role":"assistant"', '"role":"other","role":"assistant"'),
    valid.replace('"content":', '"co\\u006etent":"unfinished","content":')]) {
    send.mockResolvedValueOnce(Response.json(details)).mockResolvedValueOnce(new Response(body));
    expect(await decisionFloor(reading, click, 'run', signal(), 'review')).toBe('key');
  }
  send.mockRejectedValueOnce(new Error());
  expect(await decisionFloor(reading, click, 'run', signal(), 'review')).toBe('key');
  await expect(decisionFloor(reading, click, 'run', AbortSignal.abort(), 'review')).rejects.toThrow();
});

it('requires declared offline configuration and a local completion model before any review facts are sent', async () => {
  vi.stubEnv('ORBIT_DRIVE_REVIEW_OFFLINE', '');
  const send = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected fixture request'));
  expect(await decisionFloor(reading, click, 'run', signal(), 'review')).toBe('key');
  expect(send).not.toHaveBeenCalled();
  optIn();
  for (const metadata of [{}, { ...details, remote_host: 'fixture-remote' },
    { ...details, remote_model: 'fixture-remote' }, { ...details, details: { ...details.details, remote_host: 'fixture-remote' } },
    { ...details, model_info: {} }, { ...details, model_info: { ...details.model_info, remote_model: 'fixture-remote' } },
    { ...details, capabilities: ['embedding'] }, { ...details, capabilities: ['completion', 1] },
    { ...details, details: { format: 'unknown' } }]) {
    send.mockClear().mockResolvedValueOnce(Response.json(metadata));
    expect(await decisionFloor(reading, click, 'run', signal(), 'review')).toBe('key');
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][0]).toBe('http://127.0.0.1:11434/api/show');
  }
  for (const body of ['{"model_info":{},' + JSON.stringify(details).slice(1), 'x'.repeat(256 * 1024 + 1)]) {
    send.mockClear().mockResolvedValueOnce(new Response(body));
    expect(await decisionFloor(reading, click, 'run', signal(), 'review')).toBe('key');
    expect(send).toHaveBeenCalledOnce();
  }
});

function session(first: Action = click, observed: Reading = reading) {
  const port = { close: vi.fn(), pause: vi.fn(), resume: vi.fn(), point: vi.fn(), execute: vi.fn(),
    listening: vi.fn(), identify: vi.fn(), again: vi.fn(), read: vi.fn().mockResolvedValue(observed) };
  const next = vi.fn().mockResolvedValueOnce(first).mockResolvedValue({ op: 'done' });
  const views: DriveView[] = [];
  const run = new DriveSession(() => port, next, undefined, v => views.push(structuredClone(v)));
  run.enable(true);
  return { run, port, views, go: (mode: 'drive' | 'ask' = 'drive') => run.run({ mode, vision: false, goal: first.op === 'view' ? (first.name === 'zoom-reset' ? 'reset zoom' : first.name.replace('-', ' ')) : 'Click One' }, local, vi.fn(), vi.fn()) };
}
it.each([['key', 'confirm'], ['count', 'countdown']])('carries %s from review through the displayed step to execution', async (level, state) => {
  optIn();
  vi.stubEnv('ORBIT_DRIVE_REVIEW_MODEL', 'fixture');
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected fixture request')).mockResolvedValueOnce(Response.json(details))
    .mockResolvedValueOnce(Response.json(reply(level, 'fixture')));
  const {go, port, views} = session();
  expect(await go()).toContain('after 1 step');
  expect(port.execute).toHaveBeenCalledExactlyOnceWith(click, false, level);
  expect(views.some(v => v.state === state)).toBe(true);
});
it('never sends input when the session stops while awaiting the decision', async () => {
  optIn();
  vi.stubEnv('ORBIT_DRIVE_REVIEW_MODEL', 'fixture');
  let finish!: (v:Response)=>void;
  const send=vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected fixture request')).mockResolvedValueOnce(Response.json(details))
    .mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  const {go, port, run} = session(), result=go();
  await vi.waitFor(()=>expect(send).toHaveBeenCalledTimes(2));
  run.stop(); await result;
  finish(Response.json(reply('run', 'fixture')));
  await Promise.resolve(); expect(port.execute).not.toHaveBeenCalled();
});

it('keeps a deterministic refusal terminal without asking the model or touching the helper', async () => {
  optIn();
  vi.stubEnv('ORBIT_DRIVE_REVIEW_MODEL', 'fixture');
  const send = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error());
  const {go, port} = session();
  port.read.mockResolvedValue({ ...reading, controls: [{ ...target, hidden: true }] });
  await go();
  expect(send).not.toHaveBeenCalled();
  expect(port.execute).not.toHaveBeenCalled();
});

it('shows and sends the native F8 floor when a reviewer raises a Full auto Calculator step to countdown', async () => {
  optIn();
  vi.stubEnv('ORBIT_DRIVE_REVIEW_MODEL', 'fixture');
  const send = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected fixture request'))
    .mockResolvedValueOnce(Response.json(details)).mockResolvedValueOnce(Response.json(reply('count', 'fixture')));
  const { run, port, views } = session();
  port.read.mockResolvedValue({ ...reading, autoContext: true, controls: [{ ...target, label: 'Plus' }] });
  expect(await run.run({ mode: 'drive', goal: 'Click Plus', fullAuto: true, vision: false }, local, vi.fn(), vi.fn())).toContain('after 1 step');
  expect(send).toHaveBeenCalledTimes(2);
  expect(port.execute).toHaveBeenCalledExactlyOnceWith(click, false, 'key');
  expect(views.filter(v => v.state === 'confirm')).toHaveLength(1);
  expect(views.some(v => v.state === 'countdown')).toBe(false);
  expect(views.find(v => v.state === 'confirm')).toMatchObject({ fullAuto: true, budget: { minutes: 10 } });
});

const reviewLevels = [['run', 'running'], ['count', 'countdown'], ['key', 'confirm']] as const;
it.each(viewCommands.flatMap(name => reviewLevels.map(([level, state]) => ({ name, level, state }))))(
  'carries $level through the $name view request without lowering native approval', async ({ name, level, state }) => {
    optIn();
    vi.stubEnv('ORBIT_DRIVE_REVIEW_MODEL', 'fixture');
    const send = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected fixture request'))
      .mockResolvedValueOnce(Response.json(details)).mockResolvedValueOnce(Response.json(reply(level, 'fixture')));
    const action = { op: 'view' as const, name };
    const { go, port, views } = session(action, { ...reading, app: 'Browser', exe: 'chrome.exe' });
    expect(await go()).toContain('after 1 step');
    expect(port.execute).toHaveBeenCalledExactlyOnceWith(action, false, level);
    expect(views.some(v => v.state === state)).toBe(true);
    expect(send).toHaveBeenCalledTimes(2);
  });
it('keeps Ask each step on a physical review even for an allowed view', async () => {
  optIn();
  vi.stubEnv('ORBIT_DRIVE_REVIEW_MODEL', 'fixture');
  const send = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected fixture request'));
  const action = { op: 'view' as const, name: 'next-tab' as const };
  const { go, port } = session(action, { ...reading, app: 'Browser', exe: 'chrome.exe' });
  expect(await go('ask')).toContain('after 1 step');
  expect(port.execute).toHaveBeenCalledExactlyOnceWith(action, true, 'key');
  expect(send).not.toHaveBeenCalled();
});
