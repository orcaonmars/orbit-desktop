import { transferNotes } from '../src/main/relay-notes';
import { relayTarget, type RelayReceipt } from '../src/relay';
import { defaultData } from '../src/main/history-codec';
import type { RelayAccess } from '../src/main/relay-chat';
import { RelayCooldowns } from '../src/main/relay-policy';
import { createHash } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { PhotoReviews } from '../src/main/photo-batches';
import { presets, type Attachment, type Connection, type PhotoBatchProgress, type Thread } from '../src/shared';
import { imageBatchLimit } from '../src/upload-sharing';

afterEach(() => vi.unstubAllGlobals());

const synthetic = (n: number) => Buffer.from('synthetic photo ' + n);
function draft(count = 11) {
  const files = Array.from({ length: count }, (_, i): Attachment => ({
    id: (i + 1).toString(16).padStart(32, '0'), kind: 'image', name: 'private-name-' + i, mime: 'image/png',
    size: synthetic(i + 1).length, checksum: createHash('sha256').update(synthetic(i + 1)).digest('hex'),
  }));
  const connection: Connection = { id: 'one', kind: 'openai', name: 'Photos', url: presets.openai.url, model: 'gpt-5-mini' };
  return { chat: 'chat-one', question: 'Sort these receipts by date.', files, connection };
}

function response(content: string, finish: string | null = 'stop', extra = {}) {
  const choices = [{ delta: { content, ...extra }, finish_reason: finish }];
  const usage = { prompt_tokens: 30, completion_tokens: 10, total_tokens: 40 };
  return new Response('data: ' + JSON.stringify({ choices }) + '\n\ndata: ' + JSON.stringify({ choices: [], usage }) + '\n\ndata: [DONE]\n\n',
    { headers: { 'content-type': 'text/event-stream' } });
}

function setup(count = 11, intercept?: (n: number) => Response | undefined, change: Partial<Connection> = {}) {
  const input = draft(count);
  Object.assign(input.connection, change);
  const reviews = new PhotoReviews();
  const controller = new AbortController();
  const checkpoints: PhotoBatchProgress[] = [];
  const buffers: Buffer[] = [];
  const reader = { image: async (id: string) => {
    const n = parseInt(id, 16);
    const data = synthetic(n);
    buffers.push(data);
    return { data, file: input.files[n - 1] };
  } };
  const requests: { url: string; settings: RequestInit; body: Record<string, unknown> }[] = [];
  const fetcher = vi.fn(async (url: string, settings: RequestInit) => {
    const body = JSON.parse(String(settings.body));
    const labels = body.response_format?.json_schema.schema.required as string[] | undefined;
    requests.push({ url, settings, body });
    return intercept?.(requests.length) ?? response(labels
      ? JSON.stringify(Object.fromEntries(labels.map(label => [label, 'Note for ' + label])))
      : 'Earliest receipt: photo 37.');
  });
  vi.stubGlobal('fetch', fetcher);
  const run = { reader, signal: controller.signal, checkpoint: async (progress: PhotoBatchProgress) => { checkpoints.push(progress); } };
  const review = reviews.prepare(input);
  const take = () => reviews.take(review.token, input);
  return { input, reviews, controller, checkpoints, buffers, requests, run, review, take };
}

it('plans only reviewed images, preserving bytes, order and exact boundaries up to 500', () => {
  const input = draft(21);
  input.files[0].size = imageBatchLimit - input.files[1].size;
  const reviews = new PhotoReviews();
  expect(reviews.prepare(input).ranges).toEqual([{ first: 1, last: 2 }, { first: 3, last: 12 }, { first: 13, last: 21 }]);
  expect(reviews.prepare(draft(500)).ranges).toHaveLength(50);
  for (const n of [0, 10, 501]) expect(() => reviews.prepare(draft(n))).toThrow(/photos/);
  const large = draft(18);
  large.files.forEach(file => { file.size = imageBatchLimit; });
  expect(() => reviews.prepare(large)).toThrow(/photos/);
  for (const bad of [{ size: imageBatchLimit + 1 }, { size: 0 }, { size: NaN }, { kind: 'pdf' as const },
    { checksum: undefined }, { id: input.files[1].id }]) {
    const files = [{ ...input.files[0], ...bad }, ...input.files.slice(1)];
    expect(() => reviews.prepare({ ...input, files })).toThrow(/photos/);
  }
  for (const question of ['', '!run', '/do', '📷'.repeat(1025)]) expect(() => reviews.prepare({ ...input, question })).toThrow(/question/);
});

