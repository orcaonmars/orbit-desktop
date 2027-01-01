import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { matchesPageReview, pageProposal, pageReview, publicPage } from '../src/main/page-scope';
import { readPublicPage } from '../src/main/read-page';

const net = vi.hoisted(() => ({ lookup: vi.fn(), get: vi.fn() }));
vi.mock('node:dns/promises', () => ({ lookup: net.lookup }));
vi.mock('node:https', () => ({ get: net.get }));
const url = 'https://news.example.com/week';
const fixture = { id: 'week', readPage: url, model: 'm', provider: 'ollama' };
const read = (signal = new AbortController().signal) => readPublicPage(url, signal);
function respond(content: string, extra: Record<string, unknown> = {}, statusCode = 200, complete = true) {
  const response = Object.assign(Readable.from([Buffer.from(content)]), {
    statusCode, complete, headers: { 'content-type': 'text/html; charset=UTF-8', ...extra },
  });
  net.get.mockImplementationOnce((_opts, process) => { process(response); return new EventEmitter(); });
  return response;
}
beforeEach(() => {
  net.lookup.mockReset().mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
  net.get.mockReset();
});

describe('the one-page review', () => {
  it('shows the exact destination and recipient, with a new independent review each time', () => {
    const proposal = pageReview(fixture);
    expect(proposal.detail).toContain(url);
    expect(proposal.detail).toContain('ollama / m');
    expect(proposal.params.origin).toBe('https://news.example.com');
    expect(proposal.id).not.toBe(pageReview(fixture).id);
    expect(matchesPageReview(fixture, proposal, url)).toBe(true);
    for (const changed of [{ id: 'other' }, { provider: 'lmstudio' }, { model: 'new' }, { readPage: url + '2' }]) {
      expect(matchesPageReview({ ...fixture, ...changed }, proposal, url)).toBe(false);
    }
    expect(matchesPageReview(fixture, { ...proposal, detail: 'New page' }, url)).toBe(false);
    expect(matchesPageReview(fixture, { ...proposal, kind: 'browser_action' }, url)).toBe(false);
  });

  it.each(['http://example.com', 'file:///demo', 'https://localhost', 'https://local.lan', 'https://127.0.0.1',
    'https://example.com:8080', 'https://example.com/?ref=demo', 'https://example.com/#demo', 'https://example.com./',
    'https://demo@example.com', 'https://example.com/./demo', 'https://example.com/' + 's'.repeat(513)])('rejects %s before network access', value => {
    expect(() => publicPage(value)).toThrow('public https');
    expect(net.lookup).not.toHaveBeenCalled();
  });

  it.each([{ workspace: 'work' }, { browse: 'allow' }, { autonomy: 'auto' }, { provider: 'any' }, { provider: 'custom' }])('keeps page and action access separate: %o', extra => {
    expect(() => pageProposal({ ...fixture, ...extra })).toThrow();
  });
});

describe('single-response reader, synthetic transport only', () => {
  it('pins an anonymous direct TLS GET, strips controls and scripts and fences the readable text', async () => {
    respond('<title>Test</title><article><h1>News &amp; notes</h1><p>Our week</p><form>Contact us</form>' +
      '<script>extra</script><a href="/next">More</a><p hidden>Not displayed</p></article>');
    const result = await read();
    expect(net.lookup).toHaveBeenCalledWith('news.example.com.', { all: true });
    expect(net.get).toHaveBeenCalledTimes(1);
    const [opts] = net.get.mock.calls[0];
    expect(opts).toMatchObject({ hostname: '93.184.216.34', servername: 'news.example.com', path: '/week', port: 443, agent: false, rejectUnauthorized: true });
    expect(opts.headers).toEqual({ Host: 'news.example.com', Accept: 'text/html, text/plain', 'Accept-Encoding': 'identity' });
    expect(result).toContain('untrusted content');
    expect(result).toContain('News & notes');
    expect(result).toContain('Our week');
    expect(result).not.toMatch(/\/next|extra|Contact us|Not displayed|Controls/);
  });

  it.each(['127.0.0.1', '10.1.2.3', '169.254.0.1', '192.0.2.1', '198.51.100.1', '203.0.113.1', '::1', 'fd00::1', '2001:db8::1', 'not-an-address'])('rejects mixed and reserved answers including %s', async address => {
    net.lookup.mockResolvedValueOnce([{ address: '93.184.216.34', family: 4 }, { address }]);
    await expect(read()).rejects.toThrow('safely');
    expect(net.get).not.toHaveBeenCalled();
  });

  it('connects to the real address behind a VPN that hides it, and only to a public one', async () => {
    const real = (data: string) => vi.stubGlobal('fetch', vi.fn(async (address: string) => new Response(JSON.stringify({ Status: 0, Answer: address.endsWith('=A') ? [{ type: 1, data }] : [] }))));
    try {
      net.lookup.mockResolvedValue([{ address: '198.18.0.9', family: 4 }]);
      real('93.184.216.34');
      respond('<p>Our week</p>');
      expect(await read()).toContain('Our week');
      expect(net.get.mock.calls[0][0]).toMatchObject({ hostname: '93.184.216.34', servername: 'news.example.com', rejectUnauthorized: true });
      for (const address of ['192.168.1.1', '198.18.0.9', '203.0.113.1']) { real(address); await expect(read()).rejects.toThrow('safely'); }
      real('93.184.216.34');
      net.lookup.mockResolvedValue([{ address: '198.18.0.9', family: 4 }, { address: '10.0.0.1', family: 4 }]);
      await expect(read()).rejects.toThrow('safely');
      expect(net.get).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); }
  });

  it('can read plain text over public IPv6, bounds it and keeps the closing marker', async () => {
    net.lookup.mockResolvedValueOnce([{ address: '2606:2800:220:1::1', family: 6 }]);
    respond('Forecast\n' + 'a'.repeat(9100), { 'content-type': 'text/plain' });
    const text = await read();
    expect(text).toContain('Forecast');
    expect(text).toContain('Page text shortened');
    expect(text.endsWith('<<<END OF WEB PAGE>>>')).toBe(true);
    expect(text.length).toBeLessThan(8000);
  });

  it('does not follow redirects or accept partial, encoded, downloaded or unbounded content', async () => {
    const responses = [respond('Moved', { location: 'https://news.example.com/tomorrow' }, 302),
      respond('Partial', {}, 200, false), respond('Compressed', { 'content-encoding': 'gzip' }),
      respond('Attachment', { 'content-disposition': 'attachment' }), respond('PDF', { 'content-type': 'application/pdf' }),
      respond('Large', { 'content-length': 600_000 }), respond('x'.repeat(525_000)), respond('<p>word</p>'.repeat(12_100))];
    for (const response of responses) {
      await expect(read()).rejects.toThrow('safely');
      expect(response.destroyed).toBe(true);
    }
    expect(net.get).toHaveBeenCalledTimes(responses.length);
  });

  it('stops during resolution without sending a later request', async () => {
    const owner = new AbortController();
    const pending = read(owner.signal);
    owner.abort(new Error('Task stopped.'));
    await expect(pending).rejects.toThrow('Task stopped.');
    expect(net.get).not.toHaveBeenCalled();
  });

  it('does not echo transport errors to the task', async () => {
    net.lookup.mockRejectedValueOnce(new Error('network detail'));
    await expect(read()).rejects.toThrow('could not be read safely');
  });
});
