import { afterEach, expect, it, vi } from 'vitest';
import { spawn } from 'node:child_process';
import { openScreen, type Control, type Reading } from '../src/main/drive/screen';
import { review } from '../src/main/drive/gate';
import { parseAction } from '../src/main/drive/planner';
import { fakeHelper } from './drive/wire';

vi.mock('node:child_process', () => ({ spawn: vi.fn() }));
afterEach(() => { vi.useRealTimers(); vi.resetAllMocks(); });

const button: Control = { id: 1, x: 0, y: 0, width: 32, height: 50, label: 'Plus', kind: 'button', focused: false };
const reading: Reading = { app: 'Calculator', exe: 'CalculatorApp.exe', controls: [button] };
const click = parseAction('click 1');

it('only skips review for narrowly classified controls and refuses credential fields', () => {
  expect(review(reading, click, false).ask).toBe(false);
  expect(review(reading, click, true).ask).toBe(true);
  for (const label of ['Pay', 'Send', 'Sign in', 'Delete', 'Undo', 'Clear', 'Unknown']) {
    expect(review({ ...reading, controls: [{ ...button, label }] }, click, false).ask).toBe(true);
  }
  for (const controls of [[], [button, button], [{ ...button, label: 'Password' }]])
    expect(() => review({ ...reading, controls }, click, false)).toThrow();
  const type = parseAction('type 1 "Hello"');
  expect(() => review(reading, type, false)).toThrow();
  const editor: Control = { ...button, kind: 'document', label: 'Text editor' };
  const notepad = { app: 'Notepad', exe: 'Notepad.exe' };
  expect(() => review({ ...notepad, controls: [editor] }, type, false)).toThrow();
  expect(review({ ...notepad, controls: [{ ...editor, focused: true }] }, type, false).ask).toBe(true);
  expect(() => review({ ...reading, controls: [{ ...button, hidden: true }] }, click, false)).toThrow();
});

const program = { app: 'Calculator', exe: 'CalculatorApp.exe' };
const { id: _id, ...item } = button;
const window = { ...program, items: [item] };
const windows = it.runIf(process.platform === 'win32');
const tick = () => new Promise(resolve => setImmediate(resolve));

/** An open session, with its requests up to here already read. */
function open(kind: Parameters<typeof openScreen>[4] = false, interrupt: (reason?: 'pause') => void = vi.fn(), ...rest: [apps?: Parameters<typeof openScreen>[5]]) {
  const helper = fakeHelper();
  vi.mocked(spawn).mockReturnValue(helper.child as unknown as ReturnType<typeof spawn>);
  const controller = new AbortController();
  const port = openScreen(true, controller.signal, interrupt, 'any', kind, ...rest);
  expect(helper.requests()).toEqual([{ type: 'start' }]);
  return { ...helper, port, controller };
}
async function read({ port, send, sendFrame, requests }: ReturnType<typeof open>, shown = window, frame = 1) {
  const reading = port.read(false);
  send('window', program);
  await tick();
  sendFrame(shown, frame);
  await reading;
  expect(requests()).toEqual([{ type: 'look' }, { type: 'read', picture: 'none', edge: 0, kilopixels: 0 }]);
}
async function fixture(interrupt?: (reason?: 'pause') => void) {
  const session = open(false, interrupt);
  await read(session);
  return session;
}
const step = { type: 'step', frame: 1, step: 1, line: 'click 1', minimum: 'key' };
const result = { frame: 1, step: 1, status: 'applied', reviewMs: 312, actionMs: 7 };

windows('interrupts the model and pending approval independently of the request loop', async () => {
  for (const approve of [false, true]) {
    const lost = vi.fn(), { port, child, send } = await fixture(lost);
    const pending = approve ? port.execute(click, true) : undefined;
    send('paused');
    if (pending) await expect(pending).rejects.toThrow();
    await tick();
    expect(lost).toHaveBeenCalledExactlyOnceWith('pause');
    // A result for the step that the pause ended is not the answer to anything.
    send('result', result);
    await tick();
    expect(child.kill).toHaveBeenCalled();
    await expect(port.execute(click, false)).rejects.toThrow();
  }
});

windows('ends when the helper takes too long to answer', async () => {
  const lost = vi.fn(), { port, child } = await fixture(lost);
  vi.useFakeTimers();
  const pending = expect(port.execute(click, true)).rejects.toThrow();
  vi.advanceTimersByTime(35_000);
  await pending;
  expect(child.kill).toHaveBeenCalledOnce();
  expect(lost).toHaveBeenCalledOnce();
});

windows('requires a new observation after each single-use approval', async () => {
  const { port, requests, send } = await fixture();
  const run = port.execute(click, true);
  expect(requests()).toEqual([step]);
  send('result', result);
  expect(await run).toEqual({ reviewMs: 312, actionMs: 7 });
  await expect(port.execute(click, true)).rejects.toThrow();
  port.close();
});

