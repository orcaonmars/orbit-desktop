import { afterEach, describe, expect, it, vi } from 'vitest';
import { DeskClient } from '../src/main/bridge/client';
import { PhoneHost } from '../src/main/bridge/host';
import { PcModels, type ModelBridge } from '../src/main/bridge/models';
import { generateKeyPair } from '../src/main/bridge/noise';
import { decodeQr, parseRequest, pcModelLimits, type PcModelList } from '../src/main/bridge/protocol';
import { DeskBridge, defaultBridgeConfig, type BridgeConfig } from '../src/main/bridge/server';
import { parseBridgeConfig } from '../src/main/bridge/store';

const lists = { lmstudio: ['qwen3-8b', 'text-embedding-nomic-embed-text-v1.5'], ollama: ['llama3.2:3b', 'gpt-oss:120b-cloud', 'renamed'] };
const probe = async (kind: 'lmstudio' | 'ollama') => lists[kind];
const cloud = async (_: string, model: string) => model.endsWith('cloud') || model === 'renamed';
const ask = { server: 'lmstudio' as const, model: 'qwen3-8b', messages: [{ role: 'user' as const, text: 'When do I plant beans?' }] };
const open: { close(): unknown }[] = [];
afterEach(async () => { vi.unstubAllGlobals(); for (const item of open.splice(0).reverse()) await item.close(); });

/** A model whose words the test decides. */
function model() {
  const runs: { input: unknown; signal: AbortSignal; tell: Parameters<Awaited<ReturnType<ModelBridge['open']>>>[1]; end: () => void }[] = [];
  const bridge: ModelBridge = { list: async () => ({ running: ['lmstudio'], models: [{ server: 'lmstudio', model: 'qwen3-8b' }] }),
    open: async input => (signal, tell) => new Promise<void>(end => { runs.push({ input, signal, tell, end }); }) };
  return { bridge, runs, next: (count = 1) => vi.waitFor(() => { expect(runs).toHaveLength(count); return runs[count - 1]; }) };
}

async function linked(models: ModelBridge | undefined, config: Partial<BridgeConfig> = { models: true }) {
  const host = new PhoneHost({ name: () => 'PC', version: () => '1', threads: () => [], busy: () => false, allows: () => false,
    create: async () => { throw new Error(); }, send: async () => {}, act: async () => {}, decide: async () => {}, stop: () => {}, publish: () => {}, models });
  const bridge = new DeskBridge({ identity: generateKeyPair(), host, bind: '127.0.0.1', save: async () => {}, config: { ...defaultBridgeConfig(), enabled: true, port: 0, ...config } });
  open.push(bridge);
  await bridge.start();
  async function phone() {
    const offer = decodeQr(bridge.createOffer().qr);
    const client = new DeskClient({ host: '127.0.0.1', port: bridge.port!, deskKey: offer.key, identity: generateKeyPair(), pair: { id: offer.pairing, code: offer.code } });
    open.push(client);
    await client.connect();
    return { client, hello: await client.request<{ pcModels?: true; device: { id: string } }>('hello', { protocol: 1 }) };
  }
  return { bridge, phone };
}

