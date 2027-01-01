import { afterEach, expect, it, vi } from 'vitest';
import { neverReached, reachErrorMessage } from '../src/friendly-error';
import { proxyWait, throughSystemProxy } from '../src/main/system-proxy';

function setup(route: string | (() => Promise<string>)) {
  const direct = vi.fn(async () => new Response('direct'));
  const network = {
    resolveProxy: vi.fn(typeof route === 'string' ? async () => route : route),
    fetch: vi.fn(async () => new Response('proxy')),
  };
  const request = throughSystemProxy(direct as unknown as typeof fetch, network as never);
  return { direct, network, request, text: async (url: string, init?: RequestInit) => (await request(url, init)).text() };
}

afterEach(() => vi.useRealTimers());

it('sends a request through the proxy the system names', async () => {
  const { network, direct, text } = setup('PROXY 127.0.0.1:7890;DIRECT');
  const init = { method: 'POST', redirect: 'error', headers: { Authorization: 'Bearer demo' }, body: '{}' } as const;
  expect(await text('https://api.example.com/v1', init)).toBe('proxy');
  expect(direct).not.toHaveBeenCalled();
  expect(network.resolveProxy).toHaveBeenCalledWith('https://api.example.com/v1');
  expect(network.fetch).toHaveBeenCalledWith('https://api.example.com/v1', { ...init, credentials: 'omit', cache: 'no-store' });
});

it('leaves a request without a proxy as it was', async () => {
  for (const route of ['DIRECT', '', 'direct;PROXY 127.0.0.1:1']) {
    const { direct, network, text } = setup(route);
    const init = { method: 'POST' };
    expect(await text('https://api.example.com/v1', init)).toBe('direct');
    expect(direct).toHaveBeenCalledWith('https://api.example.com/v1', init);
    expect(network.fetch).not.toHaveBeenCalled();
  }
});

it('reaches this PC and the local network directly', async () => {
  const { network, text } = setup('PROXY 127.0.0.1:7890');
  for (const host of ['localhost:1234', '127.0.0.1:11434', '[::1]:1234', '192.168.1.20:1234', '10.0.0.4', '100.90.1.2', 'studio', 'studio.local', '[fd00::1]'])
    expect(await text('http://' + host + '/v1/models'), host).toBe('direct');
  expect(network.resolveProxy).not.toHaveBeenCalled();
  expect(await text('http://[2606:4700::1111]/')).toBe('proxy');
});

it('looks again for each request', async () => {
  let route = 'DIRECT';
  const { text } = setup(async () => route);
  expect(await text('https://api.example.com')).toBe('direct');
  route = 'SOCKS5 127.0.0.1:7891';
  expect(await text('https://api.example.com')).toBe('proxy');
});

it('goes on directly when the system gives no answer', async () => {
  expect(await setup(async () => { throw new Error('no'); }).text('https://api.example.com')).toBe('direct');
  vi.useFakeTimers();
  const { text } = setup(() => new Promise(() => {}));
  const waiting = text('https://api.example.com');
  await vi.advanceTimersByTimeAsync(proxyWait);
  expect(await waiting).toBe('direct');
});

it('keeps the reason of a stop, and the cause of a failure', async () => {
  const { network, request } = setup('PROXY 127.0.0.1:7890');
  const stopped = new AbortController();
  network.fetch.mockImplementationOnce(async () => { stopped.abort(new Error('Stopped by the owner')); throw new DOMException('The operation was aborted', 'AbortError'); });
  await expect(request('https://api.example.com', { signal: stopped.signal })).rejects.toThrow('Stopped by the owner');
  const dead = new Error('net::ERR_PROXY_CONNECTION_FAILED');
  network.fetch.mockRejectedValueOnce(dead);
  await expect(request('https://api.example.com')).rejects.toBe(dead);
  expect(reachErrorMessage(dead, 'Example')).toBe('A proxy on your network blocked the connection to Example. Check your proxy settings, then try again.');
  expect(neverReached(dead)).toBe(true);
});
