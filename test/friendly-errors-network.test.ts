import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectionTestMessage, copyFailedMessage, friendlyError, reachErrorMessage, replyCutOffMessage } from '../src/friendly-error';
import { listModels, probeLocalModels, streamChat } from '../src/main/provider';
import { copyWith } from '../src/ui/copy-status';
import { markDroppedFolders, prepareUpload } from '../src/ui/uploads';
import type { Connection } from '../src/shared';

const banned = /—|!/;
const source = (file: string) => readFileSync(join(process.cwd(), file), 'utf8').replace(/\r\n/g, '\n');
const connection = (name: string, kind: Connection['kind'] = 'custom', url = 'https://models.example.test/v1') =>
  ({ id: 'c1', name, kind, url, model: 'demo-model', keyMask: '' }) as unknown as Connection;

/** A fetch failure shaped like Node's: a bare TypeError whose cause carries the code. */
function fetchFailure(code: string, message = 'connect failed'): TypeError {
  return new TypeError('fetch failed', { cause: Object.assign(new Error(message), { code }) });
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('reachErrorMessage keeps the cause of a failed request', () => {
  const cases: [string, unknown, RegExp][] = [
    ['refused', fetchFailure('ECONNREFUSED'), /^Nothing answered at LM Studio\. If it runs on this PC, start it/],
    ['dns', fetchFailure('ENOTFOUND'), /^Pagoda couldn’t find LM Studio\. Check your connection and the address/],
    ['leaf signature', fetchFailure('UNABLE_TO_VERIFY_LEAF_SIGNATURE'), /secure connection to LM Studio because its certificate isn’t trusted/],
    ['self signed chain', fetchFailure('SELF_SIGNED_CERT_IN_CHAIN'), /certificate isn’t trusted/],
    ['self signed leaf', fetchFailure('DEPTH_ZERO_SELF_SIGNED_CERT'), /certificate isn’t trusted/],
    ['wrong host name', fetchFailure('ERR_TLS_CERT_ALTNAME_INVALID'), /certificate isn’t trusted/],
    ['expired', fetchFailure('CERT_HAS_EXPIRED'), /because its certificate has expired/],
    ['tunnel', new Error('net::ERR_TUNNEL_CONNECTION_FAILED'), /^A proxy on your network blocked the connection to LM Studio/],
    ['proxy refused', new Error('net::ERR_PROXY_CONNECTION_FAILED'), /^A proxy on your network blocked/],
    ['proxy 407', new TypeError('fetch failed', { cause: Object.assign(new Error('Proxy response (407) !== 200 when HTTP Tunneling'), { code: 'UND_ERR_ABORTED' }) }), /^A proxy on your network blocked/],
    ['proxy status', new TypeError('fetch failed', { cause: { statusCode: 407 } }), /^A proxy on your network blocked/],
    ['chromium refused', new Error('net::ERR_CONNECTION_REFUSED'), /^Nothing answered at LM Studio/],
    ['chromium dns', new Error('net::ERR_NAME_NOT_RESOLVED'), /^Pagoda couldn’t find LM Studio/],
    ['chromium certificate', new Error('net::ERR_CERT_AUTHORITY_INVALID'), /certificate isn’t trusted/],
    ['reset', fetchFailure('ECONNRESET'), /^The connection to LM Studio dropped\. Try again\./],
    ['timeout', fetchFailure('UND_ERR_CONNECT_TIMEOUT'), /^LM Studio took too long to respond/],
  ];
  it.each(cases)('%s', (_label, error, expected) => {
    const message = reachErrorMessage(error, 'LM Studio');
    expect(message).toMatch(expected);
    expect(message).not.toMatch(banned);
  });

  it('says nothing for an error with no cause, so the caller keeps its general line', () => {
    expect(reachErrorMessage(new TypeError('fetch failed'), 'LM Studio')).toBeUndefined();
    expect(reachErrorMessage(undefined)).toBeUndefined();
  });

  it('reads a code nested a few causes deep', () => {
    const deep = new TypeError('fetch failed', { cause: new Error('outer', { cause: Object.assign(new Error('inner'), { code: 'ECONNREFUSED' }) }) });
    expect(reachErrorMessage(deep, 'Ollama')).toMatch(/^Nothing answered at Ollama/);
  });
});

describe('the provider passes the cause through to Test model', () => {
  const run = async (error: unknown, provider = 'My server') => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(error)));
    let thrown: unknown;
    await listModels(connection(provider), undefined, 1000).catch(caught => { thrown = caught; });
    expect(thrown).toBeInstanceOf(Error);
    return { raw: (thrown as Error).message, shown: connectionTestMessage((thrown as Error).message, provider) };
  };

  it('tells a certificate problem apart', async () => {
    const { raw, shown } = await run(fetchFailure('SELF_SIGNED_CERT_IN_CHAIN'));
    expect(raw).toMatch(/certificate/);
    expect(shown).toBe("Pagoda couldn’t make a secure connection to My server. Check the Base URL, and your network’s certificate.");
  });

  it('tells a proxy problem apart', async () => {
    const { shown } = await run(new Error('net::ERR_TUNNEL_CONNECTION_FAILED'));
    expect(shown).toBe('A proxy on your network blocked the connection to My server. Check your proxy settings, then test again.');
  });

  it('tells a refused connection to a local server apart', async () => {
    const { raw, shown } = await run(fetchFailure('ECONNREFUSED'), 'LM Studio');
    expect(raw).toMatch(/^Nothing is listening at https:\/\/models\.example\.test/);
    expect(shown).toBe("LM Studio isn’t running, or nothing answered at the Base URL. Start LM Studio, then test again.");
  });

  it('tells a name that did not resolve apart', async () => {
    const { shown } = await run(fetchFailure('ENOTFOUND'));
    expect(shown).toBe("My server didn’t answer at that address. Check the Base URL field, then test again.");
  });

  it('keeps the general line when the error gives no reason', async () => {
    const { raw } = await run(new TypeError('fetch failed'));
    expect(raw).toBe('Could not reach the configured model server. Check its address and your network.');
  });

  it('names the provider for each cause when the test reply is sent', async () => {
    const send = async (error: unknown) => {
      vi.stubGlobal('fetch', vi.fn(() => Promise.reject(error)));
      return streamChat(connection('LM Studio'), undefined, [], AbortSignal.timeout(1000), () => {}).catch((caught: Error) => caught.message);
    };
    expect(await send(fetchFailure('ECONNREFUSED'))).toMatch(/^Nothing answered at LM Studio/);
    expect(await send(fetchFailure('SELF_SIGNED_CERT_IN_CHAIN'))).toMatch(/^Pagoda couldn’t make a secure connection to LM Studio because its certificate/);
    expect(await send(new Error('net::ERR_TUNNEL_CONNECTION_FAILED'))).toMatch(/^A proxy on your network blocked the connection to LM Studio/);
    expect(await send(new TypeError('fetch failed'))).toBe("Can’t reach LM Studio. Make sure it’s running, then try again.");
  });

  it('keeps success unchanged', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({ data: [{ id: 'one' }, { id: 'two' }] }),
      { headers: { 'Content-Type': 'application/json' } }))));
    await expect(listModels(connection('My server'))).resolves.toEqual(['one', 'two']);
  });

  it('names the cause for a local probe that has no connection yet', async () => {
    const probe = (error: unknown) => probeLocalModels('ollama', (() => Promise.reject(error)) as typeof fetch);
    await expect(probe(fetchFailure('ECONNREFUSED'))).rejects.toThrow(/^Nothing is listening at http:\/\/127\.0\.0\.1:11434/);
    await expect(probe(fetchFailure('ECONNRESET'))).rejects.toThrow(/^The connection to 127\.0\.0\.1:11434 dropped/);
    await expect(probe(new TypeError('fetch failed'))).rejects.toThrow(/^Could not reach the configured model server/);
  });
});