it('refuses models that do not read images, search and context overflow without sending anything', () => {
  const { input, reviews, requests } = setup();
  for (const change of [{ kind: 'codex', url: presets.codex.url }, { kind: 'deepseek', url: presets.deepseek.url, model: 'deepseek-chat' },
    { url: 'https://example.org/v1' }, { model: 'gpt-3.5-turbo' }, { model: 'o3-mini' }, { kind: 'openrouter', url: presets.openrouter.url, model: 'x-ai/grok-3-mini' },
    { kind: 'ollama', url: presets.ollama.url, model: 'gemma3:1b' }, { model: 'unknown' }, { model: ' ' },
    { model: 'gpt-4o-search-preview' }, { kind: 'openrouter', url: presets.openrouter.url, model: 'openai/gpt-4o:online' },
    { kind: 'custom', url: 'http://127.0.0.1:8080/v1', model: 'qwen3-coder' }, { kind: 'openrouter', url: presets.openrouter.url, model: 'meta-llama/llama-3.1-8b' },
    { webSearch: true }, { contextTokens: 32_000 }] as Partial<Connection>[]) {
    expect(() => reviews.prepare({ ...input, connection: { ...input.connection, ...change } })).toThrow();
  }
  expect(requests).toEqual([]);
});

it('binds approval to this thread, question, exact ordered content, model, and connection generation', () => {
  const { input, reviews, requests } = setup();
  for (const change of [{ chat: 'chat-two' }, { question: 'A second question' }, { files: [...input.files].reverse() },
    { files: input.files.map(file => ({ ...file, checksum: '1'.repeat(64) })) },
    { connection: { ...input.connection, name: 'Work' } },
    { connection: { ...input.connection, id: 'two' } }, { connection: { ...input.connection, model: 'gpt-5.4' } }]) {
    const { token } = reviews.prepare(input);
    expect(() => reviews.take(token, { ...input, ...change })).toThrow(/again/);
    expect(() => reviews.take(token, input)).toThrow(/again/);
  }
  const { token } = reviews.prepare(input);
  reviews.invalidate();
  expect(() => reviews.take(token, input)).toThrow(/again/);
  expect(requests).toEqual([]);
});

it('revokes a cancelled review without cancelling the next one', () => {
  const { input, reviews, review } = setup();
  reviews.cancel(review.token);
  expect(() => reviews.take(review.token, input)).toThrow(/again/);
  const next = reviews.prepare(input);
  reviews.cancel(review.token);
  expect(reviews.take(next.token, input).receipt).toMatch(/^[0-9a-f]{64}$/);
});

it('expires stale previews and supersedes a previous review even when all content is identical', () => {
  const { input, reviews, review, requests } = setup();
  reviews.prepare(input);
  expect(() => reviews.take(review.token, input)).toThrow(/again/);
  const { token } = reviews.prepare(input);
  const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 301_000);
  try { expect(() => reviews.take(token, input)).toThrow(/again/); }
  finally { now.mockRestore(); }
  expect(requests).toEqual([]);
});

