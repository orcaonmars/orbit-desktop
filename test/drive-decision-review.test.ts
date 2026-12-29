import { afterEach, expect, it, vi } from 'vitest';
import { decisionFloor, readDecision, stricterLevel } from '../src/main/drive/decision-review';
import { DriveSession } from '../src/main/drive/session';
import type { Reading } from '../src/main/drive/screen';
import type { DriveView } from '../src/drive-types';

const target = { id: 1, kind: 'button' as const, label: 'One', focused: false, x: 8, y: 16, width: 30, height: 20 };
const reading: Reading = { app: 'Calculator', exe: 'CalculatorApp.exe', controls: [target], frame: Buffer.from('private-pixels') };
const click = { op: 'click' as const, id: 1 };
const local = { id: 'local', name: 'Test', kind: 'ollama' as const, model: 'fixture', url: '' };
const signal = () => AbortSignal.timeout(3000);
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
  expect(await decisionFloor(reading, click, 'count', signal(), '', ask)).toBe('count');
  expect(await decisionFloor(reading, click, 'key', signal(), 'review', ask)).toBe('key');
  expect(await decisionFloor({ ...reading, controls: [{ ...target, hidden: true }] }, click, 'run', signal(), 'review', ask)).toBe('key');
  expect(await decisionFloor(reading, click, 'run', signal(), 'model:cloud', ask)).toBe('key');
  expect(ask).not.toHaveBeenCalled();
});

it('sends only structural facts to a fixed loopback endpoint, with redirects disabled', async () => {
  const send = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ done: true,
    message: { role: 'assistant', content: '{"level":"run"}' } }));
  expect(await decisionFloor(reading, { op: 'type', id: 1, text: 'private string' }, 'count', signal(), 'review')).toBe('count');
  const [url, init] = send.mock.calls[0];
  expect(url).toBe('http://127.0.0.1:11434/api/chat');
  expect(init?.redirect).toBe('error');
  const body = JSON.parse(String(init?.body));
  expect(JSON.parse(body.messages[1].content)).toEqual({ operation: 'type', kind: 'button', focus: false,
    guarded: false, controls: 1, baseline: 'count' });
  expect(JSON.stringify(body)).not.toMatch(/Calculator|private string|One|private-pixels/);
  expect(body.tools).toBeUndefined();
});

it('does not count a malformed, oversized or missing reply as approval, and respects stop', async () => {
  const send = vi.spyOn(globalThis, 'fetch');
  for (const body of ['x'.repeat(8200), 'null', '{"done":false}', JSON.stringify({ done: true,
    message: { role: 'assistant', content: '{"level":"run"}', tool_calls: [] } })]) {
    send.mockResolvedValueOnce(new Response(body));
    expect(await decisionFloor(reading, click, 'run', signal(), 'review')).toBe('key');
  }
  send.mockRejectedValueOnce(new Error());
  expect(await decisionFloor(reading, click, 'run', signal(), 'review')).toBe('key');
  await expect(decisionFloor(reading, click, 'run', AbortSignal.abort(), 'review')).rejects.toThrow();
});

function session() {
  const port = { close: vi.fn(), pause: vi.fn(), resume: vi.fn(), point: vi.fn(), execute: vi.fn(),
    listening: vi.fn(), identify: vi.fn(), again: vi.fn(), read: vi.fn().mockResolvedValue(reading) };
  const next = vi.fn().mockResolvedValueOnce(click).mockResolvedValue({ op: 'done' });
  const views: DriveView[] = [];
  const run = new DriveSession(() => port, next, undefined, v => views.push(structuredClone(v)));
  run.enable(true);
  return { run, port, views, go: () => run.run({ mode: 'drive', vision: false, goal: 'Add one' }, local, vi.fn(), vi.fn()) };
}
it.each([['key', 'confirm'], ['count', 'countdown']])('carries %s from review through the displayed step to execution', async (level, state) => {
  vi.stubEnv('ORBIT_DRIVE_REVIEW_MODEL', 'fixture');
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({done:true,message:{role:'assistant',content:JSON.stringify({level})}}));
  const {go, port, views} = session();
  expect(await go()).toContain('after 1 step');
  expect(port.execute).toHaveBeenCalledExactlyOnceWith(click, false, level);
  expect(views.some(v => v.state === state)).toBe(true);
});
it('never sends input when the session stops while awaiting the decision', async () => {
  vi.stubEnv('ORBIT_DRIVE_REVIEW_MODEL', 'fixture');
  let finish!: (v:Response)=>void;
  const send=vi.spyOn(globalThis, 'fetch').mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
  const {go, port, run} = session(), result=go();
  await vi.waitFor(()=>expect(send).toHaveBeenCalledOnce());
  run.stop(); await result;
  finish(Response.json({done:true,message:{role:'assistant',content:'{"level":"run"}'}}));
  await Promise.resolve(); expect(port.execute).not.toHaveBeenCalled();
});

it('keeps a deterministic refusal terminal without asking the model or touching the helper', async () => {
  vi.stubEnv('ORBIT_DRIVE_REVIEW_MODEL', 'fixture');
  const send = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error());
  const {go, port} = session();
  port.read.mockResolvedValue({ ...reading, controls: [{ ...target, hidden: true }] });
  await go();
  expect(send).not.toHaveBeenCalled();
  expect(port.execute).not.toHaveBeenCalled();
});
