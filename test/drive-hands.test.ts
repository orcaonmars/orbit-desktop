import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, expect, it, vi } from 'vitest';
import { spawn } from 'node:child_process';
import { openScreen, type Control, type Reading } from '../src/main/drive/screen';
import { review } from '../src/main/drive/gate';
import { parseAction } from '../src/main/drive/planner';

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

async function fixture(takeover?: (reason?: 'pause') => void) {
  vi.useFakeTimers();
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill: vi.fn() });
  vi.mocked(spawn).mockReturnValue(child as unknown as ReturnType<typeof spawn>);
  const controller = new AbortController();
  const port = openScreen(true, controller.signal, takeover ?? (() => controller.abort()), 'Calculator', false);
  const read = port.read(false);
  child.stdout.write('{"app":"Calculator","exe":"CalculatorApp.exe"}\n');
  await Promise.resolve();
  const { id: _id, ...item } = button;
  child.stdout.write(JSON.stringify({ app: 'Calculator', exe: 'CalculatorApp.exe', items: [item],
    png: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aS9kAAAAASUVORK5CYII=' }) + '\n');
  await read;
  return { port, child, controller };
}

it.runIf(process.platform === 'win32')('interrupts the model and pending approval independently of the request loop', async () => {
  for (const approve of [false, true]) {
    const { port, child, controller } = await fixture();
    const pending = approve ? port.execute(click, true) : undefined;
    child.stdout.write('{"paused":true}\n');
    expect(controller.signal.aborted).toBe(true);
    if (pending) await expect(pending).rejects.toThrow();
    child.stdout.write('{"executed":true}\n');
    await expect(port.execute(click, false)).rejects.toThrow();
    vi.advanceTimersByTime(1300);
    expect(child.kill).toHaveBeenCalled();
  }
});

it.runIf(process.platform === 'win32')('requires a new observation after each single-use approval', async () => {
  const { port, child } = await fixture();
  const run = port.execute(click, true);
  expect(child.stdin.read().toString()).toBe('identify\nread\nask click 1\n');
  child.stdout.write('{"executed":true}\n');
  await run;
  await expect(port.execute(click, true)).rejects.toThrow();
  port.close();
});

it.runIf(process.platform === 'win32')('only points once at an inspected target in the read-only helper', async () => {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill: vi.fn() });
  vi.mocked(spawn).mockReturnValue(child as unknown as ReturnType<typeof spawn>);
  const port = openScreen(true, new AbortController().signal, vi.fn(), 'any', 'guide');
  const read = port.read(false);
  child.stdout.write('{"app":"Calculator","exe":"CalculatorApp.exe"}\n');
  await Promise.resolve();
  const { id: _id, ...item } = button;
  child.stdout.write(JSON.stringify({ app: 'Calculator', exe: 'CalculatorApp.exe',
    items: [item, { ...item, label: 'Minus', x: 500 }], png: '' }) + '\n');
  await read;
  await expect(port.execute(click, true)).rejects.toThrow();
  await expect(port.point([{ id: 4, shape: 'box' }])).rejects.toThrow();
  const shown = port.point([{ id: 1, shape: 'box' }, { id: 2, shape: 'arrow' }]);
  expect(child.stdin.read().toString()).toBe('identify\nread\npoint 1:box 2:arrow\n');
  child.stdout.write('{"pointed":true}\n');
  await shown;
  await expect(port.point([{ id: 1, shape: 'ring' }])).rejects.toThrow();
  port.close();
});

it.runIf(process.platform === 'win32')('only sends an asked native action in the pointer-free helper', async () => {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill: vi.fn() });
  vi.mocked(spawn).mockReturnValue(child as unknown as ReturnType<typeof spawn>);
  const port = openScreen(true, new AbortController().signal, vi.fn(), 'any', 'semantic');
  await expect(port.read(true)).rejects.toThrow();
  const read = port.read(false);
  child.stdout.write('{"app":"Calculator","exe":"CalculatorApp.exe"}\n');
  await Promise.resolve();
  const { id: _id, ...item } = button;
  child.stdout.write(JSON.stringify({ app: 'Calculator', exe: 'CalculatorApp.exe', items: [item], png: '' }) + '\n');
  await read;
  await expect(port.execute({ op: 'scroll', id: 1, ticks: 2 }, false)).rejects.toThrow();
  const clicked = port.execute(click, false);
  expect(child.stdin.read().toString()).toBe('identify\nread\nask click 1\n');
  child.stdout.write('{"executed":true}\n');
  await clicked;
  port.close();
});

it.runIf(process.platform === 'win32')('names the level to the helper and reuses a reading only after the helper checks it', async () => {
  const { port, child } = await fixture();
  child.stdin.read();
  await expect(port.again()).rejects.toThrow();
  const run = port.execute(click, false);
  expect(child.stdin.read().toString()).toBe('auto click 1\n');
  child.stdout.write('{"executed":true}\n');
  await run;
  const again = port.again();
  expect(child.stdin.read().toString()).toBe('again\n');
  child.stdout.write('{"same":true,"focus":1}\n');
  expect((await again)?.controls[0].focused).toBe(true);
  const changed = port.execute(click, false);
  child.stdout.write('{"changed":true}\n');
  expect(await changed).toBe('changed');
  await expect(port.again()).rejects.toThrow();
  await expect(port.execute(click, false)).rejects.toThrow();
  port.close();
});

it.runIf(process.platform === 'win32')('drops the reading when the helper says the window changed, and refuses a malformed answer', async () => {
  for (const reply of ['{"same":false,"focus":0}', '{"same":true,"focus":2}', '{"same":true}', '{"same":1,"focus":0}']) {
    const { port, child } = await fixture();
    const run = port.execute(click, false);
    child.stdout.write('{"executed":true}\n');
    await run;
    const again = port.again();
    child.stdout.write(reply + '\n');
    if (reply.startsWith('{"same":false')) expect(await again).toBeUndefined();
    else await expect(again).rejects.toThrow();
    await expect(port.execute(click, false)).rejects.toThrow();
    port.close();
  }
});

it.runIf(process.platform === 'win32')('requires a pause acknowledgement and new observation after Resume', async () => {
  const pause = vi.fn();
  const { port, child } = await fixture(pause);
  const pending = port.execute(click, true);
  port.pause();
  await expect(port.resume()).rejects.toThrow();
  child.stdout.write('{"paused":true}\n');
  await expect(pending).rejects.toThrow();
  expect(pause).toHaveBeenCalledWith('pause');
  const resumed = port.resume();
  child.stdout.write('{"resumed":true}\n');
  await resumed;
  await expect(port.execute(click, false)).rejects.toThrow();
  expect(child.stdin.read().toString()).toBe('identify\nread\nask click 1\npause\nresume\n');
  port.close();
});

it.runIf(process.platform === 'win32')('never requests controls or pixels until the program passes policy', async () => {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill: vi.fn() });
  vi.mocked(spawn).mockReturnValue(child as unknown as ReturnType<typeof spawn>);
  const port = openScreen(true, new AbortController().signal, vi.fn(), 'any', true,
    () => ({ only: [], never: ['Calculator'] }));
  const read = port.read(true);
  child.stdout.write('{"app":"Calculator","exe":"CalculatorApp.exe"}\n');
  await expect(read).rejects.toThrow();
  expect(child.stdin.read().toString()).toBe('identify\n');
  expect(child.kill).toHaveBeenCalledOnce();
});