it('reads exactly 200 synthetic images once in order, then combines only numbered notes and the question', async () => {
  const { review, input, take, run, buffers, requests, checkpoints } = setup(200);
  expect(review).toMatchObject({ connection: 'Photos', model: 'gpt-5-mini', host: 'api.openai.com' });
  expect(requests).toHaveLength(0);
  const approved = take();
  expect(() => take()).toThrow();
  input.connection.model = 'changed';
  const outcome = await approved.run(run);
  expect(outcome).toMatchObject({ complete: true, text: 'Earliest receipt: photo 37.', usage: { input: 630, output: 210, total: 840 } });
  await expect(approved.run(run)).rejects.toThrow();
  expect(requests).toHaveLength(21);
  expect(buffers).toHaveLength(200);
  expect(buffers.every(data => data.every(byte => !byte))).toBe(true);
  expect(checkpoints[8]).toEqual({ total: 200, completed: 80, last: 90 });
  expect(checkpoints.at(-1)).toEqual({ total: 200, completed: 200, last: undefined });
  for (const [i, { url, settings, body }] of requests.entries()) {
    expect(url).toBe(presets.openai.url + '/chat/completions');
    expect(settings.redirect).toBe('error');
    expect(body).toMatchObject({ model: 'gpt-5-mini', max_completion_tokens: i < 20 ? 8192 : 16384 });
    expect(body).not.toHaveProperty('tools');
    expect(body).not.toHaveProperty('web_search_options');
    expect(String(settings.body)).not.toContain('private-name');
    const messages = body.messages as { role: string; content: unknown }[];
    expect(messages.map(m => m.role)).toEqual(['system', 'user']);
    const content = messages[1].content;
    if (i === 20) {
      expect(typeof content).toBe('string');
      expect(content).toContain(input.question);
      expect(content).toContain('photo 37: Note for photo 37');
      expect(content).toContain('photo 200: Note for photo 200');
      expect(content).not.toContain('base64');
      expect(body).not.toHaveProperty('response_format');
    } else {
      const labels = Array.from({ length: 10 }, (_, n) => 'photo ' + (i * 10 + n + 1));
      expect(body.response_format).toMatchObject({ json_schema: { strict: true, schema: { required: labels } } });
      expect(content).toEqual([{ type: 'text', text: input.question + '\nImages in order: ' + labels.join(', ') },
        ...labels.map((_, n) => ({ type: 'image_url', image_url: { detail: 'high',
          url: 'data:image/png;base64,' + synthetic(i * 10 + n + 1).toString('base64') } }))]);
    }
  }
});

it.each(['stop', 'change', '429', 'missing', 'length', 'no receipt', 'tool'])('stops after the first confirmed range on %s', async issue => {
  const { controller, reviews, take, run, requests } = setup(30, n => {
    if (n !== 2) return;
    if (issue === 'stop') controller.abort();
    if (issue === 'change') reviews.invalidate();
    if (issue === '429') return new Response('', { status: 429 });
    if (issue === 'missing') return response('{}');
    if (issue === 'length') return response('partial', 'length');
    if (issue === 'no receipt') return response('partial', null);
    if (issue === 'tool') return response('partial', 'stop', { tool_calls: [{ index: 0, id: 'one' }] });
  });
  const result = await take().run(run);
  expect(result.complete).toBe(false);
  expect(result.text).toContain('Confirmed notes for 10 of 30');
  expect(result.text).toContain('photo 10: Note for photo 10');
  // Ten photos were read and paid for, so the total is unknown, not missing.
  expect(result.usage).toEqual({ costUnknown: true });
  expect(requests).toHaveLength(2);
});

it('rechecks bytes before sending, and cannot continue after a cancelled checkpoint', async () => {
  const { run, take, requests, buffers } = setup();
  const altered = await take().run({ ...run, reader: { image: async id => {
    const stored = await run.reader.image(id);
    stored.data[0] ^= 1;
    return stored;
  } } });
  expect(altered.text).toContain('A photo changed.');
  expect(altered.usage).toBeUndefined();
  expect(requests).toHaveLength(0);
  expect(buffers[0].every(byte => !byte)).toBe(true);
  const next = setup();
  await next.take().run({ ...next.run, checkpoint: async () => next.controller.abort() });
  expect(next.requests).toHaveLength(0);
});

it('keeps all confirmed notes if the final text reply is interrupted, without sending any photo a second time', async () => {
  const { take, run, requests } = setup(11, n => n === 3 ? response('Unfinished', 'length') : undefined);
  const result = await take().run(run);
  expect(result.complete).toBe(false);
  expect(result.text).toContain('Confirmed notes for 11 of 11');
  expect(result.text).toContain('photo 11: Note for photo 11');
  expect(result.text).not.toContain('Unfinished');
  expect(requests).toHaveLength(3);
  expect(requests[2].settings.body).not.toContain('base64');
});

it('does not request a larger plan or truncate the question when notes exceed the final context', async () => {
  const { take, run, requests } = setup(200, n => response(JSON.stringify(Object.fromEntries(
    Array.from({ length: 10 }, (_, i) => ['photo ' + ((n - 1) * 10 + i + 1), '日'.repeat(365)])))));
  const result = await take().run(run);
  expect(result.text).toContain('context limit');
  expect(requests.length).toBeLessThan(20);
});