describe('a reply that is cut off midway', () => {
  const streamThatBreaks = (code: string) => {
    const encoder = new TextEncoder();
    let sent = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (!sent) {
          sent = true;
          controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"Half of the"}}]}\n\n'));
          return;
        }
        controller.error(new TypeError('terminated', { cause: Object.assign(new Error('other side closed'), { code }) }));
      },
    });
    return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
  };

  it('keeps the words that arrived and says the reply was cut off', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(streamThatBreaks('ECONNRESET'))));
    const words: string[] = [];
    await expect(streamChat(connection('Mock'), undefined, [], AbortSignal.timeout(2000), word => words.push(word)))
      .rejects.toThrow(replyCutOffMessage);
    expect(words.join('')).toBe('Half of the');
  });

  it('gives a calm line that offers the retry and passes through friendlyError unchanged', () => {
    expect(replyCutOffMessage).toMatch(/cut off/);
    expect(replyCutOffMessage).toMatch(/Try again/);
    expect(replyCutOffMessage).not.toMatch(banned);
    expect(friendlyError(replyCutOffMessage, 'Mock').message).toBe(replyCutOffMessage);
  });

  it('names the reason when the stream breaks before any words arrive', async () => {
    const encoder = new TextEncoder();
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(': keep-alive\n\n'));
        controller.error(new TypeError('terminated', { cause: Object.assign(new Error('closed'), { code: 'ECONNRESET' }) }));
      },
    }), { headers: { 'Content-Type': 'text/event-stream' } }))));
    await expect(streamChat(connection('Mock'), undefined, [], AbortSignal.timeout(2000), () => {}))
      .rejects.toThrow('The connection to Mock dropped. Try again.');
  });

  it('shows the retry beside the kept words in the reply view', () => {
    const view = source('src/ui/index.tsx');
    expect(view).toMatch(/message\.text && \(\(\) => \{\s*const around = [^\n]*\n\s*const body = <div className="markdown"><RenderMessage text=\{[^\n}]* : message\.text\}/);
    expect(view).toMatch(/message\.status === 'error' && <div className="reply-error"[\s\S]{0,800}retryMessage\(message\)/);
  });
});

