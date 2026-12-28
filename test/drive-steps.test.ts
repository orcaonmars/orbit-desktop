import { afterEach, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { companionText, type DriveView } from '../src/drive-types';
import { DrivePanel } from '../src/ui/drive-companion';
import { driveLimits, planSteps, type Action } from '../src/main/drive/planner';
import { DriveSession } from '../src/main/drive/session';
import type { Reading } from '../src/main/drive/screen';

const local = { kind: 'ollama' as const, id: 'test', name: 'Test', model: 'fixture', url: '' };
const button = (id: number, label: string) => ({ id, kind: 'button' as const, label, focused: false, x: 0, y: 0, width: 20, height: 20 });
const reading: Reading = { app: 'Calculator', exe: 'CalculatorApp.exe', controls: [button(1, 'One'), button(2, 'Plus'), button(3, 'Equals')] };
const click = (id: number): Action => ({ op: 'click', id });
afterEach(() => { vi.restoreAllMocks(); });

/** A local provider whose reply arrives in pieces the test releases one at a time. */
function provider() {
  let push!: (delta: object) => void, end!: () => void, signal: AbortSignal | undefined;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    signal = init?.signal ?? undefined;
    return new Response(new ReadableStream({ start(stream) {
      const send = (text: string) => stream.enqueue(new TextEncoder().encode(text));
      push = delta => send('data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\n');
      end = () => { send('data: [DONE]\n\n'); stream.close(); };
    } }), { headers: { 'content-type': 'text/event-stream' } });
  });
  return { say: (content: string) => push({ content }), push: (delta: object) => push(delta), end: () => end(), ready: () => vi.waitFor(() => expect(push).toBeTruthy()), signal: () => signal };
}
const steps = (goal = 'Add one and one') => planSteps(local, vi.fn(), goal, reading, [], AbortSignal.timeout(5000));
async function all(text: string) {
  const model = provider(), found: Action[] = [];
  const work = (async () => { for await (const step of steps()) found.push(step); })();
  await model.ready();
  model.say(text);
  model.end();
  await work;
  return found;
}

it('gives each step as soon as its line is complete and never a partial one', async () => {
  const model = provider(), lines = steps();
  const first = lines.next();
  await model.ready();
  const seen = vi.fn();
  void first.then(seen);
  model.say('click 1');
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(seen).not.toHaveBeenCalled();
  model.say('\r\ncli');
  expect(await first).toEqual({ value: click(1), done: false });
  const second = lines.next();
  model.say('ck 2');
  model.end();
  expect(await second).toEqual({ value: click(2), done: false });
  expect((await lines.next()).done).toBe(true);
});

it('takes at most six steps and drops everything from the first line that is not valid', async () => {
  expect(await all('click 1\n'.repeat(9))).toHaveLength(driveLimits.lines);
  vi.restoreAllMocks();
  for (const bad of ['click 9', 'click 01', '', 'press 1 Win+R', 'type 1 "unrelated"', 'Then click 3']) {
    expect(await all('click 1\n' + bad + '\nclick 3')).toEqual([click(1)]);
    vi.restoreAllMocks();
  }
  await expect(all('Sure!\nclick 1')).rejects.toThrow();
});

it('leaves a done after other steps to a new reading', async () => {
  expect(await all('click 1\ndone')).toEqual([click(1)]);
  vi.restoreAllMocks();
  expect(await all('done\nclick 1')).toEqual([{ op: 'done' }]);
});

it('refuses a reply that calls a tool', async () => {
  const model = provider(), first = steps().next();
  const refused = expect(first).rejects.toThrow();
  await model.ready();
  model.push({ content: 'done', tool_calls: [{ index: 0, id: 'bad', function: { name: 'x', arguments: '{}' } }] });
  model.end();
  await refused;
});

function live(batches: Action[][], again: (Reading | undefined)[] = []) {
  const port = { close: vi.fn(), pause: vi.fn(), resume: vi.fn(), point: vi.fn(), execute: vi.fn(), listening: vi.fn(), identify: vi.fn(), again: vi.fn(), read: vi.fn().mockResolvedValue(reading) };
  for (const value of again) port.again.mockResolvedValueOnce(value);
  const signals: AbortSignal[] = [];
  const next = vi.fn((...options: unknown[]) => {
    signals.push(options[5] as AbortSignal);
    const batch = batches.shift() ?? [{ op: 'done' } as Action];
    return (async function* () { yield* batch; })();
  });
  const views: DriveView[] = [];
  const session = new DriveSession(() => port, next as never, undefined, view => views.push(structuredClone(view)));
  session.enable(true);
  const run = (mode = 'drive') => session.run({ mode, goal: 'Add one and one', vision: false }, local, vi.fn(), vi.fn());
  return { port, next, views, session, run, signals };
}

