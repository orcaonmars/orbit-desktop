import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { estimatePicture, offeredPictures, pictureDollars, pictureModels, type PictureJob } from '../src/pictures';
import { acceptPicture, addPicture } from '../src/main/picture-chat';
import { makePicture, pictureIssues } from '../src/main/picture-maker';
import { decodeHistory } from '../src/main/history-codec';
import { streamChat } from '../src/main/provider';
import { friendlyError } from '../src/friendly-error';
import { addChild, activePath, treeOf } from '../src/tree';
import { presets, type Attachment, type Connection, type Message, type Thread } from '../src/shared';

/** The replies follow the documented formats. No real account was used. Every request reaches a server that counts it. */
const openai: Connection = { id: 'o', kind: 'openai', name: 'OpenAI', model: 'gpt-5-mini', url: presets.openai.url, keyMask: '••••' };
const google: Connection = { id: 'g', kind: 'google', name: 'Google Gemini', model: 'gemini-3-flash', url: presets.google.url, keyMask: '••••' };
const flare: PictureJob = { model: 'gpt-image-2.6-flare', shape: 'wide', detail: 'medium' };
const banana: PictureJob = { model: 'gemini-nano-banana-3', shape: 'tall', detail: '2K' };
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 7)]);
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 9)]);
const picture: Attachment = { id: 'a'.repeat(32), kind: 'image', name: 'Picture.png', size: 48, mime: 'image/png' };

type Handler = (response: ServerResponse) => void;
const json = (value: object, status = 200): Handler => response => {
  response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
};
const openAiPicture = json({ data: [{ b64_json: png.toString('base64') }], usage: { input_tokens: 10, output_tokens: 1132 } });

let handlers: Handler[] = [];
let requests: { url: string; headers: IncomingHttpHeaders; body: Record<string, unknown> }[] = [];
let server: ReturnType<typeof createServer>;
beforeEach(async () => {
  handlers = []; requests = [];
  server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    requests.push({ url: String(request.headers['x-asked']), headers: request.headers, body: JSON.parse(body) });
    (handlers.shift() ?? openAiPicture)(response);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const real = globalThis.fetch;
  vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
    real(origin, { ...init, headers: { ...init.headers as Record<string, string>, 'x-asked': url } }));
});
afterEach(async () => {
  vi.unstubAllGlobals();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
});

const chat = (messages: Message[] = []): Thread => ({ id: 'chat', title: 'New chat', updated: 0, mode: 'chat', connectionId: 'o', messages });
function begin(thread: Thread, more: { replaces?: string; prompt?: string; save?: () => Promise<void>; store?: () => Promise<Attachment> } = {}) {
  const controller = new AbortController();
  const save = vi.fn(more.save ?? (async () => {}));
  const store = vi.fn(more.store ?? (async () => picture));
  const result = addPicture(thread, { prompt: more.prompt ?? 'A red kite', connection: openai, job: flare, replaces: more.replaces }, {
    key: 'secret', signal: controller.signal, save, store,
    append(message, parentId = thread.messages.at(-1)?.id ?? null) {
      const tree = addChild(treeOf(thread), parentId, message);
      Object.assign(thread, tree);
      thread.messages = activePath(tree);
      return tree.nodes[message.id];
    },
  });
  return { result, controller, save, store };
}

it('prices a picture from the published rates and never rounds down', () => {
  // 10 letters are 3 tokens at $5 per million, and a wide medium picture is 1,132 tokens at $30.
  expect(estimatePicture('A red kite', flare)).toBe(3 * 5_000 + 1132 * 30_000);
  expect(estimatePicture('红色风筝', banana)).toBe(5 * 1_500 + 1680 * 30_000);
  expect(pictureDollars(33_975_000)).toBe('0.034');
  expect(pictureDollars(50_000_001)).toBe('0.051');
  expect(estimatePicture('A', { ...flare, detail: '2K' })).toBeUndefined();
  expect(estimatePicture('A', { ...flare, detail: 'toString' })).toBeUndefined();
});

it('offers image models only from their makers, with a saved key', () => {
  expect(offeredPictures(openai).map(model => model.kind)).toEqual(['openai', 'openai', 'openai', 'openai']);
  expect(offeredPictures(google)).toHaveLength(3);
  expect(offeredPictures({ ...openai, keyMask: undefined })).toEqual([]);
  for (const kind of ['custom', 'openrouter', 'codex', 'ollama'] as const) expect(offeredPictures({ kind, keyMask: '••••' })).toEqual([]);
  expect(new Set(pictureModels.map(model => model.id)).size).toBe(pictureModels.length);
});

