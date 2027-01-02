import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { companionText, type DriveView } from '../src/drive-types';
import { DrivePanel } from '../src/ui/drive-companion';
import { driveLimits, planSteps, recount, type Action, type Completed } from '../src/main/drive/planner';
import { DriveSession } from '../src/main/drive/session';
import { confirmDone, leftMark, StallCheck, stepFingerprint } from '../src/main/drive/completion';
import { DriveLog, savedActions } from '../src/main/drive/log';
import type { Reading } from '../src/main/drive/screen';

const local = { kind: 'ollama' as const, id: 'test', name: 'Test', model: 'fixture', url: '' };
const hosted = { kind: 'anthropic' as const, id: 'test', name: 'Test', model: 'fixture', url: '', keyMask: 'set' };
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

function live(batches: Action[][], again: (Reading | undefined)[] = [], verify = vi.fn().mockResolvedValue(true)) {
  const port = { close: vi.fn(), pause: vi.fn(), resume: vi.fn(), point: vi.fn(), execute: vi.fn(), listening: vi.fn(), identify: vi.fn(), again: vi.fn(), read: vi.fn().mockResolvedValue(reading) };
  for (const value of again) port.again.mockResolvedValueOnce(value);
  const signals: AbortSignal[] = [];
  const next = vi.fn((...options: unknown[]) => {
    signals.push(options[5] as AbortSignal);
    const batch = batches.shift() ?? [{ op: 'done' } as Action];
    return (async function* () { yield* batch; })();
  });
  const views: DriveView[] = [];
  const session = new DriveSession(() => port, next as never, undefined, view => views.push(structuredClone(view)), undefined, undefined, undefined, undefined, undefined, verify);
  session.enable(true);
  const run = (mode = 'drive', vision = false) => session.run({ mode, goal: 'Add one and one', vision }, local, vi.fn(), vi.fn());
  return { port, next, views, session, run, signals, verify };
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

it('goes on past 50 steps while each one changes the window, and keeps the last 50 receipts', async () => {
  vi.useFakeTimers();
  try {
    const { port, next, run, views, session, signals } = live(Array.from({ length: 55 }, () => [click(1)]));
    let sequence = 0;
    port.read.mockImplementation(async () => ({ ...reading, controls: [{ ...button(1, 'Page ' + ++sequence), kind: 'tab' }] }));
    const pending = run();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await pending).toMatch(/^Finished in Calculator after 55 steps: Page 6.*Page 55/);
    expect(port.execute).toHaveBeenCalledTimes(55);
    expect(next).toHaveBeenCalledTimes(56);
    expect(views[0].budget).toEqual({ step: 1, minutes: 30, label: 'Step 1, 30 min left' });
    expect(views.filter(view => view.state === 'running').at(-1)?.budget).toMatchObject({ step: 55 });
    expect(views.at(-1)).toMatchObject({ state: 'finished', proposalId: undefined });
    const record = session.lastRecord('settings')!;
    expect(record.actions).toHaveLength(50);
    expect(record.shots).toHaveLength(50);
    expect(savedActions(record.actions)?.at(0)?.target).toBe('Page 6');
    expect(savedActions(record.actions)?.at(-1)?.target).toBe('Page 55');
    expect(signals.every(signal => signal.aborted)).toBe(true);
    expect(port.close).toHaveBeenCalledOnce();
    expect(session.available).toBe(true);
  } finally { vi.useRealTimers(); }
});

it('keeps the latest fifty entries in a bounded, readable receipt history', () => {
  const record = new DriveLog();
  for (let sequence = 1; sequence <= 55; sequence++) {
    record.add({ op: 'click', id: 1 }, { ...reading, controls: [{ ...button(1, 'Page ' + sequence), kind: 'tab' }] }, undefined, false);
  }
  expect(record.actions).toHaveLength(50);
  expect(record.shots).toHaveLength(50);
  expect(savedActions(record.actions)?.at(0)?.target).toBe('Page 6');
  expect(savedActions(record.actions)?.at(-1)?.target).toBe('Page 55');
});

