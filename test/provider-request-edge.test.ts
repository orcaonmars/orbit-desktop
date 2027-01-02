import { afterEach, describe, expect, it, vi } from 'vitest';
import { streamChat } from '../src/main/provider';
import { presets, type Attachment, type Connection, type Message, type ProviderKind } from '../src/shared';

const attribution = { 'HTTP-Referer': 'https://github.com/orcaonmars/orbit-desktop', 'X-Title': 'Pagoda' };

type Captured = { url: string; init: RequestInit; body: Record<string, unknown> };

function fakeKey() {
  return ['fake', 'key', Math.random().toString(36).slice(2)].join('-');
}

function eventStream(text: string) {
  return new Response(new ReadableStream<Uint8Array>({ start(controller) {
    controller.enqueue(new TextEncoder().encode(text));
    controller.close();
  } }), { headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
}

const okReply = 'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';

function capture() {
  const calls: Captured[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init: RequestInit = {}) => {
    calls.push({ url: String(url), init, body: JSON.parse(String(init.body)) as Record<string, unknown> });
    return eventStream(okReply);
  }));
  return calls;
}

afterEach(() => { vi.unstubAllGlobals(); });

// CLI connections have no HTTP endpoint; exercised with a fake executable in codex-provider.test.ts.
const kinds = (Object.keys(presets) as ProviderKind[]).filter(kind => kind !== 'codex');
function connection(kind: ProviderKind, extra: Partial<Connection> = {}): Connection {
  return { id: 'c', kind, name: presets[kind].label, url: kind === 'custom' ? 'https://models.example.test/v1/' : 'https://ignored.example.test', model: 'model-x', ...extra };
}
const user = (text: string, extra: Partial<Message> = {}): Message => ({ id: 'u' + text.length, role: 'user', text, ...extra });

describe('signed gateway tool calls', () => {
  const tool = (id: string, index = 0) => ({ id, index, function: { name: 'notes_find', arguments: '{}' } });
  const fragment = (...calls: object[]) => ({ choices: [{ delta: { tool_calls: calls } }] });
  const stream = (...frames: object[]) => eventStream(frames.map(frame => 'data: ' + JSON.stringify(frame) + '\n\n').join('') +
    'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\ndata: [DONE]\n\n');
  const extra = { google: { thought_signature: 'a-01/+=' } };

  it.each(kinds)('replays three tool rounds on %s without crossing indexes or exposing metadata', async kind => {
    const model = connection(kind);
    const history = [user('Check the notes')];
    const send = () => streamChat(model, fakeKey(), history, new AbortController().signal, () => {});
    const replies = [
      stream(fragment({ ...tool('b', 1), thought_signature: 'b/+==' }, tool('a')),
        fragment({ index: 0, extra_content: { google: { ...extra.google, other: 'omit' } } })),
      stream(fragment({ ...tool('c'), thoughtSignature: 'c-sealed' })),
      stream(fragment(tool('d'))),
      eventStream(okReply),
    ];
    const bodies: { messages: { tool_calls?: Record<string, unknown>[]; tool_call_id?: string }[] }[] = [];
    vi.stubGlobal('fetch', async (_url: unknown, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return replies.shift()!;
    });
    for (let round = 0; round < 3; round++) {
      const { calls } = await send();
      expect(JSON.stringify(calls)).not.toContain('a-01/+=');
      history.push({ id: 'turn' + round, role: 'assistant', text: '', toolCalls: calls.map(call => ({ ...call })) });
      for (const call of calls) history.push({ id: 'answer-' + call.id, role: 'tool', text: 'found', toolId: call.id });
    }
    expect((await send()).content).toBe('ok');
    expect(bodies).toHaveLength(4);
    for (const [index, { messages }] of bodies.slice(1).entries()) {
      const ids = ['a', 'b', 'c', 'd'].slice(0, index + 2);
      const calls = messages.flatMap(message => message.tool_calls ?? []);
      expect(calls.map(call => call.id)).toEqual(ids);
      expect(messages.flatMap(message => message.tool_call_id ?? [])).toEqual(ids);
      expect(calls[0].extra_content).toEqual(extra);
      expect(calls[1].thought_signature).toBe('b/+==');
      expect(calls[1]).not.toHaveProperty('extra_content');
      if (index >= 1) expect(calls[2].thoughtSignature).toBe('c-sealed');
      if (index === 2) expect(Object.keys(calls[3]).sort()).toEqual(['function', 'id', 'type']);
    }
  });

  it('sends private gateway fields only to the original connection, model and endpoint', async () => {
    const model = connection('custom');
    const fields = { thought_signature: 'private-seal' };
    vi.stubGlobal('fetch', async () => stream(fragment({ ...tool('r'), provider_specific_fields: { ...fields, other: 'omit' } })));
    const { calls } = await streamChat(model, fakeKey(), [user('Read')], new AbortController().signal, () => {});
    const requests = capture();
    for (const next of [model, { ...model, id: 'other' }, { ...model, model: 'other' }, { ...model, url: 'https://other.example.test' }]) {
      await streamChat(next, fakeKey(), [{ id: 'a', role: 'assistant', text: '', toolCalls: calls },
        { id: 'b', role: 'tool', text: 'found', toolId: 'r' }], new AbortController().signal, () => {});
    }
    expect(requests[0].body).toHaveProperty('messages.0.tool_calls.0.provider_specific_fields', fields);
    expect(JSON.stringify(requests.slice(1))).not.toContain('private-seal');
  });

  it('keeps complete calls without stream indexes distinct and discards unrelated metadata', async () => {
    const model = connection('custom');
    const fn = { name: 'notes_find', arguments: '{}' };
    const calls = [{ id: 'first', function: fn, extra_content: extra }, { id: 'second', function: fn,
      extra_content: { google: { thought_signature: 9 } }, thought_signature: null }];
    vi.stubGlobal('fetch', async () => stream({ choices: [{ message: { tool_calls: calls } }] }));
    const reply = await streamChat(model, fakeKey(), [user('Read')], new AbortController().signal, () => {});
    const requests = capture();
    await streamChat(model, fakeKey(), [{ id: 'a', role: 'assistant', text: '', toolCalls: reply.calls },
      ...reply.calls.map(call => ({ id: call.id, role: 'tool' as const, text: 'found', toolId: call.id }))],
    new AbortController().signal, () => {});
    expect(requests[0].body).toHaveProperty('messages.0.tool_calls', [
      { id: 'first', type: 'function', function: fn, extra_content: extra }, { id: 'second', type: 'function', function: fn },
    ]);
  });
});