it('accepts a request only with the exact price that was shown', () => {
  const asked = { ...flare, prompt: ' A red kite ', connectionId: 'o', nanoUsd: estimatePicture('A red kite', flare)! };
  expect(acceptPicture(asked, [openai, google])).toEqual({ prompt: 'A red kite', connection: openai, job: flare });
  for (const change of [{ nanoUsd: asked.nanoUsd - 1 }, { nanoUsd: undefined }, { detail: 'high' }, { shape: 'square' as const }, { shape: 'round' as never },
    { prompt: 'A much longer description of a red kite' }, { connectionId: 'g' }, { model: 'gpt-image-9' }, { prompt: ' ' }, { prompt: 'a'.repeat(8001) }])
    expect(() => acceptPicture({ ...asked, ...change }, [openai, google])).toThrow();
  expect(() => acceptPicture(null, [openai])).toThrow();
  expect(requests).toHaveLength(0);
});

it('sends OpenAI one request and keeps the picture and its cost', async () => {
  const thread = chat();
  const { result, store, save } = begin(thread);
  await result;
  expect(requests).toHaveLength(1);
  expect(requests[0].url).toBe('https://api.openai.com/v1/images/generations');
  expect(requests[0].headers.authorization).toBe('Bearer secret');
  expect(requests[0].body).toEqual({ model: 'gpt-image-2.6-flare', prompt: 'A red kite', n: 1, size: '1536x1024', quality: 'medium', output_format: 'png' });
  expect(store).toHaveBeenCalledWith(png);
  expect(save).toHaveBeenCalledTimes(2);
  expect(thread.title).toBe('A red kite');
  expect(thread.messages).toMatchObject([{ role: 'user', text: 'A red kite', displayOnly: true },
    { role: 'assistant', text: '', status: 'done', displayOnly: true, model: flare.model, provider: 'OpenAI', picture: flare, attachments: [picture],
      usage: { input: 10, output: 1132, total: 1142, estimatedUsd: (10 * 5_000 + 1132 * 30_000) / 1e9 } }]);
});