const refusal = () => new Response('{"error":{"type":"service_unavailable_error"}}', { status: 503 });
function transferExample(intercept?: (n: number) => Response | undefined, count = 11, change: Partial<Connection> = {}) {
  const app = setup(count, intercept, change);
  const data = defaultData();
  const source = { ...app.input.connection, keyMask: '••••' };
  const thread: Thread = { id: app.input.chat, mode: 'chat', updated: 0, title: 'Private title',
    messages: [{ id: 'm', role: 'user', text: 'Earlier conversation' }] };
  data.threads = [thread];
  data.activeConnection = source.id;
  data.connections = [source, ...['second', 'last'].map((id): Connection =>
    ({ id, kind: 'custom', name: id, model: id, url: 'https://' + id + '.example/v1' }))];
  data.relay = { enabled: true, carry: 'light', order: data.connections.map(item => relayTarget(item)!) };
  const revision = new AbortController();
  const review = vi.fn<RelayAccess['review']>(async () => true);
  const read = vi.fn<RelayAccess['read']>(async () => { throw new Error('No stored credentials.'); });
  const access = { revision: revision.signal, read, waits: new RelayCooldowns(), review };
  const record = vi.fn(async (_: RelayReceipt) => {});
  const run = () => app.take().run({ ...app.run, transfer: transferNotes(data, thread, source, access, record) });
  return { ...app, run, data, thread, revision, read, review, record, access };
}

it('shares approved numbered notes only, with no image, previous text, file name, key or tool in the new request', async () => {
  const app = transferExample(n => n === 21 ? refusal() : undefined, 200);
  app.review.mockImplementation(async preview => {
    expect(app.requests).toHaveLength(21);
    expect(preview.photoCount).toBe(200);
    expect(preview.messages).toHaveLength(1);
    expect(preview.messages[0].text).toContain('photo 200: Note for photo 200');
    expect(preview.messages[0].text).toContain(app.input.question);
    expect(preview.to.url).toBe('https://second.example/v1');
    expect(JSON.stringify(preview)).not.toMatch(/Private title|Earlier conversation|private-name|••••|base64/);
    preview.to.url = 'https://edited.example';
    preview.messages[0].text = 'Changed text';
    return true;
  });
  const outcome = await app.run();
  expect(outcome).toMatchObject({ complete: true, text: 'Earliest receipt: photo 37.', usage: { total: 840 } });
  expect(app.review).toHaveBeenCalledOnce();
  expect(app.read).not.toHaveBeenCalled();
  expect(app.record).toHaveBeenCalledWith(expect.objectContaining({ to: 'second', model: 'second' }));
  expect(app.requests).toHaveLength(22);
  expect(app.buffers).toHaveLength(200);
  expect(app.buffers.every(data => data.every(byte => byte === 0))).toBe(true);
  const target = app.requests[21];
  expect(target.url).toBe('https://second.example/v1/chat/completions');
  expect(target.body.messages).toEqual(app.requests[20].body.messages);
  expect(target.body.max_tokens).toBe(16_384);
  expect(target.body).not.toHaveProperty('tools');
  expect(target.settings.headers).not.toHaveProperty('Authorization');
  expect(JSON.stringify(target.body)).not.toMatch(/private-name|image_url|base64|Earlier conversation/);
});

it('never offers a transfer for an image, partial text, hidden metadata or ambiguous transport failure', async () => {
  for (const [issue, expected] of [
    ['image', 1], ['partial', 3], ['unknown', 3], ['sensitive', 3], ['socket', 3], ['empty', 3],
  ] as const) {
    const app = transferExample(n => {
      if (issue === 'image' && n === 1) return refusal();
      if (issue === 'sensitive' && n === 2) return response('{"photo 11":"Password:"}');
      if (n !== 3) return;
      if (issue === 'partial') return response('Started', 'length');
      if (issue === 'unknown') return new Response('{"error":{"message":"Reply lost"}}', { status: 503 });
      if (issue === 'socket') throw new Error('Interrupted');
      if (issue === 'empty') return new Response('', { status: 429 });
      return refusal();
    });
    expect((await app.run()).complete).toBe(false);
    expect(app.requests).toHaveLength(expected);
    expect(app.review).not.toHaveBeenCalled();
    expect(app.record).not.toHaveBeenCalled();
  }
});

