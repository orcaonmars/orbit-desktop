import { describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { cancelOllamaPull, ollamaStatus, pullOllama, startOllama } from '../src/main/ollama-setup';
import { recommendedOllamaModel as model, type OllamaProgress } from '../src/shared';
import { ollamaDownloadUrl } from '../src/ollama-download';
import { openOllamaDownload } from '../src/ui/ollama-setup';

const tags = (...names: string[]) => Response.json({ models: names.map(name => ({ name })) });
const offline = async () => { throw new Error('offline'); };
function feed(lines: unknown[]) {
  const bytes = new TextEncoder().encode(lines.map(row => JSON.stringify(row)).join('\r\n'));
  return new Response(new ReadableStream({
    start(controller) {
      for (let offset = 0; offset < bytes.length; offset += 3) controller.enqueue(bytes.slice(offset, offset + 3));
      controller.close();
    },
  }));
}

describe('Ollama setup', () => {
  const find = async () => ({ executable: process.execPath, prefix: [] });
  const program = () => Object.assign(new EventEmitter(), { unref: vi.fn() });

  it('starts the installed program once, with the owner’s own Ollama settings, and waits for its answer', async () => {
    vi.stubEnv('OLLAMA_MODELS', 'D:\\models'); vi.stubEnv('DEMO_API_KEY', 'not-a-real-key');
    try {
      let asked = 0;
      const child = program(), run = vi.fn((..._input: unknown[]) => child);
      const answer = async () => { if (++asked < 3) throw new Error('offline'); return tags(model); };
      const both = [startOllama(answer, find, run as never), startOllama(answer, find, run as never)];
      expect(await Promise.all(both)).toEqual(Array(2).fill({ state: 'running', models: [model] }));
      expect(run).toHaveBeenCalledTimes(1);
      const [file, args, options] = run.mock.calls[0] as [string, string[], { env: NodeJS.ProcessEnv }];
      expect([file, args]).toEqual([process.execPath, ['serve']]);
      expect(options.env.OLLAMA_MODELS).toBe('D:\\models');
      expect(options.env).not.toHaveProperty('DEMO_API_KEY');
      expect(child.unref).toHaveBeenCalled();
    } finally { vi.unstubAllEnvs(); }
  });

  it('runs nothing when Ollama answers or is missing, and says so when it ends at once', async () => {
    const child = program(), run = vi.fn(() => { setImmediate(() => child.emit('exit', 1)); return child; });
    expect(await startOllama(async () => tags('small'), find, run as never)).toEqual({ state: 'running', models: ['small'] });
    expect(await startOllama(offline, async () => undefined, run as never)).toEqual({ state: 'missing', models: [] });
    expect(run).not.toHaveBeenCalled();
    await expect(startOllama(offline, find, run as never)).rejects.toThrow('couldn’t start Ollama');
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('bounds a model list before parsing and discards control characters from names', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array(4 * 1024 * 1024 + 1)); },
      cancel,
    });
    const find = async () => ({ executable: 'fixture', prefix: [] });
    expect((await ollamaStatus(async () => new Response(body), find)).models).toEqual([]);
    expect(cancel).toHaveBeenCalledOnce();
    expect((await ollamaStatus(async () => tags('small', 'two\nlines'), find)).models).toEqual(['small']);
  });

  it('discards progress already buffered when the owner cancels', async () => {
    const report = vi.fn(() => cancelOllamaPull());
    const response = () => feed([
      { status: 'pulling', digest: 'first', total: 4, completed: 1 },
      { status: 'verifying' }, { status: 'success' },
    ]);
    await expect(pullOllama(report, async () => response())).rejects.toThrow('canceled');
    expect(report).toHaveBeenCalledOnce();
  });

  it('distinguishes a missing program, a stopped server, and a GUI install outside PATH', async () => {
    expect(await ollamaStatus(offline, async () => undefined)).toEqual({ state: 'missing', models: [] });
    const find = vi.fn(async () => ({ executable: 'ollama', prefix: [] }));
    expect(await ollamaStatus(offline, find)).toEqual({ state: 'stopped', models: [] });
    expect(find).toHaveBeenCalledWith('ollama');
    find.mockClear();
    expect(await ollamaStatus(async () => tags(), find)).toEqual({ state: 'running', models: [] });
    expect(await ollamaStatus(async () => tags('small', model, 'small'), find))
      .toEqual({ state: 'running', models: ['small', model] });
    expect(find).not.toHaveBeenCalled();
  });

  it('reads split UTF-8, replaces layer totals, verifies completion, and uses only fixed keyless loopback requests', async () => {
    const report: OllamaProgress[] = [];
    const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(init?.redirect).toBe('error');
      expect(new Headers(init?.headers).has('authorization')).toBe(false);
      if (init?.method === 'GET') {
        expect(url).toBe('http://127.0.0.1:11434/api/tags');
        expect(report.some(value => value.percent === 100)).toBe(false);
        return tags('existing', model);
      }
      expect(init?.method).toBe('POST');
      expect(url).toBe('http://127.0.0.1:11434/api/pull');
      expect(JSON.parse(String(init?.body))).toEqual({ model, stream: true });
      return feed([
        { status: 'pulling manifest…' },
        { status: 'pulling', digest: 'a', completed: 2, total: 8 },
        { status: 'pulling', digest: 'a', completed: 4, total: 8 },
        { status: 'pulling', digest: 'b', completed: 2, total: 2 },
        { status: 'pulling', digest: 'a', completed: 8, total: 8 },
        { status: 'verifying sha256 digest' }, { status: 'success' },
      ]);
    });
    expect(await pullOllama(value => report.push(value), fetcher)).toEqual({ state: 'running', models: ['existing', model] });
    expect(report.map(value => value.percent)).toEqual([25, 50, 60, 99, undefined, 100]);
    expect(report.at(-2)?.phase).toBe('verifying');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it.each([
    () => new Response(null, { status: 500 }), () => new Response('not json'),
    () => new Response('x'.repeat(70000)), () => feed([{ error: 'unexpected private server text' }]),
    () => feed([{ status: 'pulling' }]), () => feed([{ status: 'success' }]),
  ])('does not report success for an error, a broken stream or a missing model', async make => {
    const report = vi.fn();
    await expect(pullOllama(report, async (_url, init) => init?.method === 'GET' ? tags() : make())).rejects.toThrow(/^Ollama (couldn’t|didn’t)/);
    expect(report).not.toHaveBeenCalledWith({ phase: 'ready', percent: 100 });
  });

  it('blocks overlapping pulls and aborts the request when canceled, allowing a retry', async () => {
    const pending = pullOllama(() => {}, (_url, init) => new Promise<Response>((_resolve, reject) =>
      init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason))));
    await expect(pullOllama(() => {}, offline)).rejects.toThrow('already in progress');
    cancelOllamaPull();
    await expect(pending).rejects.toThrow('canceled');
    await expect(pullOllama(() => {}, async (_url, init) => init?.method === 'GET' ? tags(model) : feed([{ status: 'success' }])))
      .resolves.toEqual({ state: 'running', models: [model] });
  });
});