it('stops after 50 steps from one view even while an animation keeps resetting the stall count', async () => {
  vi.useFakeTimers();
  try {
    const { port, run, session, views } = live(Array.from({ length: 55 }, () => [click(1)]));
    let frame = 0;
    port.read.mockImplementation(async () => {
      frame++;
      return { ...reading, change: { frame, previous: frame === 1 ? undefined : frame - 1, imageChanged: true, sizeChanged: frame === 1,
        added: [], removed: [], updated: [] } };
    });
    const pending = run('drive', true);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await pending).toContain('without visible progress');
    expect(port.execute).toHaveBeenCalledTimes(50);
    expect(session.lastRecord('settings')?.actions).toHaveLength(50);
    expect(views.at(-1)?.state).toBe('stopped');
    expect(port.close).toHaveBeenCalledOnce();
    expect(session.available).toBe(true);
  } finally { vi.useRealTimers(); }
});

it('ends a multi-step visual batch exactly at the limit for one view without running a later line', async () => {
  vi.useFakeTimers();
  try {
    const cycle = Array.from({ length: 6 }, (_, i) => click(i + 1));
    const stable = { ...reading, controls: Array.from({ length: 6 }, (_, i) => button(i + 1, 'Number ' + (i + 1))) };
    const { port, next, run, session, signals } = live(Array.from({ length: 10 }, () => cycle));
    let frame = 0;
    port.read.mockImplementation(async () => {
      frame++;
      return { ...stable, change: { frame, previous: frame === 1 ? undefined : frame - 1, imageChanged: true, sizeChanged: frame === 1,
        added: [], removed: [], updated: [] } };
    });
    port.again.mockResolvedValue(stable);
    const pending = run('ask', true);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await pending).toContain('without visible progress');
    expect(port.execute.mock.calls.map(([action]) => action.id)).toEqual(Array.from({ length: 50 }, (_, i) => i % 6 + 1));
    expect(port.execute.mock.calls.every(([, ask]) => ask === true)).toBe(true);
    // The last line is not run from the old picture. A fresh one gets one more plan, and that is refused too.
    expect(next).toHaveBeenCalledTimes(10);
    expect(port.again).toHaveBeenCalledTimes(42);
    expect(signals.every(signal => signal.aborted)).toBe(true);
    expect(session.lastRecord('settings')?.actions).toHaveLength(50);
    expect(port.close).toHaveBeenCalledOnce();
  } finally { vi.useRealTimers(); }
});

it('does not count a changed-window refusal toward the steps from one view', async () => {
  vi.useFakeTimers();
  try {
    const { port, run, session } = live(Array.from({ length: 55 }, () => [click(1)]));
    let frame = 0;
    port.read.mockImplementation(async () => {
      frame++;
      return { ...reading, change: { frame, previous: frame === 1 ? undefined : frame - 1, imageChanged: true, sizeChanged: frame === 1,
        added: [], removed: [], updated: [] } };
    });
    port.execute.mockResolvedValueOnce('changed');
    const pending = run('drive', true);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await pending).toContain('without visible progress');
    expect(port.execute).toHaveBeenCalledTimes(51);
    expect(session.lastRecord('settings')?.actions).toHaveLength(50);
  } finally { vi.useRealTimers(); }
});

it('stops before a fourth identical attempt even if two views cycle or coordinates jitter', async () => {
  vi.useFakeTimers();
  try {
    const { port, run, views } = live(Array.from({ length: 10 }, (_, i) => [click(i % 2 + 1)]));
    let sequence = 0;
    port.read.mockImplementation(async () => ({ ...reading, controls: reading.controls.map(c => ({ ...c, x: ++sequence })) }));
    const pending = run();
    await vi.advanceTimersByTimeAsync(5000);
    expect(await pending).toMatch(/without visible progress.*Done before that: One/);
    expect(port.execute).toHaveBeenCalledTimes(6);
    expect(views.at(-1)?.state).toBe('stopped');
  } finally { vi.useRealTimers(); }
});

