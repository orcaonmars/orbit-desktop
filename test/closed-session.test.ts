import type { App, Session } from 'electron';
import { expect, it, vi } from 'vitest';
import { closeSession } from '../src/main/closed-session';

it('sends every request of the app’s own windows to a closed port, and leaves other windows alone', async () => {
  const own = { setProxy: vi.fn(async () => undefined) };
  const on = vi.fn();
  await closeSession({ on } as unknown as App, own as unknown as Session);
  const [settings] = own.setProxy.mock.calls[0] as unknown as [{ mode: string; proxyRules: string; proxyBypassRules: string }];
  expect(settings).toMatchObject({ mode: 'fixed_servers', proxyRules: 'http://127.0.0.1:1' });
  // Without this rule, addresses on this computer would skip the proxy.
  expect(settings.proxyBypassRules).toContain('<-loopback>');

  const [name, created] = on.mock.calls[0] as [string, (event: unknown, contents: unknown) => void];
  expect(name).toBe('web-contents-created');
  const opened = (session: unknown) => {
    const contents = { session, setWebRTCIPHandlingPolicy: vi.fn() };
    created({}, contents);
    return contents.setWebRTCIPHandlingPolicy.mock.calls;
  };
  expect(opened(own)).toEqual([['disable_non_proxied_udp']]);
  expect(opened({})).toEqual([]);
});