windows('only points once at an inspected target in the read-only helper', async () => {
  const session = open('guide'), { port, requests, send } = session;
  await read(session, { ...window, items: [item, { ...item, label: 'Minus', x: 500 }] });
  await expect(port.execute(click, true)).rejects.toThrow();
  await expect(port.point([{ id: 4, shape: 'box' }])).rejects.toThrow();
  const shown = port.point([{ id: 1, shape: 'box' }, { id: 2, shape: 'arrow' }]);
  expect(requests()).toEqual([{ type: 'point', frame: 1, marks: '1:box 2:arrow' }]);
  send('pointed', { frame: 1, voice: 'off' });
  expect(await shown).toBeUndefined();
  await expect(port.point([{ id: 1, shape: 'ring' }])).rejects.toThrow();
  port.close();
});

windows('says whether Windows had a voice for the marks', async () => {
  for (const voice of ['spoken', 'missing', 'off']) {
    const session = open('guide-voice'), { port, send } = session;
    await read(session);
    const shown = port.point([{ id: 1, shape: 'box' }]);
    send('pointed', { frame: 1, voice });
    if (voice === 'off') await expect(shown).rejects.toThrow();
    else expect(await shown).toBe(voice === 'spoken');
    port.close();
  }
});

windows('only sends an asked native action in the pointer-free helper', async () => {
  const session = open('semantic'), { port, requests, send } = session;
  await expect(port.read(true)).rejects.toThrow();
  await read(session);
  await expect(port.execute({ op: 'scroll', id: 1, ticks: 2 }, false)).rejects.toThrow();
  const clicked = port.execute(click, false);
  expect(requests()).toEqual([step]);
  send('result', result);
  await clicked;
  port.close();
});

windows('names the level to the helper and reuses a reading only after the helper checks it', async () => {
  const { port, requests, send } = await fixture();
  await expect(port.again()).rejects.toThrow();
  const run = port.execute(click, false);
  expect(requests()).toEqual([{ ...step, minimum: 'run' }]);
  send('result', result);
  await run;
  const again = port.again();
  expect(requests()).toEqual([{ type: 'again', frame: 1 }]);
  send('same', { frame: 1, same: true, focus: 1 });
  expect((await again)?.controls[0].focused).toBe(true);
  const changed = port.execute(click, false, 'count');
  expect(requests()).toEqual([{ ...step, step: 2, minimum: 'count' }]);
  send('result', { ...result, step: 2, status: 'stale', reviewMs: 0, actionMs: 0 });
  expect(await changed).toBe('changed');
  await expect(port.again()).rejects.toThrow();
  await expect(port.execute(click, false)).rejects.toThrow();
  port.close();
});

windows('drops the reading when the helper says the window changed, and refuses a malformed answer', async () => {
  for (const reply of [{ same: false, focus: 0 }, { same: true, focus: 2 }, { same: true }, { same: 1, focus: 0 }, { same: false, focus: 1 }]) {
    const { port, send } = await fixture();
    const run = port.execute(click, false);
    send('result', result);
    await run;
    const again = port.again();
    send('same', { frame: 1, ...reply });
    if (reply.same === false && !reply.focus) expect(await again).toBeUndefined();
    else await expect(again).rejects.toThrow();
    await expect(port.execute(click, false)).rejects.toThrow();
    port.close();
  }
});

windows('takes nothing for an answer that is about another step, frame or session', async () => {
  const good = JSON.stringify({ v: 2, session: 0, seq: 3, type: 'result', ...result });
  for (const [from, to] of [['"step":1', '"step":2'], ['"frame":1', '"frame":2'], ['"seq":3', '"seq":4'], ['"v":2', '"v":1'], ['"session":', '"session":1'],
    ['"applied"', '"failed"'], ['"applied"', '"refused"'], ['"applied"', '"approved"'], ['"reviewMs"', '"reviewMs":1,"reviewMs"'], ['{', '{ '], ['', '\ufeff']]) {
    const lost = vi.fn(), helper = fakeHelper();
    vi.mocked(spawn).mockReturnValue(helper.child as unknown as ReturnType<typeof spawn>);
    const port = openScreen(true, new AbortController().signal, lost, 'any', false);
    const session = JSON.parse(helper.child.stdin.read().toString()).session;
    helper.child.stdin.unshift(JSON.stringify({ v: 2, session, seq: 1, type: 'start' }) + '\n');
    helper.requests();
    await read({ ...helper, port, controller: new AbortController() });
    const run = port.execute(click, false);
    helper.child.stdout.write(good.replace('"session":0', '"session":' + session).replace(from, to) + '\n');
    await expect(run, to).rejects.toThrow();
    expect(helper.child.kill, to).toHaveBeenCalledOnce();
  }
});