it('runs a batch from one model call while the window stays the same', async () => {
  const { port, next, run, signals } = live([[click(1), click(2), click(1), click(3)]], [reading, reading, reading]);
  expect(await run()).toContain('after 4 steps');
  expect(port.execute.mock.calls.map(([step]) => step.id)).toEqual([1, 2, 1, 3]);
  expect(port.again).toHaveBeenCalledTimes(3);
  expect(port.read).toHaveBeenCalledTimes(2);
  expect(next).toHaveBeenCalledTimes(2);
  expect(signals.every(signal => signal.aborted)).toBe(true);
});

it('stops the batch when the window no longer matches and plans from a new reading', async () => {
  const { port, next, run } = live([[click(1), click(2), click(3)]], [undefined]);
  expect(await run()).toContain('after 1 step');
  expect(port.execute).toHaveBeenCalledExactlyOnceWith(click(1), false);
  expect(next).toHaveBeenCalledTimes(2);
});

it('never counts a step that found another window, and gives up when that keeps happening', async () => {
  const once = live([[click(1), click(2)], [click(1)]]);
  once.port.execute.mockResolvedValueOnce('changed');
  expect(await once.run()).toContain('after 1 step');
  expect(once.port.again).not.toHaveBeenCalled();
  const always = live(Array.from({ length: 20 }, () => [click(1)]));
  always.port.execute.mockResolvedValue('changed');
  expect(await always.run()).toContain('Drive stopped');
  expect(always.port.execute).toHaveBeenCalledTimes(5);
});

it('asks for each line by itself, so a harmless start can’t carry a risky step', async () => {
  const { port, run, views } = live([[click(1), click(4)]]);
  const screen = { ...reading, controls: [...reading.controls, button(4, 'Delete')] };
  port.read.mockResolvedValue(screen);
  port.again.mockResolvedValue(screen);
  await run();
  const acts = views.filter(view => ['running', 'countdown', 'confirm'].includes(view.state));
  expect(acts.map(view => view.state)).toEqual(['running', 'confirm']);
  expect(acts[0].proposalId).not.toBe(acts[1].proposalId);
});

it('waits for F8 on every line in Ask each step', async () => {
  const { port, run } = live([[click(1), click(2)]], [reading]);
  await run('ask');
  expect(port.execute.mock.calls.map(([, ask]) => ask)).toEqual([true, true]);
});

it('stops at 50 steps and shows what is left', async () => {
  vi.useFakeTimers();
  try {
    const { port, run, views } = live(Array.from({ length: 20 }, () => Array(6).fill(click(1))));
    port.again.mockResolvedValue(reading);
    const pending = run();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await pending).toContain('50-step limit');
    expect(port.execute).toHaveBeenCalledTimes(50);
    expect(views[0].budget).toEqual({ step: 1, steps: 50, minutes: 10 });
    expect(views.filter(view => view.state === 'running').at(-1)?.budget).toMatchObject({ step: 50 });
  } finally { vi.useRealTimers(); }
});

it('shows the countdown, both keys and the budget in the corner', () => {
  const view: DriveView = { state: 'countdown', app: 'Notepad', preview: false, controlId: 1, proposalId: 2, next: 'Save · click 4', steps: [], message: '',
    seconds: driveLimits.countdown, budget: { step: 3, steps: 50, minutes: 9 } };
  expect(companionText(view)).toMatchObject({ heading: 'About to run this step', hint: 'F8 runs it now. Esc cancels.', budget: 'Step 3 of 50, 9 min left' });
  const html = renderToStaticMarkup(createElement(DrivePanel, { view }));
  expect(html).toContain('aria-hidden="true">4</span>');
  expect(html).toContain('Step 3 of 50, 9 min left');
  expect(renderToStaticMarkup(createElement(DrivePanel, { view: { ...view, state: 'finished' } }))).not.toContain('min left');
});
