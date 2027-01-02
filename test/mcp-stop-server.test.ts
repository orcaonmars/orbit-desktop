import type { ChildProcess } from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';
import { closeGraceMs, stopServer } from '../src/main/mcp/stop-server';

const platform = process.platform;
afterEach(() => {
  Object.defineProperty(process, 'platform', { value: platform });
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const server = { pid: 4321 } as ChildProcess;
function onLinux(kill: (pid: number, signal?: string | number) => true) {
  Object.defineProperty(process, 'platform', { value: 'linux' });
  vi.useFakeTimers();
  return vi.spyOn(process, 'kill').mockImplementation(kill);
}

it('asks the whole group of a server outside Windows to close, then ends what is left', () => {
  const kill = onLinux(() => true);
  stopServer(server);
  expect(kill.mock.calls).toEqual([[-4321, 'SIGTERM']]);
  vi.advanceTimersByTime(closeGraceMs);
  expect(kill.mock.calls).toEqual([[-4321, 'SIGTERM'], [-4321, 'SIGKILL']]);
});

it('ends the group at once when Pagoda quits, because nothing would be left to come back', () => {
  const kill = onLinux(() => true);
  stopServer(server, true);
  vi.advanceTimersByTime(closeGraceMs);
  expect(kill.mock.calls).toEqual([[-4321, 'SIGKILL']]);
});

it('leaves it there when the group is gone already', () => {
  const kill = onLinux(() => { throw new Error('ESRCH'); });
  stopServer(server);
  vi.advanceTimersByTime(closeGraceMs);
  expect(kill).toHaveBeenCalledTimes(1);
});