it('bounds different accepted attempts when the same window never changes', async () => {
  vi.useFakeTimers();
  try {
    const { port, run, views, session } = live(Array.from({ length: 25 }, (_, i) => [click(i % 5 + 1)]));
    const stable = { ...reading, controls: Array.from({ length: 5 }, (_, i) => button(i + 1, 'Number ' + (i + 1))) };
    port.read.mockResolvedValue(stable);
    // This attempt did not run; it must not use one of the unchanged-window receipts.
    port.execute.mockResolvedValueOnce('changed');
    const pending = run();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await pending).toContain('without visible progress');
    expect(port.execute).toHaveBeenCalledTimes(13);
    expect(session.lastRecord('settings')?.actions).toHaveLength(12);
    expect(views.at(-1)?.state).toBe('stopped');
    expect(session.available).toBe(true);
  } finally { vi.useRealTimers(); }
});

it('starts a fresh attempt window after a real visible change, even with different alternating steps', async () => {
  vi.useFakeTimers();
  try {
    const { port, run } = live(Array.from({ length: 24 }, (_, i) => [click(i % 5 + 1)]));
    const choices = Array.from({ length: 5 }, (_, i) => button(i + 1, 'Number ' + (i + 1)));
    let count = 0;
    port.read.mockImplementation(async () => ({
      ...reading, controls: [...choices, button(6, ++count <= 12 ? 'Overview' : 'Details')],
    }));
    const pending = run();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await pending).toContain('after 24 steps');
    expect(port.execute).toHaveBeenCalledTimes(24);
  } finally { vi.useRealTimers(); }
});

it('checks new pixels before declaring a stall halfway through a visually planned batch', async () => {
  vi.useFakeTimers();
  try {
    const cycle = Array.from({ length: 12 }, (_, i) => click(i % 5 + 1));
    const { port, run } = live([cycle.slice(0, 6), cycle.slice(6, 11), [cycle[11], click(5)], [click(4)]]);
    const stable = { ...reading, controls: Array.from({ length: 5 }, (_, i) => button(i + 1, 'Number ' + (i + 1))) };
    let frame = 0, changed = false;
    port.read.mockImplementation(async () => {
      frame++;
      if (!changed && port.execute.mock.calls.length === 12) {
        changed = true;
        return { ...stable, change: { frame, previous: frame - 1, imageChanged: true, sizeChanged: false,
          added: [], removed: [], updated: [] } };
      }
      return stable;
    });
    // The helper checks controls and focus between batch lines but has no newer pixels.
    port.again.mockResolvedValue(stable);
    const pending = run('drive', true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await pending).toContain('after 13 steps');
    expect(changed).toBe(true);
    expect(port.execute.mock.calls.map(([step]) => step.id)).toEqual([...cycle.map(step => 'id' in step && step.id), 4]);
  } finally { vi.useRealTimers(); }
});

it('stops an unchanged visual batch after checking a fresh window, without running the stale action', async () => {
  vi.useFakeTimers();
  try {
    const cycle = Array.from({ length: 12 }, (_, i) => click(i % 5 + 1));
    const { port, run } = live([cycle.slice(0, 6), cycle.slice(6, 11), [cycle[11], click(5)], [click(4)]]);
    const stable = { ...reading, controls: Array.from({ length: 5 }, (_, i) => button(i + 1, 'Number ' + (i + 1))) };
    port.read.mockResolvedValue(stable);
    port.again.mockResolvedValue(stable);
    const pending = run('drive', true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await pending).toContain('without visible progress');
    expect(port.read).toHaveBeenCalledTimes(4);
    expect(port.execute.mock.calls.map(([step]) => step.id)).toEqual(cycle.map(step => 'id' in step && step.id));
  } finally { vi.useRealTimers(); }
});

it('does not inherit stalled attempts from an earlier visit to the same visible controls', async () => {
  vi.useFakeTimers();
  try {
    const { port, run } = live(Array.from({ length: 10 }, () => [click(1)]));
    const pages = ['Overview', 'Overview', 'Overview', 'Details', 'Overview'];
    let index = 0;
    port.read.mockImplementation(async () => ({ ...reading, controls: [
      ...reading.controls, button(4, pages[Math.min(index++, pages.length - 1)]),
    ] }));
    const pending = run();
    await vi.advanceTimersByTimeAsync(5000);
    expect(await pending).toContain('without visible progress');
    // Three on the first visit, one on Details, then three genuinely unchanged attempts.
    expect(port.execute).toHaveBeenCalledTimes(7);
  } finally { vi.useRealTimers(); }
});

