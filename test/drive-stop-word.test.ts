import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, expect, it, vi } from 'vitest';
import { openScreen } from '../src/main/drive/screen';
import { DriveSession } from '../src/main/drive/session';

vi.mock('node:child_process', () => ({ spawn: vi.fn(), execFile: vi.fn() }));
afterEach(() => { vi.clearAllMocks(); });

const local = { kind: 'ollama' as const, id: 'test', name: 'Test', model: 'fixture', url: '' };
const request = { mode: 'drive', goal: 'Click plus', vision: false, listen: true };
function helper() {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill: vi.fn() });
  vi.mocked(spawn).mockReturnValue(child as unknown as ReturnType<typeof spawn>);
  return child;
}
const args = () => vi.mocked(spawn).mock.calls.at(-1)![1];

it.runIf(process.platform === 'win32')('asks the helper to listen only when the owner chose that and input is possible', async () => {
  helper();
  openScreen(true, new AbortController().signal, vi.fn(), 'any', false).close();
  expect(args()).toEqual(['--session', 'any', 'input']);
  openScreen(true, new AbortController().signal, vi.fn(), 'any', true, undefined, true).close();
  expect(args()).toEqual(['--session', 'any', 'preview']);
  const child = helper(), port = openScreen(true, new AbortController().signal, vi.fn(), 'any', false, undefined, true);
  expect(args()).toEqual(['--session', 'any', 'input', 'listen']);
  child.stdout.write('{"listening":true}\n');
  expect(await port.listening()).toBe(true);
  port.close();
});

it.runIf(process.platform === 'win32')('stops the session when the helper hears the word and ends', async () => {
  const child = helper(), interrupt = vi.fn();
  const port = openScreen(true, new AbortController().signal, interrupt, 'any', false, undefined, true);
  child.stdout.write('{"listening":true}\n');
  await port.listening();
  child.emit('exit', 0);
  expect(interrupt).toHaveBeenCalledExactlyOnceWith();
  expect(() => port.pause()).toThrow();
});

it.runIf(process.platform === 'win32')('does not trust an answer nobody asked for, and hears nothing from a helper that ended', async () => {
  const child = helper(), interrupt = vi.fn();
  openScreen(true, new AbortController().signal, interrupt, 'any', false);
  child.stdout.write('{"listening":true}\n');
  await vi.waitFor(() => expect(interrupt).toHaveBeenCalled());
  const gone = helper(), port = openScreen(true, new AbortController().signal, vi.fn(), 'any', false, undefined, true);
  gone.emit('exit', 1);
  expect(await port.listening()).toBe(false);
});

it('does not start when Windows cannot listen, and a task cannot ask for it', async () => {
  const port = { close: vi.fn(), pause: vi.fn(), resume: vi.fn(), listening: vi.fn().mockResolvedValue(false), identify: vi.fn(), again: vi.fn(), point: vi.fn(), execute: vi.fn(), read: vi.fn() };
  const open = vi.fn(() => port), session = new DriveSession(open as never, vi.fn());
  session.enable(true);
  expect(await session.run(request, local, vi.fn(), vi.fn())).toContain('couldn’t listen for “stop”');
  expect(port.read).not.toHaveBeenCalled();
  open.mockClear();
  await expect(session.runForTask(request, local, vi.fn(), vi.fn())).rejects.toThrow();
  for (const mode of ['dry', 'guide']) await expect(session.run({ ...request, mode }, local, vi.fn(), vi.fn())).rejects.toThrow();
  expect(open).not.toHaveBeenCalled();
});