it('asks Google for the finished picture, not its drafts, and counts thinking at the text rate', async () => {
  handlers = [json({
    candidates: [{ finishReason: 'STOP', content: { parts: [{ thought: true, inlineData: { data: png.toString('base64') } }, { text: 'Here.' },
      { inlineData: { mimeType: 'image/png', data: jpeg.toString('base64') } }] } }],
    usageMetadata: { promptTokenCount: 8, candidatesTokenCount: 1690, thoughtsTokenCount: 100, candidatesTokensDetails: [{ modality: 'IMAGE', tokenCount: 1680 }] },
  })];
  const made = await makePicture(google, 'secret', 'A red kite', banana, new AbortController().signal);
  expect(made.bytes).toEqual(jpeg);
  expect(made.usage).toEqual({ input: 8, output: 1790, total: 1798, estimatedUsd: (8 * 1_500 + 110 * 7_500 + 1680 * 30_000) / 1e9 });
  expect(requests[0].url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-3:generateContent');
  expect(requests[0].url).not.toContain('secret');
  expect(requests[0].headers['x-goog-api-key']).toBe('secret');
  expect(requests[0].headers.authorization).toBeUndefined();
  expect(requests[0].body.generationConfig).toEqual({ responseModalities: ['IMAGE'], imageConfig: { aspectRatio: '2:3', imageSize: '2K' } });
});

it.each<[string, Handler, string | RegExp, object | undefined]>([
  ['a refusal', json({ error: { code: 'moderation_blocked', message: 'No.' } }, 400), pictureIssues.refused, undefined],
  ['a bad key', json({ error: { message: 'No.' } }, 401), /key/i, undefined],
  ['a server error', json({ error: { message: 'Oops' } }, 500), /./, { costUnknown: true }],
  ['no picture', json({ data: [], usage: { input_tokens: 1, output_tokens: 1 } }), pictureIssues.missing, { estimatedUsd: 35_000 / 1e9 }],
  ['no picture and no usage', json({ data: [{ b64_json: 'aGVsbG8gdGhlcmUgZnJpZW5k' }] }), pictureIssues.missing, { costUnknown: true }],
  ['words instead of a reply', response => { response.end('hello'); }, pictureIssues.missing, { costUnknown: true }],
  ['a dropped connection', response => { response.destroy(); }, /./, { costUnknown: true }],
])('never repeats a request after %s, and says what it may cost', async (_name, handler, error, usage) => {
  handlers = [handler];
  const thread = chat();
  await begin(thread).result;
  expect(requests).toHaveLength(1);
  const answer = thread.messages.at(-1)!;
  expect(answer).toMatchObject({ status: 'error', error: expect.stringMatching(error instanceof RegExp ? error : /./) });
  if (typeof error === 'string') expect(answer.error).toBe(error);
  if (usage) expect(answer.usage).toMatchObject(usage); else expect(answer.usage).toBeUndefined();
});

it('reports a blocked Google picture as a refusal', async () => {
  handlers = [json({ candidates: [{ finishReason: 'IMAGE_SAFETY' }], usageMetadata: { promptTokenCount: 8 } })];
  await expect(makePicture(google, 'k', 'A', banana, new AbortController().signal)).rejects.toMatchObject({ message: pictureIssues.refused, usage: { costUnknown: true } });
});

it('stops waiting on Stop and on a time limit, and says the cost is unknown', async () => {
  handlers = [() => {}, () => {}];
  const thread = chat();
  const { result, controller } = begin(thread);
  await vi.waitFor(() => expect(requests).toHaveLength(1));
  controller.abort();
  await result;
  expect(thread.messages.at(-1)).toMatchObject({ status: 'cancelled', usage: { costUnknown: true } });
  await expect(makePicture(openai, 'k', 'A', flare, new AbortController().signal, 50)).rejects.toMatchObject({
    message: expect.stringContaining('too long'), usage: { costUnknown: true } });
  expect(requests).toHaveLength(2);
});

it('sends nothing when the chat cannot be saved first', async () => {
  const thread = chat();
  await expect(begin(thread, { save: async () => { throw new Error('Disk full.'); } }).result).rejects.toThrow('Disk full.');
  expect(requests).toHaveLength(0);
  expect(thread.messages.at(-1)).toMatchObject({ status: 'error', error: 'Disk full.' });
});

it('keeps the known cost when the picture cannot be stored', async () => {
  const thread = chat();
  await begin(thread, { store: async () => { throw new Error('ENOSPC'); } }).result;
  expect(thread.messages.at(-1)).toMatchObject({ status: 'error', error: pictureIssues.notSaved, usage: { estimatedUsd: expect.any(Number) } });
});

it('keeps both versions when a picture is tried again', async () => {
  const thread = chat();
  await begin(thread).result;
  const [asked, first] = thread.messages;
  await begin(thread, { replaces: first.id }).result;
  expect(thread.messages).toHaveLength(2);
  expect(thread.messages[0].id).toBe(asked.id);
  expect(thread.children![asked.id]).toHaveLength(2);
  await begin(thread, { replaces: first.id, prompt: 'A blue kite' }).result;
  expect(thread.messages.map(message => message.text)).toEqual(['A blue kite', '']);
  expect(thread.children!['']).toHaveLength(2);
  await expect(begin(thread, { replaces: asked.id }).result).rejects.toThrow('changed');
  expect(requests).toHaveLength(3);
});

it('says a picture may have been charged when Pagoda closed before it arrived', async () => {
  let saved = '';
  const thread = chat();
  await begin(thread, { save: async () => { saved ||= JSON.stringify({ threads: [thread] }); } }).result;
  // The chat's own connection is gone, so only the turn itself says a request was sent.
  const turn = decodeHistory(saved).data.threads[0].messages.at(-1);
  expect(turn).toMatchObject({ status: 'cancelled', picture: flare, usage: { costUnknown: true } });
});

it('never sends a picture or its request to a chat model', async () => {
  const thread = chat([{ id: 'q', role: 'user', text: 'Hello', status: 'done' }, { id: 'r', role: 'assistant', text: 'Hi', status: 'done' }]);
  await begin(thread).result;
  handlers = [response => { response.writeHead(200, { 'content-type': 'text/event-stream' })
    .end('data: ' + JSON.stringify({ choices: [{ delta: { content: 'Sure' } }] }) + '\n\ndata: [DONE]\n\n'); }];
  await streamChat(openai, 'k', [...thread.messages, { id: 'n', role: 'user', text: 'Next' }], new AbortController().signal, () => {});
  expect((requests[1].body.messages as { content: string }[]).map(message => message.content)).toEqual(['Hello', 'Hi', 'Next']);
});

it('keeps its own wording through the plain-error pass', () => {
  for (const issue of Object.values(pictureIssues)) expect(friendlyError(issue, 'OpenAI').message).toBe(issue);
});