it('lets changed pictures advance even when controls stay the same, but stops when the picture freezes', async () => {
  vi.useFakeTimers();
  try {
    const { port, run } = live(Array.from({ length: 12 }, () => [click(1)]));
    let frame = 0;
    port.read.mockImplementation(async () => {
      frame++;
      return { ...reading, ...(frame <= 5 && { change: { frame, previous: frame === 1 ? undefined : frame - 1,
        imageChanged: true, sizeChanged: frame === 1, added: [], removed: [], updated: [] } }) };
    });
    const pending = run();
    await vi.advanceTimersByTimeAsync(5000);
    expect(await pending).toContain('without visible progress');
    expect(port.execute).toHaveBeenCalledTimes(7);
  } finally { vi.useRealTimers(); }
});

it('counts consent and pauses inside the same 30-minute ceiling, including an unanswered planner', async () => {
  vi.useFakeTimers();
  try {
    let allow!: (value: boolean) => void, move!: (reason?: 'pause') => void;
    const { port, views } = live([]);
    port.identify.mockResolvedValue(reading);
    const next = vi.fn(() => new Promise<Action>(() => {}));
    const session = new DriveSession((_e, _s, interrupt) => { move = interrupt!; return port; }, next, undefined,
      view => views.push(view), undefined, undefined, undefined, undefined, () => new Promise(resolve => { allow = resolve; }));
    session.enable(true);
    const pending = session.run({ mode: 'drive', goal: 'Click plus', vision: false }, local, vi.fn(), vi.fn());
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(port.read).not.toHaveBeenCalled();
    allow(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(next).toHaveBeenCalledOnce();
    move('pause');
    await vi.advanceTimersByTimeAsync(25 * 60_000 - 1);
    expect(views.at(-1)?.state).toBe('paused');
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toContain('30-minute limit');
    expect(port.execute).not.toHaveBeenCalled();
    expect(views.at(-1)?.budget?.minutes).toBe(0);
    expect(session.available).toBe(true);
  } finally { vi.useRealTimers(); }
});

it('gives a model on this PC five minutes for a plan', async () => {
  vi.useFakeTimers();
  try {
    const { port } = live([]);
    const session = new DriveSession(() => port, () => new Promise(() => {}));
    session.enable(true);
    const pending = session.run({ mode: 'drive', goal: 'Click One', vision: false }, local, vi.fn(), vi.fn());
    await vi.advanceTimersByTimeAsync(299_999);
    expect(session.busy).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toContain('5 minutes');
  } finally { vi.useRealTimers(); }
});

it('gives an Ollama model that runs elsewhere the same 90 seconds as any other service', async () => {
  vi.useFakeTimers();
  try {
    const session = new DriveSession(vi.fn(() => ({ close: vi.fn(), pause: vi.fn(), resume: vi.fn(), point: vi.fn(), execute: vi.fn(), listening: vi.fn(), identify: vi.fn(), again: vi.fn(),
      read: vi.fn().mockResolvedValue(reading) })) as never, vi.fn(() => new Promise<never>(() => {})));
    session.enable(true);
    const pending = session.run({ mode: 'drive', goal: 'Add one and one', vision: false }, { ...local, kind: 'ollama', model: 'big:cloud' }, vi.fn(), vi.fn());
    await vi.advanceTimersByTimeAsync(90_001);
    expect(await pending).toContain('90 seconds');
  } finally { vi.useRealTimers(); }
});

it('stops a stuck run although a blinking caret keeps changing the picture', async () => {
  vi.useFakeTimers();
  try {
    const { port, run } = live(Array.from({ length: 20 }, () => [click(1)]));
    let frame = 0;
    port.read.mockImplementation(async () => {
      frame++;
      return { ...reading, change: { frame, previous: frame === 1 ? undefined : frame - 1, imageChanged: true, sizeChanged: false,
        picture: frame % 2 ? 'caret' : 'no caret', added: [], removed: [], updated: [] } };
    });
    const pending = run('drive', true);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await pending).toContain('without visible progress');
    expect(port.execute).toHaveBeenCalledTimes(4);
  } finally { vi.useRealTimers(); }
});