describe('request building per provider kind', () => {
  for (const kind of kinds) {
    it(kind + ' posts to its fixed chat/completions endpoint with a bearer header', async () => {
      const calls = capture();
      const key = fakeKey();
      const result = await streamChat(connection(kind), key, [user('hello')], new AbortController().signal, () => {});
      expect(result.content).toBe('ok');
      expect(calls).toHaveLength(1);
      const [{ url, init }] = calls;
      const base = kind === 'custom' ? 'https://models.example.test/v1' : presets[kind].url;
      expect(url).toBe(base + '/chat/completions');
      expect(url).not.toContain(key);
      expect(url).not.toMatch(/[?#]/);
      expect(init.method).toBe('POST');
      expect(init.redirect).toBe('error');
      expect(init.headers).toEqual({ Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', ...(kind === 'openrouter' ? attribution : {}) });
      expect(String(init.body)).toContain('"model":"model-x"');
    });
  }

  it('sends no Authorization header when there is no key', async () => {
    for (const kind of ['lmstudio', 'ollama', 'custom'] as const) {
      const calls = capture();
      await streamChat(connection(kind), undefined, [user('hi')], new AbortController().signal, () => {});
      expect(calls[0].init.headers).toEqual({ 'Content-Type': 'application/json' });
      await streamChat(connection(kind), '', [user('hi')], new AbortController().signal, () => {});
      expect(calls[1].init.headers).toEqual({ 'Content-Type': 'application/json' });
    }
  });

  it('never puts a key in the URL, even for Gemini, which uses the OpenAI-compatible bearer route', async () => {
    const calls = capture();
    const key = fakeKey();
    await streamChat(connection('google', { model: 'gemini-2.5-flash' }), key, [user('hi')], new AbortController().signal, () => {});
    expect(calls[0].url).toBe('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
    expect(calls[0].url).not.toMatch(/key=/);
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer ' + key);
    expect(JSON.stringify(calls[0].body)).not.toContain(key);
  });

  it('streams with the model name as given and no token cap', async () => {
    const calls = capture();
    await streamChat(connection('openrouter', { model: 'vendor/model:free' }), fakeKey(), [user('hi')], new AbortController().signal, () => {});
    expect(calls[0].body.model).toBe('vendor/model:free');
    expect(calls[0].body.stream).toBe(true);
    expect(calls[0].body).not.toHaveProperty('max_tokens');
    expect(calls[0].body).not.toHaveProperty('max_completion_tokens');
  });

  it('places the system prompt first and omits it when empty', async () => {
    const calls = capture();
    const signal = new AbortController().signal;
    await streamChat(connection('anthropic'), fakeKey(), [user('hi')], signal, () => {}, 'Be brief.');
    expect(calls[0].body.messages).toEqual([{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'hi' }]);
    expect(calls[0].body).not.toHaveProperty('system');
    await streamChat(connection('anthropic'), fakeKey(), [user('hi')], signal, () => {}, '');
    expect(calls[1].body.messages).toEqual([{ role: 'user', content: 'hi' }]);
  });

  it('sends tools only when there are some', async () => {
    const calls = capture();
    const signal = new AbortController().signal;
    const tools = [{ type: 'function' as const, function: { name: 'read_file', description: 'Read', parameters: { type: 'object' } } }];
    await streamChat(connection('openai'), fakeKey(), [user('hi')], signal, () => {}, undefined, tools);
    expect(calls[0].body.tools).toEqual(tools);
    await streamChat(connection('openai'), fakeKey(), [user('hi')], signal, () => {}, undefined, []);
    expect(calls[1].body).not.toHaveProperty('tools');
  });

  it('shapes tool turns, drops failed and display-only messages and maps orphan tool results to user', async () => {
    const calls = capture();
    const messages: Message[] = [
      user('list it'),
      { id: 'a', role: 'assistant', text: '', toolCalls: [{ id: 'call_1', name: 'list_files', arguments: '{"path":"."}' }] },
      { id: 't', role: 'tool', text: 'a.ts', toolId: 'call_1' },
      { id: 'x', role: 'assistant', text: 'broken', status: 'error' },
      { id: 'd', role: 'assistant', text: 'notice', displayOnly: true },
      { id: 'o', role: 'tool', text: 'loose result' },
      { id: 'b', role: 'assistant', text: 'Done', toolCalls: [] },
    ];
    await streamChat(connection('custom'), undefined, messages, new AbortController().signal, () => {});
    expect(calls[0].body.messages).toEqual([
      { role: 'user', content: 'list it' },
      { role: 'assistant', content: '', tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'list_files', arguments: '{"path":"."}' } }] },
      { role: 'tool', content: 'a.ts', tool_call_id: 'call_1' },
      { role: 'user', content: 'loose result' },
      { role: 'assistant', content: 'Done' },
    ]);
  });

  it('sends images as data-URL parts after the text, and text files inline', async () => {
    const calls = capture();
    const image: Attachment = { id: 'img', kind: 'image', name: 'shot.png', size: 3, mime: 'image/png' };
    const note: Attachment = { id: 'txt', kind: 'text', name: 'a<b>.txt', size: 5, mime: 'text/plain', chars: 5 };
    const uploads = {
      text: vi.fn(async () => 'notes'),
      image: vi.fn(async () => ({ file: image, data: Buffer.from([1, 2, 3]) })),
    };
    await streamChat(connection('openai', { model: 'gpt-4o' }), fakeKey(), [user('look', { attachments: [note, image] })],
      new AbortController().signal, () => {}, undefined, undefined, undefined, uploads);
    expect(calls[0].body.messages).toEqual([{ role: 'user', content: [
      { type: 'text', text: '<file name="a&lt;b&gt;.txt">\nnotes\n</file>\n\nlook' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AQID' } },
    ] }]);
  });

  it('sends an image-only message with no empty text part', async () => {
    const calls = capture();
    const image: Attachment = { id: 'img', kind: 'image', name: 'p.jpg', size: 1, mime: 'image/jpeg' };
    const uploads = { text: vi.fn(async () => ''), image: vi.fn(async () => ({ file: image, data: Buffer.from('hi') })) };
    await streamChat(connection('google', { model: 'gemini-3-pro' }), fakeKey(), [user('', { attachments: [image] })],
      new AbortController().signal, () => {}, undefined, undefined, undefined, uploads);
    expect(calls[0].body.messages).toEqual([{ role: 'user', content: [
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,aGk=' } },
    ] }]);
  });

  it('refuses a reply that is not an event stream and cancels its body', async () => {
    let cancelled = false;
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new ReadableStream({ cancel() { cancelled = true; } }),
      { headers: { 'content-type': 'application/json' } })));
    await expect(streamChat(connection('openai'), fakeKey(), [user('hi')], new AbortController().signal, () => {}))
      .rejects.toThrow("couldn’t read");
    expect(cancelled).toBe(true);
  });
});