it('refuses declined, stopped, edited and private note transfers, including after the durable checkpoint', async () => {
  for (const issue of ['decline', 'stop', 'edit', 'address', 'private', 'project', 'profile', 'inherited', 'new order', 'checkpoint', 'storage']) {
    const app = transferExample(n => n === 3 ? refusal() : undefined);
    if (issue === 'private') app.thread.temporary = true;
    if (issue === 'inherited') app.thread.messages[0].inherited = true;
    if (issue === 'project') app.thread.projectId = 'other';
    if (issue === 'profile') app.data.personal = { name: '', about: 'private', reply: '' };
    if (issue === 'storage') app.record.mockRejectedValueOnce(new Error('Not saved'));
    if (issue === 'checkpoint') app.record.mockImplementation(async () => { app.revision.abort(); });
    app.review.mockImplementation(async () => {
      if (issue === 'stop') app.controller.abort();
      if (issue === 'edit') app.revision.abort();
      if (issue === 'address') app.data.connections[1].url = 'https://other.example/v1';
      if (issue === 'new order') delete app.data.relay;
      return issue !== 'decline';
    });
    const result = await app.run();
    expect(result.complete).toBe(false);
    expect(result.text).toContain('photo 11: Note for photo 11');
    expect(app.review).toHaveBeenCalledTimes(['private', 'project', 'profile', 'inherited'].includes(issue) ? 0 : 1);
    expect(app.requests).toHaveLength(3);
  }
});

it('asks separately after each explicit rejection, never after an incomplete or tool-bearing answer', async () => {
  for (const issue of ['refused', 'unfinished', 'tool']) {
    const app = transferExample(n => {
      if (n === 3) return refusal();
      if (n !== 4) return;
      if (issue === 'refused') return refusal();
      if (issue === 'tool') return response('Tool', 'stop', { tool_calls: [{ index: 0, id: 'one' }] });
      return response('Cut off', 'length');
    });
    const outcome = await app.run();
    expect(outcome.complete).toBe(issue === 'refused');
    expect(app.review.mock.calls.map(([preview]) => preview.to.name)).toEqual(issue === 'refused' ? ['second', 'last'] : ['second']);
    expect(app.requests).toHaveLength(issue === 'refused' ? 5 : 4);
    expect(app.buffers).toHaveLength(11);
    expect(app.requests.slice(2).every(({ settings }) => !String(settings.body).includes('image_url'))).toBe(true);
  }
});