it('stops an unanswered plan at 90 seconds and ignores its late action', async () => {
  vi.useFakeTimers();
  try {
    let release!: (step: Action) => void;
    const { port } = live([]);
    const session = new DriveSession(() => port, () => new Promise(resolve => { release = resolve; }));
    session.enable(true);
    const pending = session.run({ mode: 'drive', goal: 'Click One', vision: false }, hosted, vi.fn(), vi.fn());
    await vi.advanceTimersByTimeAsync(89_999);
    expect(session.busy).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toContain('90 seconds');
    release(click(1));
    expect(port.execute).not.toHaveBeenCalled();
    expect(session.available).toBe(true);
  } finally { vi.useRealTimers(); }
});

it('reports completed actions when a later plan stalls, and never executes its late proposal', async () => {
  vi.useFakeTimers();
  const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected provider call'));
  try {
    let release!: (step: Action) => void;
    const { port } = live([]);
    const next = vi.fn().mockResolvedValueOnce(click(1)).mockImplementationOnce(() => new Promise<Action>(resolve => { release = resolve; }));
    const session = new DriveSession(() => port, next);
    session.enable(true);
    const pending = session.run({ mode: 'drive', goal: 'Add one and one', vision: false }, hosted, vi.fn(), vi.fn());
    await vi.advanceTimersByTimeAsync(250);
    expect(port.execute).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(90_000);
    expect(await pending).toMatch(/90 seconds.*Done before that: One/);
    release(click(2));
    await vi.advanceTimersByTimeAsync(0);
    expect(port.execute).toHaveBeenCalledTimes(1);
    expect(session.lastRecord('settings')?.actions).toEqual([{ op: 'click', target: 'One' }]);
    expect(network).not.toHaveBeenCalled();
  } finally { network.mockRestore(); vi.useRealTimers(); }
});

it('ends a frozen observation at the absolute deadline and ignores its later result', async () => {
  vi.useFakeTimers();
  try {
    const { port, run, session, next } = live([[click(1)]]);
    let release!: (result: Reading) => void;
    port.read.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const pending = run();
    await vi.advanceTimersByTimeAsync(30 * 60_000 - 1);
    expect(session.busy).toBe(true);
    expect(next).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toContain('30-minute limit');
    expect(port.close).toHaveBeenCalledOnce();
    expect(session.available).toBe(true);
    release(reading);
    await vi.advanceTimersByTimeAsync(0);
    expect(next).not.toHaveBeenCalled();
    expect(port.execute).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
});

it('closes a helper that never returns its next execution receipt, retaining completed input only', async () => {
  vi.useFakeTimers();
  try {
    const { port, run, session } = live([[click(1)], [click(2)]]);
    let release!: () => void;
    port.execute.mockResolvedValueOnce(undefined).mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(undefined); }));
    const pending = run();
    await vi.advanceTimersByTimeAsync(250);
    expect(port.execute).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(30 * 60_000 - 251);
    expect(session.busy).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toMatch(/30-minute limit.*Done before that: One/);
    expect(port.close).toHaveBeenCalledOnce();
    expect(session.available).toBe(true);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(port.execute).toHaveBeenCalledTimes(2);
    expect(session.lastRecord('settings')?.actions).toEqual([{ op: 'click', target: 'One' }]);
  } finally { vi.useRealTimers(); }
});

it('reports the first receipt when the next proposal hits the 30-minute limit', async () => {
  vi.useFakeTimers();
  const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected provider call'));
  try {
    const { port } = live([]), start = Date.now();
    const next = vi.fn().mockResolvedValueOnce(click(1)).mockResolvedValueOnce(click(2));
    let displayed = 0;
    const session = new DriveSession(() => port, next, undefined, undefined,
      async () => { if (++displayed === 2) vi.setSystemTime(start + 30 * 60_000); });
    session.enable(true);
    const pending = session.run({ mode: 'ask', goal: 'Add one and one', vision: false }, local, vi.fn(), vi.fn());
    await vi.advanceTimersByTimeAsync(251);
    expect(await pending).toMatch(/30-minute limit.*Done before that: One/);
    expect(port.execute).toHaveBeenCalledTimes(1);
    expect(session.lastRecord('settings')?.actions).toEqual([{ op: 'click', target: 'One' }]);
    expect(network).not.toHaveBeenCalled();
  } finally { network.mockRestore(); vi.useRealTimers(); }
});