it('cancels the verification read after the last download event without waiting for the server', async () => {
  const cancel = vi.fn();
  const fetcher: typeof fetch = async (_url, init) => {
    if (init?.method === 'POST') return feed([{ status: 'success' }]);
    return new Response(new ReadableStream<Uint8Array>({
      pull() { cancelOllamaPull(); }, cancel,
    }, { highWaterMark: 0 }));
  };
  const report = vi.fn();
  await expect(pullOllama(report, fetcher)).rejects.toThrow('Download canceled.');
  expect(cancel).toHaveBeenCalledOnce();
  expect(report).not.toHaveBeenCalledWith({ phase: 'ready', percent: 100 });
});

it('ends a silent pull without waiting two hours, then permits an explicit retry', async () => {
  vi.useFakeTimers();
  try {
    const cancel = vi.fn();
    const pending = pullOllama(() => {}, async () => new Response(new ReadableStream({ cancel })));
    const checked = expect(pending).rejects.toThrow(/resume/);
    await vi.advanceTimersByTimeAsync(120_001);
    expect(cancel).toHaveBeenCalledOnce();
    await checked;
    const result = await pullOllama(() => {}, async (_url, init) => init?.method === 'GET' ? tags(model) : feed([{ status: 'success' }]));
    expect(result.models).toEqual([model]);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    cancelOllamaPull();
    vi.useRealTimers();
  }
});

it.each([
  ['win32', 'https://ollama.com/download/windows'],
  ['Win32', 'https://ollama.com/download/windows'],
  ['darwin', 'https://ollama.com/download/mac'],
  ['MacIntel', 'https://ollama.com/download/mac'],
  ['linux', 'https://ollama.com/download/linux'],
  ['Linux x86_64', 'https://ollama.com/download/linux'],
  ['', 'https://ollama.com/download'],
  ['freebsd', 'https://ollama.com/download'],
])('maps platform %j to the matching Ollama download destination', (platform, expectedUrl) => {
  expect(ollamaDownloadUrl(platform)).toBe(expectedUrl);
});

it.each([
  ['MacIntel', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)', 'https://ollama.com/download/mac'],
  ['Linux x86_64', 'Mozilla/5.0 (X11; Linux x86_64)', 'https://ollama.com/download/linux'],
])('uses navigator when Node process is absent in the renderer for %s fallback error', async (platform, userAgent, expectedUrl) => {
  try {
    vi.stubGlobal('process', undefined);
    vi.stubGlobal('navigator', { platform, userAgent });
    let errorMessage = '';
    await openOllamaDownload(async () => ({ ok: false, error: 'blocked' }), msg => { errorMessage = msg; });
    expect(errorMessage).toBe(`Visit ${expectedUrl} to install Ollama.`);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('gives the install destination when the window cannot reach the desktop service', async () => {
  const onError = vi.fn();
  await openOllamaDownload(async () => { throw new Error('connection closed'); }, onError);
  expect(onError).toHaveBeenCalledExactlyOnceWith(`Visit ${ollamaDownloadUrl()} to install Ollama.`);
});