it('applies the reviewed cache choice to numbered notes only, never to the original photo requests', async () => {
  const events = [
    { type: 'message_start', message: { role: 'assistant', content: [], usage: { input_tokens: 12 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'See photo 11.' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 4 } },
    { type: 'message_stop' },
  ];
  const native = () => new Response(events.map(row => 'data: ' + JSON.stringify(row) + '\n\n').join(''),
    { headers: { 'content-type': 'text/event-stream' } });
  const app = transferExample(n => n === 3 ? refusal() : n === 4 ? native() : undefined);
  const target: Connection = { id: 'direct', name: 'Direct', kind: 'anthropic', url: presets.anthropic.url, model: 'text', keyMask: '••••' };
  app.data.connections = [app.data.connections[0], target];
  app.data.relay = { enabled: true, carry: 'light', cache: true, order: app.data.connections.map(item => relayTarget(item)!) };
  app.read.mockImplementation(async id => id);
  expect(await app.run()).toMatchObject({ complete: true, text: 'See photo 11.', usage: { total: 96 } });
  expect(app.requests).toHaveLength(4);
  expect(app.buffers).toHaveLength(11);
  expect(app.review).toHaveBeenCalledOnce();
  const reviewed = app.review.mock.calls[0][0];
  expect(reviewed).toMatchObject({ cache: true, photoCount: 11 });
  expect(reviewed.messages).toHaveLength(1);
  expect(reviewed.messages[0].text).toContain('photo 11: Note for photo 11');
  expect(app.record).toHaveBeenCalledWith(expect.objectContaining({ cache: true, to: target.name }));
  for (const request of app.requests.slice(0, 3)) expect(request.body).not.toHaveProperty('cache_control');
  expect(app.requests[3].url).toBe(target.url + '/messages');
  expect(app.requests[3].body).toEqual({ model: target.model, stream: true, max_tokens: 16_384,
    system: reviewed.system, messages: [{ role: 'user', content: reviewed.messages[0].text }], cache_control: { type: 'ephemeral' } });
  expect(JSON.stringify(app.requests[3].body)).not.toMatch(/private-name|image_url|base64|Earlier conversation/);
});

it('accepts vision models from other providers and local servers', () => {
  const reviews = new PhotoReviews();
  for (const change of [{ kind: 'anthropic', url: presets.anthropic.url, model: 'claude-sonnet-5-5' },
    { kind: 'google', url: presets.google.url, model: 'gemini-3.5-flash' },
    { kind: 'openrouter', url: presets.openrouter.url, model: 'google/gemini-3.5-flash' },
    { kind: 'ollama', url: presets.ollama.url, model: 'qwen2.5vl:7b' },
    { kind: 'lmstudio', url: presets.lmstudio.url, model: 'gemma-3-12b-it' },
    { kind: 'custom', url: 'http://192.168.1.20:8000/v1', model: 'llava-1.6' },
    { kind: 'ollama', url: presets.ollama.url, model: 'gemma3:12b' }, { kind: 'lmstudio', url: presets.lmstudio.url, model: 'glm-4.5v' }] as Partial<Connection>[]) {
    const input = draft();
    Object.assign(input.connection, change);
    expect(reviews.prepare(input).ranges.length, change.model).toBeGreaterThan(0);
  }
});

it('asks servers without strict output for plain JSON and reads it from a code fence', async () => {
  const notes = (n: number) => '<think>{draft}</think>```json\n' + JSON.stringify(Object.fromEntries(
    Array.from({ length: n === 1 ? 10 : 1 }, (_, i) => ['photo ' + (n === 1 ? i + 1 : 11), 'Note ' + (i + 1)]))) + '\n```';
  const { take, run, requests } = setup(11, n => n <= 2 ? response(notes(n)) : undefined,
    { kind: 'ollama', url: presets.ollama.url, model: 'qwen2.5vl:7b' });
  const outcome = await take().run(run);
  expect(outcome).toMatchObject({ complete: true, text: 'Earliest receipt: photo 37.' });
  expect(requests).toHaveLength(3);
  const [first] = requests;
  expect(first.url).toBe(presets.ollama.url + '/chat/completions');
  expect(first.body).not.toHaveProperty('response_format');
  expect(first.body).not.toHaveProperty('max_completion_tokens');
  expect(first.body).toMatchObject({ max_tokens: 8192 });
  const messages = first.body.messages as { role: string; content: { type: string; image_url?: object }[] | string }[];
  expect(messages[0].content).toContain('"photo 1"');
  expect((messages[1].content as { image_url?: object }[]).some(part => part.image_url && 'detail' in part.image_url)).toBe(false);
});

it('says the cost is unknown when notes from local photos break off at a hosted service', async () => {
  const notes = (first: number, count: number) => response(JSON.stringify(Object.fromEntries(Array.from({ length: count }, (_, i) => ['photo ' + (first + i), 'x']))));
  const broken = () => new Response('data: {"choices":[{"delta":{"content":"Half"}}]}\n\n', { headers: { 'content-type': 'text/event-stream' } });
  const local = { kind: 'lmstudio' as const, url: presets.lmstudio.url, model: 'gemma-3' };
  const answers = [notes(1, 10), notes(11, 1), refusal(), broken()];
  const app = transferExample(n => answers[n - 1], 11, local);
  const result = await app.run();
  expect(app.requests.map(item => new URL(item.url).hostname)).toEqual(['127.0.0.1', '127.0.0.1', '127.0.0.1', 'second.example']);
  expect(result).toMatchObject({ complete: false, usage: { costUnknown: true } });
  // Declined, so nothing left this PC.
  const kept = [notes(1, 10), notes(11, 1), refusal()];
  const declined = transferExample(n => kept[n - 1], 11, local);
  declined.review.mockResolvedValue(false);
  expect((await declined.run()).usage).toBeUndefined();
});

it('says in its own words that the model turned out not to read images', async () => {
  const { take, run } = setup(11, () => new Response('This model does not support images', { status: 400 }));
  expect((await take().run(run)).text).toMatch(/^This model can’t read images\. Confirmed notes for 0 of 11 photos\./);
});