it('retains completed steps in the receipt when the owner rejects the next proposal', async () => {
  vi.useFakeTimers();
  const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected provider call'));
  try {
    const { port, views } = live([]);
    const next = vi.fn().mockResolvedValueOnce(click(1)).mockResolvedValueOnce(click(2));
    let shown = 0;
    const session = new DriveSession(() => port, next, undefined, view => views.push(view),
      async id => { if (++shown === 2) session.control('reject', id); });
    session.enable(true);
    const pending = session.run({ mode: 'ask', goal: 'Add one and one', vision: false }, local, vi.fn(), vi.fn());
    await vi.advanceTimersByTimeAsync(251);
    expect(await pending).toBe('Step rejected. Drive stopped. Done before that: One · click 1.');
    expect(port.execute).toHaveBeenCalledExactlyOnceWith(click(1), true);
    expect(port.close).toHaveBeenCalledOnce();
    expect(session.available).toBe(true);
    expect(views.at(-1)).toMatchObject({ state: 'stopped', proposalId: undefined, steps: ['One · click 1'] });
    expect(session.lastRecord('settings')?.actions).toEqual([{ op: 'click', target: 'One' }]);
    expect(network).not.toHaveBeenCalled();
  } finally { network.mockRestore(); vi.useRealTimers(); }
});

