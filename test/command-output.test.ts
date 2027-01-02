import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { expect, it, vi } from 'vitest';
import { outputForModel, runShellCommand } from '../src/main/shell';

vi.mock('node:child_process', () => ({ spawn: vi.fn() }));

// A process with pipes but no operating-system handle. No command is launched.
function fixture(onOutput: (chunk: string) => void) {
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
  vi.mocked(spawn).mockReturnValueOnce(child as unknown as ChildProcess);
  const controller = new AbortController();
  const result = runShellCommand('.', 'fixture', controller.signal, onOutput);
  return { child, controller, result };
}

it('keeps the first stop reason and ignores late output', async () => {
  const emit = vi.fn();
  const { child, controller, result } = fixture(emit);
  child.stdout.write('before');
  controller.abort();
  child.stderr.emit('error', new Error('closed'));
  child.stdout.write('after');
  child.emit('close', 0);
  expect(await result).toMatchObject({ state: 'stopped', output: 'before' });
  expect(emit).toHaveBeenCalledOnce();
});

it.each(['reader', 'display'])('handles a disconnected %s as a failed command', async kind => {
  const { child, result } = fixture(() => { throw new Error('display closed'); });
  if (kind === 'reader') child.stdout.emit('error', new Error('reader closed'));
  else child.stdout.write('line');
  child.emit('close', 0);
  expect((await result).state).toBe('failed');
});

it('keeps the end of very long output, where a build says what failed', async () => {
  const emit = vi.fn();
  const { child, result } = fixture(emit);
  child.stdout.write('first line\n');
  for (let i = 0; i < 300; i++) child.stdout.write('x'.repeat(1000));
  child.stdout.write('\nerror: the last line');
  await new Promise(setImmediate);
  child.emit('close', 1);
  const done = await result;
  const total = 'first line\n'.length + 300_000 + '\nerror: the last line'.length;
  expect(done).toMatchObject({ state: 'failed', truncated: true });
  expect(done.output).toHaveLength(65_536);
  expect(done.output).toContain('[' + done.omitted!.toLocaleString('en-US') + ' characters left out by Pagoda]');
  expect(done.output.startsWith('first line\n')).toBe(true);
  expect(done.output.endsWith('error: the last line')).toBe(true);
  // What is on screen while it runs still stops at the limit.
  expect(emit.mock.calls.map(([text]) => text).join('')).toHaveLength(65_536);
  const sent = outputForModel(done.output, 16_000, done.omitted);
  expect(sent.endsWith('error: the last line')).toBe(true);
  expect(sent.match(/left out by Pagoda/g)).toHaveLength(1);
  expect(sent).toContain('[' + (total - 16_000).toLocaleString('en-US') + ' characters left out by Pagoda]');
});

it('keeps output at the limit whole', async () => {
  const { child, result } = fixture(() => {});
  child.stdout.write('a'.repeat(65_536));
  await new Promise(setImmediate);
  child.emit('close', 0);
  const done = await result;
  expect(done).toMatchObject({ truncated: false, output: 'a'.repeat(65_536) });
  expect(done.omitted).toBeUndefined();
});