it('keeps the later pause when resumed and paused arrive in the same turn', async () => {
  // Only the mocked transport is opened. No native process, screen or input is used.
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  let session: ReturnType<typeof open>;
  try {
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
    session = open();
  } finally { Object.defineProperty(process, 'platform', platform); }
  const { port, send, requests, child } = session;
  try {
    send('paused');
    const first = port.resume();
    send('resumed');
    send('paused');
    await expect(first).rejects.toThrow();
    await expect(port.execute(click, false)).rejects.toThrow();
    const next = port.resume();
    send('resumed');
    await next;
    expect(requests()).toEqual([{ type: 'resume' }, { type: 'resume' }]);
    expect(child.kill).not.toHaveBeenCalled();
    await read(session);
  } finally { port.close(); }
});

windows('requires a pause acknowledgement and new observation after Resume', async () => {
  const pause = vi.fn();
  const session = await fixture(pause), { port, requests, send } = session;
  const pending = port.execute(click, true);
  port.pause();
  await expect(port.resume()).rejects.toThrow();
  send('paused');
  await expect(pending).rejects.toThrow();
  expect(pause).toHaveBeenCalledWith('pause');
  const again = port.resume();
  send('paused');
  await expect(again).rejects.toThrow();
  expect(session.child.kill).not.toHaveBeenCalled();
  const resumed = port.resume();
  send('resumed');
  await resumed;
  await expect(port.execute(click, false)).rejects.toThrow();
  expect(requests()).toEqual([step, { type: 'pause' }, { type: 'resume' }, { type: 'resume' }]);
  await read(session, window, 2);
  const run = port.execute(click, true);
  expect(requests()).toEqual([{ ...step, frame: 2, step: 2 }]);
  send('result', { ...result, frame: 2, step: 2 });
  await run;
  port.close();
});

windows('never requests controls or pixels until the program passes policy', async () => {
  const { port, child, requests, send } = open(true, vi.fn(), () => ({ only: [], never: ['Calculator'] }));
  const reading = port.read(true);
  send('window', program);
  await expect(reading).rejects.toThrow();
  expect(requests()).toEqual([{ type: 'look' }]);
  expect(child.kill).toHaveBeenCalledOnce();
});

windows('asks for a picture by size and keeps its bytes as they came', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aS9kAAAAASUVORK5CYII=';
  const { port, requests, send, sendFrame } = open(true);
  const reading = port.read(true);
  send('window', program);
  await tick();
  sendFrame({ ...window, png });
  expect((await reading).frame).toEqual(Buffer.from(png, 'base64'));
  expect(requests()).toEqual([{ type: 'look' }, { type: 'read', picture: 'overview', edge: 0, kilopixels: 0 }]);
  port.close();
});

it('carries widened proof only on its complete Full-mode control frame, never as approval', async () => {
  // The native helper is a fixture: this tests both ends of the wire contract without reading a desktop.
  const openMock = (mode: Parameters<typeof open>[0]) => {
    const original = Object.getOwnPropertyDescriptor(process, 'platform')!;
    try {
      Object.defineProperty(process, 'platform', { ...original, value: 'win32' });
      return open(mode);
    } finally { Object.defineProperty(process, 'platform', original); }
  };
  const identity = { app: 'Settings', exe: 'SystemSettings.exe' };
  for (const [mode, complete] of [['full', true], ['full', false], [false, true]] as const) {
    const { port, requests, send, sendFrame } = openMock(mode);
    try {
      const reading = port.read(false);
      send('window', identity);
      await tick();
      sendFrame({ ...identity, complete, items: [{ ...item, kind: 'checkbox', label: 'Night light' }] });
      if (mode !== 'full') { await expect(reading).rejects.toThrow(); continue; }
      const observed = await reading;
      expect(observed.completeContext).toBe(complete ? true : undefined);
      expect(observed.autoContext).toBeUndefined();
      requests();
      const applied = port.execute(click, false);
      const proposed = requests();
      send('result', result);
      await applied;
      expect(proposed).toEqual([{ ...step, minimum: complete ? 'run' : 'key' }]);
      const again = port.again();
      expect(requests()).toEqual([{ type: 'again', frame: 1 }]);
      send('same', { frame: 1, same: true, focus: 1 });
      expect((await again)?.completeContext).toBe(complete ? true : undefined);
      const confirmed = port.execute(click, true);
      expect(requests()).toEqual([{ ...step, step: 2, minimum: 'key' }]);
      send('result', { ...result, step: 2 });
      await confirmed;
      const different = port.again();
      send('same', { frame: 1, same: false, focus: 0 });
      expect(await different).toBeUndefined();
      await expect(port.execute(click, false)).rejects.toThrow();
    } finally { port.close(); }
  }
});