it('cannot execute a proposal presented at the deadline, even if the timer has not run', async () => {
  vi.useFakeTimers();
  try {
    const { port } = live([]), start = Date.now();
    const session = new DriveSession(() => port, vi.fn().mockResolvedValue(click(1)), undefined, undefined,
      async () => { vi.setSystemTime(start + 30 * 60_000); });
    session.enable(true);
    expect(await session.run({ mode: 'ask', goal: 'Click One', vision: false }, local, vi.fn(), vi.fn())).toContain('30-minute limit');
    expect(port.execute).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
});

it('does not report completion from a bare done or a check arriving after Stop', async () => {
  const uncertain = live([], [], vi.fn().mockResolvedValue(false));
  expect(await uncertain.run()).toContain('did not confirm');
  expect(uncertain.verify).toHaveBeenCalledOnce();
  expect(uncertain.port.execute).not.toHaveBeenCalled();
  let finish!: (yes: boolean) => void;
  const late = live([], [], vi.fn(() => new Promise(resolve => { finish = resolve; })));
  const pending = late.run();
  await vi.waitFor(() => expect(late.verify).toHaveBeenCalledOnce());
  late.session.stop();
  finish(true);
  expect(await pending).toContain('Paused or stopped');
  expect(late.views.at(-1)?.state).toBe('stopped');
});

it('allows the read-only check to cite only an existing visible, non-sensitive control', async () => {
  for (const [answer, expected, changed] of [['confirmed 1', true], ['confirmed 1', false, true], ['confirmed 2', false], ['confirmed 3', false],
    ['confirmed 4', false], ['done', false], ['confirmed 1\nclick 1', false], ['unconfirmed', false]] as const) {
    const response = provider();
    const safe = { ...reading, controls: reading.controls.map(c => ({ ...c, ...(c.id === 2 && { guarded: true as const }), ...(c.id === 3 && { hidden: true as const }) })) };
    const result = confirmDone(local, vi.fn(), 'Check the result', safe, new AbortController().signal, async () => changed ? { ...safe, controls: [] } : safe);
    await response.ready(); response.say(answer); response.end();
    expect(await result, answer).toBe(expected);
    vi.restoreAllMocks();
  }
});

it('shows the countdown, both keys and the budget in the corner', () => {
  const view: DriveView = { state: 'countdown', app: 'Notepad', preview: false, controlId: 1, proposalId: 2, next: 'Save · click 4', steps: [], message: '',
    seconds: driveLimits.countdown, budget: { step: 3, minutes: 9 } };
  expect(companionText(view)).toMatchObject({ heading: 'About to run this step', hint: 'F8 runs it now. Esc cancels.', budget: 'Step 3, 9 min left' });
  const html = renderToStaticMarkup(createElement(DrivePanel, { view }));
  expect(html).toContain('aria-hidden="true">4</span>');
  expect(html).toContain('Step 3, 9 min left');
  expect(renderToStaticMarkup(createElement(DrivePanel, { view: { ...view, state: 'finished' } }))).not.toContain('min left');
});

it('keeps the completed receipt when the next foreground app is not allowed', async () => {
  vi.useFakeTimers();
  const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected provider call'));
  try {
    const { port, views } = live([]);
    port.read.mockResolvedValueOnce(reading)
      .mockResolvedValueOnce({ ...reading, app: 'Notes', exe: 'notes.exe' });
    const next = vi.fn().mockResolvedValueOnce(click(1));
    const session = new DriveSession(() => port, next, () => ({ only: ['CalculatorApp'], never: [] }),
      view => views.push(view));
    session.enable(true);
    const pending = session.run({ mode: 'ask', goal: 'Add one and one', vision: false }, local, vi.fn(), vi.fn());
    await vi.advanceTimersByTimeAsync(251);
    expect(await pending).toMatch(/not allowed in Notes\..*Done before that: One · click 1\./);
    expect(port.execute).toHaveBeenCalledExactlyOnceWith(click(1), true);
    expect(next).toHaveBeenCalledOnce();
    expect(port.close).toHaveBeenCalledOnce();
    expect(views.at(-1)).toMatchObject({ state: 'stopped', proposalId: undefined, steps: ['One · click 1'] });
    expect(session.lastRecord('settings')?.actions).toEqual([{ op: 'click', target: 'One' }]);
    expect(network).not.toHaveBeenCalled();
  } finally { network.mockRestore(); vi.useRealTimers(); }
});

it('stops going round between two views without an end', async () => {
  vi.useFakeTimers();
  try {
    const { port, run } = live(Array.from({ length: 120 }, () => [click(1)]));
    let count = 0;
    port.read.mockImplementation(async () => ({ ...reading, controls: [button(1, count++ % 2 ? 'Overview' : 'Details')] }));
    const pending = run();
    await vi.advanceTimersByTimeAsync(40_000);
    expect(await pending).toContain('without visible progress');
    expect(port.execute).toHaveBeenCalledTimes(100);
  } finally { vi.useRealTimers(); }
});

describe('reading the app back after a step', () => {
  const page = (label: string): Reading => ({ ...reading, controls: [button(1, label), button(2, 'Plus')] });
  const told = (next: ReturnType<typeof live>['next']) => next.mock.calls.map(options => (options[4] as Completed[]));

  it('tells the next plan which control was used and whether the window changed', async () => {
    const { port, next, run } = live([[click(1)], [click(2)], [click(1)]]);
    port.read.mockResolvedValueOnce(page('Start')).mockResolvedValueOnce(page('Overview')).mockResolvedValue(page('Overview'));
    await run();
    expect(told(next).at(-1)).toEqual([
      { ...click(1), control: 'Start', kind: 'button', changed: true },
      { ...click(2), control: 'Plus', kind: 'button', changed: false },
      { ...click(1), control: 'Overview', kind: 'button', changed: false },
    ]);
  });

  it('reads back each line of a batch', async () => {
    const { next, run, port } = live([[click(1), click(2)]], [reading]);
    port.read.mockResolvedValueOnce(reading).mockResolvedValue(page('Result'));
    await run();
    expect(told(next).at(-1)?.map(step => step.changed)).toEqual([false, true]);
  });

  it('does not take a change the owner made during a pause for the step’s own', async () => {
    const { port, next, run, session, views } = live([[click(1)]]);
    port.read.mockResolvedValueOnce(reading).mockResolvedValue(page('Elsewhere'));
    port.pause.mockImplementation(() => { paused?.('pause'); });
    let paused: ((reason: 'pause') => void) | undefined;
    port.execute.mockImplementation(async () => { setTimeout(() => session.control('pause', views.at(-1)!.controlId)); });
    Object.assign(session, { open: (_on: boolean, _signal: AbortSignal, interrupt: (reason?: 'pause') => void) => { paused = interrupt; return port; } });
    const work = run();
    await vi.waitFor(() => expect(views.at(-1)?.state).toBe('paused'));
    session.control('resume', views.at(-1)!.controlId);
    await work;
    expect(told(next).at(-1)).toEqual([{ ...click(1), control: 'One', kind: 'button' }]);
  });

  it('only says that nothing changed where a change would show', () => {
    expect(leftMark(click(1), reading, reading)).toBe(false);
    expect(leftMark({ op: 'type', id: 1, text: 'hi' }, reading, reading)).toBeUndefined();
    expect(leftMark({ op: 'press', id: 1, key: 'Left' }, reading, reading)).toBeUndefined();
    expect(leftMark({ op: 'press', id: 1, key: 'Enter' }, reading, reading)).toBe(false);
    const change = { frame: 2, previous: 1, imageChanged: true, sizeChanged: false, added: [], removed: [], updated: [] };
    expect(leftMark(click(1), reading, { ...reading, change })).toBe(true);
    // The first picture after a pause has nothing to compare with.
    expect(leftMark(click(1), reading, { ...reading, change: { ...change, previous: undefined } })).toBe(false);
  });

  it('sends names instead of old control numbers', () => {
    expect(recount({ ...click(7), control: 'Save', kind: 'button', changed: false })).toEqual({ did: 'click', control: 'Save', kind: 'button', after: 'nothing changed' });
    expect(recount({ op: 'type', id: 3, text: 'hello', control: 'Search', kind: 'text field' })).toEqual({ did: 'type', control: 'Search', kind: 'text field', text: 'hello' });
    expect(recount({ op: 'keys', chord: 'Ctrl+B', changed: true })).toEqual({ did: 'keys Ctrl+B', after: 'window changed' });
  });
});

it('keeps a task-originated request at 240 characters before opening a helper', async () => {
  const open = vi.fn(() => { throw new Error('Unexpected helper'); });
  const begin = vi.fn();
  const session = new DriveSession(open);
  const goal = 'Plan this ordinary lunch. '.repeat(10).trim();
  expect(goal.length).toBeGreaterThan(240);
  await expect(session.runForTask({ mode: 'dry', goal, vision: false }, local, vi.fn(), begin)).rejects.toThrow();
  expect(open).not.toHaveBeenCalled();
  expect(begin).not.toHaveBeenCalled();
});

it('retains the accepted-step count per view when pausing and resuming the same session', () => {
  const stall = new StallCheck(), step = stepFingerprint(click(1), reading);
  for (let count = 0; count < 50; count++) {
    stall.clear(); // A physical pause between steps.
    expect(stall.repeats(step)).toBe(false);
    stall.accepted(step);
  }
  stall.clear();
  expect(stall.repeats(step)).toBe(true);
  expect(stall.repeats(stepFingerprint(click(1), { ...reading, controls: [button(1, 'Another page')] }))).toBe(false);
});

it('keeps read-back names in untrusted user data, outside the planner instructions', async () => {
  const sent = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(
    'data: {"choices":[{"delta":{"content":"click 1"}}]}\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } }));
  const history: Completed[] = [{ op: 'click', id: 1, control: 'Earlier window caption', kind: 'button', changed: false }];
  const answer = await planSteps(local, vi.fn(), 'Add one and one', reading, history, new AbortController().signal).next();
  expect(answer.value).toEqual(click(1));
  const messages: { role: string; content: string }[] = JSON.parse(String(sent.mock.calls[0][1]?.body)).messages;
  expect(messages.find(message => message.role === 'system')?.content).not.toContain('Earlier window caption');
  const user = messages.find(message => message.role === 'user')?.content;
  expect(user).toContain('Earlier window caption');
  expect(user).toContain('nothing changed');
});
