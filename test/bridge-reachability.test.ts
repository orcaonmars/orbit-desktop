import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { answersAt, checkReach, openFirewallApps } from '../src/main/bridge/reachability';

it('says whether the port answers without sending anything', async () => {
  const got: Buffer[] = [];
  const server = createServer(socket => { socket.on('data', part => got.push(part)); });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  expect(await answersAt('127.0.0.1', port)).toBe(true);
  await new Promise(done => server.close(done));
  expect(await answersAt('127.0.0.1', port)).toBe(false);
  expect(got).toEqual([]);
});

it.each([['Public', 'public'], ['Private', 'private'], ['DomainAuthenticated', 'private'], ['', undefined], ['Something new', undefined]])(
  'reads the Windows network category %j', async (category, network) => {
    expect(await checkReach('192.168.1.5', 18813, async () => true, async () => category))
      .toEqual({ answers: true, host: '192.168.1.5', ...(network ? { network } : {}) });
  });

it('still answers when Windows gives no category, or this PC has no address', async () => {
  expect(await checkReach('192.168.1.5', 1, async () => false, async () => { throw new Error('no'); })).toEqual({ answers: false, host: '192.168.1.5' });
  expect(await checkReach(undefined, 1)).toEqual({ answers: false });
});

it.runIf(process.platform === 'win32')('opens only the Windows page for allowed apps', async () => {
  const child = Object.assign(new EventEmitter(), { unref: vi.fn() });
  const run = vi.fn(() => { setImmediate(() => child.emit('spawn')); return child; });
  await openFirewallApps(run as never);
  expect((run.mock.calls as unknown[][])[0].slice(0, 2)).toEqual([expect.stringMatching(/System32\\control\.exe$/i), ['/name', 'Microsoft.WindowsFirewall', '/page', 'pageConfigureApps']]);
});
