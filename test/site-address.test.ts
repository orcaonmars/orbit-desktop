import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkBrowseUrl } from '../src/main/browse';
import { checkSite, isStandInAddress, NoSuchSite, realAddresses } from '../src/main/site-address';

const at = (...addresses: string[]) => async () => addresses.map(address => ({ address }));
const site = 'https://news.example.com/week';
const inward = 'this computer or your local network';

describe('a site name', () => {
  it('opens at a public address without asking anyone else', async () => {
    const real = vi.fn();
    await checkSite(site, { lookup: at('93.184.216.34'), real });
    await checkSite('http://news.example.com/', { lookup: at('93.184.216.34'), real });
    expect(real).not.toHaveBeenCalled();
  });

  it.each(['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.1.1', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:198.18.0.5', 'fc00::5'])('never opens at %s, alone or next to others', async address => {
    const real = vi.fn(async () => ['93.184.216.34']);
    for (const found of [at(address), at('93.184.216.34', address), at('198.18.0.5', address)]) await expect(checkSite(site, { lookup: found, real })).rejects.toThrow(inward);
    expect(real).not.toHaveBeenCalled();
  });

  it('opens behind a VPN with stand-in addresses when the real one is public', async () => {
    const real = vi.fn(async () => ['93.184.216.34', '2606:2800:220:1::1']);
    for (const address of ['198.18.0.5', '198.19.255.254']) await checkSite(site, { lookup: at(address), real });
    expect(real).toHaveBeenCalledWith('news.example.com');
  });

  it.each([[['192.168.1.1']], [['93.184.216.34', '10.0.0.5']], [['198.18.0.5']], [['127.0.0.1']], [['fd00::1']]])('stays closed behind such a VPN when the real address is %j', async addresses => {
    await expect(checkSite(site, { lookup: at('198.18.0.5'), real: async () => addresses })).rejects.toThrow(inward);
  });

  it('stays closed behind such a VPN over http, without a real address, and when that can’t be checked', async () => {
    const lookup = at('198.18.0.5'), real = vi.fn(async () => [] as string[]);
    await expect(checkSite('http://news.example.com/', { lookup, real })).rejects.toThrow('only https pages');
    expect(real).not.toHaveBeenCalled();
    await expect(checkSite(site, { lookup, real })).rejects.toThrow(NoSuchSite);
    await expect(checkSite(site, { lookup, real: async () => { throw new Error('could not check'); } })).rejects.toThrow('could not check');
    await expect(checkSite(site, { lookup: async () => { throw new Error('ENOTFOUND'); } })).rejects.toThrow(NoSuchSite);
  });

  it('can’t be an address from that range', async () => {
    for (const url of ['https://198.18.0.5/', 'https://198.19.1.1/', 'https://3323068421/', 'https://[::ffff:198.18.0.5]/']) {
      expect(checkBrowseUrl(url), url).toHaveProperty('error');
      await expect(checkSite(url), url).rejects.toThrow(inward);
    }
    expect(['198.17.0.1', '198.20.0.1', '198.18.0.5.example.com', '::ffff:198.18.0.5'].some(isStandInAddress)).toBe(false);
  });
});

describe('the real address', () => {
  afterEach(() => vi.unstubAllGlobals());
  const json = (value: unknown) => new Response(JSON.stringify(value));
  const answer = (...data: string[]) => json({ Status: 0, Answer: [{ type: 5, data: 'edge.example.net.' }, ...data.map(item => ({ type: item.includes(':') ? 28 : 1, data: item }))] });
  const serve = (reply: (url: URL) => Response | Promise<Response>) => { const ask = vi.fn(async (url: string, _init?: RequestInit) => reply(new URL(url))); vi.stubGlobal('fetch', ask); return ask; };

  it('comes from an encrypted public service and covers IPv4 and IPv6', async () => {
    const ask = serve(url => url.searchParams.get('type') === 'A' ? answer('93.184.216.34') : answer('2606:2800:220:1::1'));
    expect(await realAddresses('news.example.com')).toEqual(['93.184.216.34', '2606:2800:220:1::1']);
    expect(ask.mock.calls.map(([url]) => url)).toEqual(['https://1.1.1.1/dns-query?name=news.example.com&type=A', 'https://1.1.1.1/dns-query?name=news.example.com&type=AAAA']);
    expect(ask.mock.calls[0][1]).toMatchObject({ redirect: 'error', credentials: 'omit' });
  });

  it('comes from the second service when the first one can’t answer in full', async () => {
    for (const bad of [() => { throw new Error('blocked'); }, () => new Response('', { status: 503 }), () => new Response('<html>'), () => json({ Status: 2 }), () => json({ Status: 0, Answer: [{ type: 1, data: 'nonsense' }, { type: 28, data: 'nonsense' }] })]) {
      const ask = serve(url => url.host === '1.1.1.1' && url.searchParams.get('type') === 'AAAA' ? bad() : url.searchParams.get('type') === 'A' ? answer('93.184.216.34') : json({ Status: 0 }));
      expect(await realAddresses('news.example.com')).toEqual(['93.184.216.34']);
      expect(ask).toHaveBeenCalledTimes(4);
    }
  });

  it('is empty for a name that doesn’t exist and an error when no service answers', async () => {
    serve(() => json({ Status: 3 }));
    expect(await realAddresses('gone.example.com')).toEqual([]);
    serve(() => { throw new Error('offline'); });
    await expect(realAddresses('news.example.com')).rejects.toThrow('could not check this one');
    await expect(realAddresses('news.example.com', AbortSignal.abort(new Error('Stopped.')))).rejects.toThrow('Stopped.');
  });
});