describe('friendlyError on raw errors with network causes', () => {
  it('keeps the same recovery step when an error crosses the window boundary as text', () => {
    for (const code of ['INTERNET_DISCONNECTED', 'NAME_NOT_RESOLVED', 'CERT_AUTHORITY_INVALID', 'CONNECTION_RESET', 'TUNNEL_CONNECTION_FAILED']) {
      const error = 'net::ERR_' + code;
      const expected = reachErrorMessage(new Error(error), 'My server');
      expect(expected).toBeTruthy();
      expect(friendlyError(error, 'My server')).toEqual({ message: expected, detail: error });
    }
    expect(friendlyError('net::ERR_NETWORK_CHANGED').message).toContain('Check your connection and try again.');
    expect(friendlyError({ message: 'HTTP 429', code: '__proto__' }).message).toContain('Wait a minute');
    expect(connectionTestMessage('net::ERR_INTERNET_DISCONNECTED', 'My server')).toContain('Check your connection and try again.');
  });

  it('turns a certificate cause into the secure connection line', () => {
    expect(friendlyError(fetchFailure('UNABLE_TO_VERIFY_LEAF_SIGNATURE'), 'OpenAI').message).toMatch(/^Pagoda couldn’t make a secure connection to OpenAI/);
  });
  it('leaves a message Pagoda wrote alone', () => {
    expect(friendlyError('Choose a model before running the test.').message).toBe('Choose a model before running the test.');
  });
});

describe('canvas copy', () => {
  it('reports a failed copy with the shared message', async () => {
    expect(await copyWith(() => Promise.reject(new Error('denied')), 'x')).toBe('failed');
    expect(await copyWith(() => Promise.resolve({ ok: false }), 'x')).toBe('failed');
    const view = source('src/ui/index.tsx');
    const handler = view.slice(view.indexOf('async function copyByKey'), view.indexOf('async function showUpload'));
    expect(handler).toMatch(/copyWith\(window\.orbit\.copy, text\)/);
    expect(handler).toMatch(/setStatus\(copyFailedMessage\)/);
    expect(copyFailedMessage).toMatch(/^Couldn’t copy\./);
  });
});

describe('dropped folders', () => {
  const folderMessage = 'photos is a folder. Add the files inside it instead.';
  const unreadable = (name: string, size: number) =>
    ({ name, size, type: '', arrayBuffer: () => Promise.reject(Object.assign(new Error('read failed'), { name: 'NotReadableError' })) }) as unknown as File;

  it('gets the folder line when the drop entry says it is a directory, even at 4096 bytes', async () => {
    const folder = unreadable('photos', 4096);
    const file = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    markDroppedFolders([
      { kind: 'file', webkitGetAsEntry: () => ({ isDirectory: true }) },
      { kind: 'string' },
      { kind: 'file', webkitGetAsEntry: () => ({ isDirectory: false }) },
    ], [folder, file]);
    await expect(prepareUpload(folder)).rejects.toThrow(folderMessage);
    await expect(prepareUpload(file)).resolves.toMatchObject({ image: false });
  });

  it('marks a folder named like a file', async () => {
    const folder = { name: 'archive.txt', size: 4096, type: '', arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)) } as unknown as File;
    markDroppedFolders([{ kind: 'file', webkitGetAsEntry: () => ({ isDirectory: true }) }], [folder]);
    await expect(prepareUpload(folder)).rejects.toThrow('archive.txt is a folder.');
  });

  it('falls back to the folder line for an unreadable item with no type or extension', async () => {
    await expect(prepareUpload(unreadable('photos', 4096))).rejects.toThrow(folderMessage);
  });

  it('copes with a drop that has no entries', async () => {
    expect(() => markDroppedFolders(undefined, [])).not.toThrow();
    expect(() => markDroppedFolders([{ kind: 'file', webkitGetAsEntry: () => { throw new Error('gone'); } }], [unreadable('a.txt', 10)])).not.toThrow();
  });
});