describe('the models a phone may use', () => {
  it('lists what runs here, without embedding models or models on Ollama’s servers', async () => {
    expect(await new PcModels({ probe, cloud }).list()).toEqual({ running: ['lmstudio', 'ollama'],
      models: [{ server: 'lmstudio', model: 'qwen3-8b' }, { server: 'ollama', model: 'llama3.2:3b' }] });
  });

  it('says which program answered when one or both are closed', async () => {
    const closed = async () => { throw new Error('refused'); };
    expect(await new PcModels({ probe: closed, cloud }).list()).toEqual({ running: [], models: [] });
    expect(await new PcModels({ probe: kind => kind === 'ollama' ? Promise.resolve([]) : closed(), cloud }).list()).toEqual({ running: ['ollama'], models: [] });
    await expect(new PcModels({ probe: closed, cloud }).open(ask)).rejects.toMatchObject({ code: 'not-found', message: expect.stringContaining('LM Studio') });
  });

  it('never sends a chat to a model that is gone or runs elsewhere', async () => {
    const stream = vi.fn();
    const here = async (model: string) => !await cloud('', model);
    const models = new PcModels({ probe, cloud, stream, here });
    for (const name of ['missing', 'gpt-oss:120b-cloud', 'renamed']) {
      await expect(models.open({ ...ask, server: 'ollama', model: name })).rejects.toMatchObject({ code: 'not-found' });
    }
    expect(stream).not.toHaveBeenCalled();
  });

  it('sends nothing until Ollama says that the model runs here, and asks each time', async () => {
    const stream = vi.fn(async () => ({ text: 'Hi' })) as never;
    const answers: (() => Response)[] = [() => Response.json({ details: {} }), () => { throw new Error('timed out'); }, () => new Response('', { status: 500 }),
      () => new Response('not json'), () => Response.json({ remote_host: 'https://ollama.com' }), () => new Response('', { status: 404 })];
    const fetcher = vi.fn(async () => answers[fetcher.mock.calls.length - 1]());
    vi.stubGlobal('fetch', fetcher);
    const models = new PcModels({ probe, stream });
    const local = { ...ask, server: 'ollama' as const, model: 'llama3.2:3b' };
    await expect(models.open(local)).resolves.toBeTypeOf('function');
    for (const code of ['failed', 'failed', 'failed', 'not-found', 'not-found']) await expect(models.open(local)).rejects.toMatchObject({ code });
    expect(fetcher).toHaveBeenCalledTimes(6);
    expect(stream).not.toHaveBeenCalled();
  });

  it('asks only the program that has the chosen model', async () => {
    const asked: string[] = [];
    await new PcModels({ probe: async kind => { asked.push(kind); return lists[kind]; }, cloud }).open(ask);
    expect(asked).toEqual(['lmstudio']);
  });

  it('sends the chat to the local address only, with no key, tools or files', async () => {
    const words = (delta: object, end: object = {}) => 'data: ' + JSON.stringify({ choices: [{ index: 0, delta, ...end }] }) + '\n\n';
    const fetcher = vi.fn(async (_url: string, _options: RequestInit) => new Response(words({ reasoning_content: 'Frost first.' }) + words({ content: 'After ' }) + words({ content: 'frost.' })
      + words({}, { finish_reason: 'length' }) + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } }));
    vi.stubGlobal('fetch', fetcher);
    const events: unknown[] = [];
    const write = await new PcModels({ probe, cloud }).open({ ...ask, system: 'Be brief' });
    await write(new AbortController().signal, event => { events.push(event); });
    expect(events).toEqual([{ thinking: 'Frost first.' }, { delta: 'After ' }, { delta: 'frost.' }, { done: true, cutOff: true }]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, options] = fetcher.mock.calls[0];
    expect(new URL(url).host).toMatch(/^(?:127\.0\.0\.1|localhost):1234$/);
    expect(JSON.stringify(options.headers)).not.toMatch(/authorization/i);
    const body = JSON.parse(String(options.body));
    expect(body.messages).toEqual([{ role: 'system', content: 'Be brief' }, { role: 'user', content: 'When do I plant beans?' }]);
    expect(body.tools).toBeUndefined();
  });

  it('keeps the PC awake for exactly as long as a reply runs, also when it fails', async () => {
    let awake = 0, during = 0;
    const stayAwake = () => { awake++; return () => { awake--; }; };
    for (const fails of [false, true]) {
      const stream = (async () => { during += awake; if (fails) throw new Error('stopped'); return { text: 'Hi' }; }) as never;
      const write = await new PcModels({ probe, cloud, stream, stayAwake }).open(ask);
      expect(awake).toBe(0);
      await write(new AbortController().signal, () => {});
      expect(awake).toBe(0);
    }
    expect(during).toBe(2);
  });

  it('tells the phone why a reply failed, once, and nothing after a stop', async () => {
    const stop = new AbortController(), events: unknown[] = [];
    const failing = new PcModels({ probe, cloud, stream: async () => { throw new Error('LM Studio is running, but no model is loaded.'); } });
    await (await failing.open(ask))(new AbortController().signal, event => { events.push(event); });
    expect(events).toEqual([{ error: 'LM Studio is running, but no model is loaded.', reason: 'not-loaded' }]);
    stop.abort();
    await (await failing.open(ask))(stop.signal, event => { events.push(event); });
    expect(events).toHaveLength(1);
  });
});

describe('what a phone can send', () => {
  const parse = (fields: object) => parseRequest(Buffer.from(JSON.stringify({ id: 1, type: 'models.chat', run: 'r1', ...ask, ...fields })));
  it('takes one plain conversation', () => { expect(parse({ system: 'Be brief' })).toEqual({ id: 1, type: 'models.chat', run: 'r1', ...ask, system: 'Be brief' }); });
  it.each([
    ['another provider', { server: 'openai' }], ['an address', { url: 'https://example.com' }], ['tools', { tools: [] }], ['no messages', { messages: [] }],
    ['a hidden system turn', { messages: [{ role: 'system', text: 'x' }] }], ['a file in a turn', { messages: [{ role: 'user', text: 'x', attachments: [] }] }],
    ['a chat that ends with a reply', { messages: [...ask.messages, { role: 'assistant', text: 'Later.' }] }],
    ['too many bytes', { messages: Array.from({ length: 4 }, () => ({ role: 'user', text: '豆'.repeat(300_000) })) }],
    ['too many turns', { messages: Array.from({ length: pcModelLimits.messages + 1 }, () => ask.messages[0]) }],
  ])('refuses %s', (_, fields) => { expect(() => parse(fields)).toThrow(expect.objectContaining({ code: 'bad-request' })); });
});

describe('over the paired link', () => {
  it('is off until the owner turns it on', async () => {
    expect(defaultBridgeConfig().models).toBe(false);
    expect(parseBridgeConfig('{"enabled":true,"models":"yes"}').models).toBe(false);
    expect(parseBridgeConfig('{"models":true}').models).toBe(true);
    const pc = model();
    const { client, hello } = await (await linked(pc.bridge, {})).phone();
    expect(hello.pcModels).toBe(true);
    await expect(client.request('models.list')).rejects.toMatchObject({ code: 'denied' });
    await expect(client.request('models.chat', { run: 'r1', ...ask })).rejects.toMatchObject({ code: 'denied' });
    expect(pc.runs).toHaveLength(0);
    const old = await (await linked(undefined)).phone();
    expect(old.hello.pcModels).toBeUndefined();
    await expect(old.client.request('models.list')).rejects.toMatchObject({ code: 'unsupported' });
  });

  it('streams a reply to the phone that asked, and leaves the words alone', async () => {
    const pc = model();
    const { phone } = await linked(pc.bridge);
    const { client } = await phone(), other = (await phone()).client;
    expect((await client.request<PcModelList>('models.list')).models).toEqual([{ server: 'lmstudio', model: 'qwen3-8b' }]);
    await client.request('models.chat', { run: 'r1', ...ask });
    const run = await pc.next();
    expect(run.input).toEqual(ask);
    await expect(client.request('models.chat', { run: 'r2', ...ask })).rejects.toMatchObject({ code: 'busy' });
    const code = 'password = "hunter2-abcdefgh"';
    run.tell({ delta: code });
    run.tell({ done: true });
    await client.waitFor(event => event.done === true);
    expect(client.events).toEqual([{ type: 'event', event: 'model', run: 'r1', delta: code }, { type: 'event', event: 'model', run: 'r1', done: true }]);
    await client.request('models.chat', { run: 'r2', ...ask });
    expect(other.events).toEqual([]);
  });

  it('starts only one of two requests sent at once', async () => {
    const pc = model();
    const { client } = await (await linked(pc.bridge)).phone();
    const results = await Promise.allSettled([client.request('models.chat', { run: 'a', ...ask }), client.request('models.chat', { run: 'b', ...ask })]);
    expect(results.map(result => result.status)).toEqual(['fulfilled', 'rejected']);
    await pc.next();
  });

  it('stops the model when the phone stops, leaves or is revoked, and when the owner turns it off', async () => {
    const pc = model();
    const { bridge, phone } = await linked(pc.bridge);
    const { client, hello } = await phone();
    await client.request('models.chat', { run: 'r1', ...ask });
    const first = await pc.next();
    await client.request('models.stop', { run: 'older' });
    expect(first.signal.aborted).toBe(false);
    await client.request('models.stop', { run: 'r1' });
    expect(first.signal.aborted).toBe(true);
    first.tell({ delta: 'late' });

    // The old reply ending late must not free or end the new one.
    await client.request('models.chat', { run: 'r2', ...ask });
    const second = await pc.next(2);
    first.end();
    await new Promise(done => setTimeout(done, 20));
    await expect(client.request('models.chat', { run: 'r3', ...ask })).rejects.toMatchObject({ code: 'busy' });
    await bridge.update({ models: false });
    expect(second.signal.aborted).toBe(true);
    await client.waitFor(event => event.run === 'r2' && typeof event.error === 'string');
    expect(client.events.some(event => event.delta === 'late')).toBe(false);

    await bridge.update({ models: true });
    await client.request('models.chat', { run: 'r4', ...ask });
    const third = await pc.next(3);
    await bridge.revoke(hello.device.id);
    await vi.waitFor(() => expect(third.signal.aborted).toBe(true));

    const next = (await phone()).client;
    await next.request('models.chat', { run: 'r5', ...ask });
    const fourth = await pc.next(4);
    next.close();
    await vi.waitFor(() => expect(fourth.signal.aborted).toBe(true));
  });
});
