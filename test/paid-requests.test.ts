import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { decodeHistory, defaultData } from '../src/main/history-codec';
import { respond } from '../src/main/index';
import { continueReply, closingReply, discardBookmark, recoverEach, recovery } from '../src/main/reply-journal';
import { onThisPc, streamChat } from '../src/main/provider';
import { activePath, addChild, treeOf } from '../src/tree';
import { defaultContinuity, presets, type Connection, type ContinuitySettings, type Message, type Thread } from '../src/shared';

/**
 * Every request here reaches a real HTTP server on 127.0.0.1 through the real fetch, and the server counts it.
 * A hosted connection keeps its public address; only the socket is pointed at the fake server.
 */

vi.mock('electron', () => ({
  crashReporter: { start() {} },
  // Pagoda's own error handler closes the app. Here Vitest reports the error instead of the worker dying without it.
  app: { exit() {}, getPath: () => join(import.meta.dirname, 'no-such-profile'), isPackaged: true, commandLine: { appendSwitch() {}, removeSwitch() {}, getSwitchValue: () => '' },
    enableSandbox() {}, requestSingleInstanceLock: () => true, on() {}, whenReady: () => new Promise(() => {}) },
  protocol: { registerSchemesAsPrivileged() {} },
}));

// The wait before a retry is half a minute in the app. Nothing here depends on its length.
vi.mock('../src/continuity-status', async original => ({ ...await original<object>(), retryDelayMs: () => 5 }));

type Handler = (response: ServerResponse, request: IncomingMessage, body: { messages: { role: string; content: string }[] }) => void;
const hosted: Connection = { id: 'hosted', kind: 'openai', name: 'Hosted', model: 'gpt-5-mini', url: presets.openai.url };
const local: Connection = { id: 'local', kind: 'custom', name: 'Local', model: 'local', url: 'http://127.0.0.1:9/v1' };
const usage = { prompt_tokens: 1000, completion_tokens: 200, total_tokens: 1200 };
const packet = (value: object) => 'data: ' + JSON.stringify(value) + '\n\n';
const words = (content: string) => packet({ choices: [{ delta: { content } }] });
/** The defaults, with a short silence limit so the real watchdog ends the reply soon. */
const quick: ContinuitySettings = { ...defaultContinuity, stallSeconds: 0.1 };
const stream = { 'content-type': 'text/event-stream' };
const answer = (text: string): Handler => response => {
  response.writeHead(200, stream).end(words(text) + packet({ choices: [], usage }) + 'data: [DONE]\n\n');
};
/** Sends some words, then nothing more. The connection stays open. */
const silentAfter = (text: string): Handler => response => { response.writeHead(200, stream).write(text ? words(text) : ':\n\n'); };
const refuse = (status: number, message: string): Handler => response => {
  response.writeHead(status, { 'content-type': 'application/json', 'retry-after': '1' }).end(JSON.stringify({ error: { message } }));
};

let handlers: Handler[] = [];
let requests: { messages: { role: string; content: string }[] }[] = [];
let server: ReturnType<typeof createServer>;

beforeEach(async () => {
  handlers = [];
  requests = [];
  server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    const parsed = JSON.parse(body);
    requests.push(parsed);
    // An unplanned request still gets a full answer, so only the count shows that it was sent.
    (handlers.shift() ?? answer('Unplanned.'))(response, request, parsed);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const real = globalThis.fetch;
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => real(origin + new URL(url).pathname, init));
});
afterEach(async () => {
  vi.unstubAllGlobals();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
});

const send = (connection: Connection, uncounted = () => {}) =>
  streamChat(connection, undefined, [{ id: 'q', role: 'user', text: 'Hello' }], new AbortController().signal, () => {}, 'Be brief.', undefined, undefined, undefined,
    { change: () => {}, uncounted });

function begin(connection: Connection, continuity?: ContinuitySettings, more: Partial<Thread> = {}, save = async () => {}) {
  const thread: Thread = { id: 'chat', title: 'Chat', updated: 0, mode: 'chat', connectionId: connection.id,
    messages: [{ id: 'q', role: 'user', text: 'Hello', status: 'done' }], ...more };
  const data = defaultData();
  data.connections = [connection];
  data.threads = [thread];
  if (continuity) data.continuity = continuity;
  const controller = new AbortController();
  const result = respond(thread, connection, undefined, () => {},
    { data, controller, stream: streamChat, save, prompt: async () => 'Be brief.' });
  return { thread, data, controller, result };
}

// The transport, below any retry Pagoda makes itself.
it('never replays a request whose reused connection drops before any answer', async () => {
  handlers = [answer('First.'), response => response.destroy()];
  expect((await send(hosted)).content).toBe('First.');
  await expect(send(hosted)).rejects.toThrow();
  expect(requests).toHaveLength(2);
});

it.each([[400, 'The system prompt is not supported by this model.'], [500, 'Failed to read the system prompt.'],
  [429, 'Rate limit reached.'], [503, 'Service unavailable.'], [529, 'Overloaded.']])(
  'sends one request when a hosted service answers %i', async (status, message) => {
    handlers = [refuse(status, message)];
    const thread = await begin(hosted).result;
    expect(thread.messages.at(-1)).toMatchObject({ status: 'error', text: '' });
    expect(requests).toHaveLength(1);
  });

it.each([
  ['a busy error inside a reply', (response: ServerResponse) => {
    response.writeHead(200, stream).end(words('Half') + packet({ error: { code: 503, message: 'Overloaded, try again.' } }));
  }],
  ['a dropped connection inside a reply', (response: ServerResponse) => {
    response.writeHead(200, stream);
    response.write(words('Half'), () => setImmediate(() => response.destroy()));
  }],
])('keeps the words and never resends after %s', async (_name, handler) => {
  handlers = [handler];
  const thread = await begin(hosted, undefined, { options: { fallback: 'gpt-5-nano' } }).result;
  expect(thread.messages.at(-1)).toMatchObject({ status: 'error', text: 'Half' });
  expect(requests).toHaveLength(1);
});

it('sends the chosen fallback model once, only after a refusal', async () => {
  handlers = [refuse(429, 'Rate limit reached.'), refuse(429, 'Rate limit reached.')];
  const thread = await begin(hosted, undefined, { options: { fallback: 'gpt-5-nano' } }).result;
  expect(thread.messages.at(-1)).toMatchObject({ status: 'error', model: 'gpt-5-nano' });
  expect(requests).toHaveLength(2);
});

// Resume interrupted replies.
it.each(['', 'Half an answer'])('does not resend a hosted reply that goes silent, unless the owner asked (%j)', async text => {
  handlers = [silentAfter(text)];
  const { thread, result } = begin(hosted, quick);
  await result;
  expect(requests).toHaveLength(1);
  expect(thread.messages).toHaveLength(2);
  expect(thread.messages.at(-1)).toMatchObject({ status: 'error', text, error: 'The model stopped responding. Try again.' });
  expect(thread.resume).toBeUndefined();
});

it('resends a silent hosted reply when the owner turned that on, and says the cost is unknown', async () => {
  handlers = [silentAfter('Half'), answer(' and half.')];
  const { thread, result } = begin(hosted, { ...quick, resendHosted: true });
  await result;
  expect(requests).toHaveLength(2);
  expect(requests[1].messages.at(-1)?.content).toBe(continueReply);
  const reply = thread.messages.at(-1)!;
  expect(reply).toMatchObject({ status: 'done', text: 'Half and half.', restarts: 1 });
  // The first request was cut off without a receipt. The second one's price is not the price of this reply.
  expect(reply.usage).toMatchObject({ total: 1200, costUnknown: true });
  expect(reply.usage?.estimatedUsd).toBeUndefined();
});

it('still resends a silent reply from a model on this PC', async () => {
  handlers = [silentAfter('Half'), answer(' and half.')];
  const { thread, result } = begin(local, quick);
  await result;
  expect(requests).toHaveLength(2);
  expect(thread.messages.at(-1)).toMatchObject({ status: 'done', text: 'Half and half.' });
  expect(thread.messages.at(-1)?.usage?.costUnknown).toBeUndefined();
});

it('treats an Ollama model that runs on its servers as hosted', async () => {
  handlers = [silentAfter('Half')];
  const { result } = begin({ id: 'o', kind: 'ollama', name: 'Ollama', model: 'big:cloud', url: presets.ollama.url }, quick);
  await result;
  expect(requests).toHaveLength(1);
});

it.each([
  ['a hosted service', hosted, undefined, false],
  ['a hosted service, with resending turned on', hosted, { autoContinue: true, stallSeconds: 90, resendHosted: true as const }, true],
  ['a model on this PC', local, undefined, true],
])('after Pagoda closes during a reply from %s, reopening sends again only when allowed', async (_name, connection, continuity, again) => {
  handlers = [silentAfter('Half')];
  const { thread, data, controller, result } = begin(connection, continuity);
  await vi.waitFor(() => expect(thread.messages.at(-1)?.text).toBe('Half'));
  controller.abort(closingReply);
  await result;
  const reopened = decodeHistory(JSON.stringify(data)).data;
  const chat = reopened.threads[0];
  const request = recovery(reopened, chat, Date.now());
  expect(Boolean(request)).toBe(again);
  if (!request) {
    // The same step the app takes on opening: the words stay, and the owner is told and can choose Try again.
    discardBookmark(chat);
    expect(chat.messages.at(-1)).toMatchObject({ status: 'error', text: 'Half', error: expect.stringContaining('interrupted') });
  }
});

it('asks for a failed summary once in a run, not again at every step', async () => {
  const old = Array.from({ length: 14 }, (_, index): Message => ({ id: 'm' + index, role: index % 2 ? 'assistant' : 'user',
    status: 'done', text: 'Earlier work. '.repeat(40) }));
  const summaries = () => requests.filter(item => item.messages[0].content.includes('handover notes')).length;
  handlers = [response => { response.writeHead(200, stream).end(words('Goal')); },
    answer('First step.\nSTATUS: CONTINUE'), answer('Second step.\nSTATUS: DONE')];
  const { thread, result } = begin({ ...hosted, contextTokens: 1000 }, undefined,
    { mode: 'plan', messages: [...old, { id: 'q', role: 'user', status: 'done', text: 'Plan it.' }] });
  await result;
  expect(thread.messages.at(-1)?.text).toBe('Second step.');
  expect(summaries()).toBe(1);
  expect(requests).toHaveLength(3);
});

it('reports a save failure after the reply was already sent, so a caller must not send it again', async () => {
  handlers = [answer('Paid for.')];
  const save = vi.fn(async () => { if (requests.length) throw new Error('Disk full.'); });
  const { thread, result } = begin(hosted, undefined, {}, save);
  await expect(result).rejects.toThrow('Disk full.');
  expect(thread.messages.at(-1)).toMatchObject({ status: 'done', text: 'Paid for.' });
  expect(requests).toHaveLength(1);
});

// What a request that did not finish may have cost.
it.each([
  ['drops before answering', (response: ServerResponse) => { response.destroy(); }],
  ['drops during the reply', (response: ServerResponse) => {
    response.writeHead(200, stream);
    response.write(words('Half'), () => setImmediate(() => response.destroy()));
  }],
  ['fails with a server error', refuse(500, 'Internal error.')],
])('marks the cost unknown when a hosted service %s', async (_name, handler) => {
  handlers = [handler];
  const thread = await begin(hosted).result;
  expect(thread.messages.at(-1)).toMatchObject({ status: 'error', usage: { costUnknown: true } });
});

it('marks the cost unknown after Stop', async () => {
  handlers = [silentAfter('Half')];
  const { thread, controller, result } = begin(hosted);
  await vi.waitFor(() => expect(thread.messages.at(-1)?.text).toBe('Half'));
  controller.abort();
  await result;
  expect(thread.messages.at(-1)).toMatchObject({ status: 'cancelled', usage: { costUnknown: true } });
  expect(requests).toHaveLength(1);
});

it.each([401, 429, 503])('does not call a request refused with %i a cost', async status => {
  handlers = [refuse(status, 'Refused.')];
  const uncounted = vi.fn();
  await expect(send(hosted, uncounted)).rejects.toThrow();
  expect(uncounted).not.toHaveBeenCalled();
});

it('does not report a cost for a model on this PC, or when nothing was reached', async () => {
  const uncounted = vi.fn();
  handlers = [response => response.destroy()];
  await expect(send(local, uncounted)).rejects.toThrow();
  vi.stubGlobal('fetch', async () => { throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }); });
  await expect(send(hosted, uncounted)).rejects.toThrow();
  expect(uncounted).not.toHaveBeenCalled();
});

it('refuses a second press while the first request for the same chat is running', async () => {
  handlers = [silentAfter('Half')];
  const { thread, data, controller, result } = begin(hosted);
  await expect(respond(thread, hosted, undefined, () => {},
    { data, controller: new AbortController(), stream: streamChat, save: async () => {}, prompt: async () => '' })).rejects.toThrow('already in progress');
  await vi.waitFor(() => expect(thread.messages.at(-1)?.text).toBe('Half'));
  controller.abort();
  await result;
  expect(requests).toHaveLength(1);
});

it('asks for a failed summary once in a task, also after an approval continues it', async () => {
  const old = Array.from({ length: 14 }, (_, index): Message => ({ id: 'm' + index, role: index % 2 ? 'assistant' : 'user',
    status: 'done', text: 'Earlier work. '.repeat(40) }));
  const summaries = () => requests.filter(item => item.messages[0].content.includes('handover notes')).length;
  const cut: Handler = response => { response.writeHead(200, stream).end(words('Goal')); };
  handlers = [cut, answer('First step.\nSTATUS: DONE'), answer('Second step.\nSTATUS: DONE'), cut, answer('New task.\nSTATUS: DONE')];
  const small = { ...hosted, contextTokens: 1000 };
  const { thread, data, result } = begin(small, undefined, { mode: 'plan', messages: [...old, { id: 'q', role: 'user', status: 'done', text: 'Plan it.' }] });
  await result;
  // An approval starts the next run of the same task like this.
  const next = () => respond(thread, small, undefined, () => {},
    { data, controller: new AbortController(), stream: streamChat, save: async () => {}, prompt: async () => 'Be brief.' });
  await next();
  expect(summaries()).toBe(1);
  // A new message is a new task, and may try again.
  const tree = addChild(treeOf(thread), thread.messages.at(-1)!.id, { id: 'q2', role: 'user', status: 'done', text: 'Plan the rest.' });
  Object.assign(thread, tree, { messages: activePath(tree) });
  await next();
  expect(summaries()).toBe(2);
});

// An address Pagoda refuses, from an edited or damaged file. Settings never saves one.
it.each(['not a url', 'http://192.168.1.5/v1', 'https://example.test/v1?key=1'])('ends with an error and no cost when the saved address is %s', async url => {
  const refused: Connection = { ...local, url };
  expect(onThisPc(refused)).toBe(false);
  for (const more of [{}, { mode: 'plan' }, { temporary: true }] as Partial<Thread>[]) {
    const { thread, result } = begin(refused, undefined, more);
    await result;
    expect(thread.messages.at(-1)).toMatchObject({ role: 'assistant', status: 'error', error: expect.any(String) });
    expect(thread.messages.at(-1)?.usage).toBeUndefined();
    expect(thread.resume).toBeUndefined();
  }
  expect(requests).toHaveLength(0);
});

it.each([['chat', true, hosted, true], ['chat', false, hosted, true], ['plan', true, hosted, true], ['plan', true, local, false]] as const)(
  'after a crash in %s with Resume interrupted replies %s, only a hosted reply has an unknown cost', async (mode, autoContinue, connection, unknown) => {
    handlers = [silentAfter('Half')];
    const { thread, data, controller, result } = begin(connection, { autoContinue, stallSeconds: 90 }, { mode });
    await vi.waitFor(() => expect(thread.messages.at(-1)?.text).toBe('Half'));
    const disk = JSON.stringify(data);
    controller.abort();
    await result;
    const reopened = decodeHistory(disk).data;
    const chat = reopened.threads[0];
    if (chat.resume) expect(recovery(reopened, chat, Date.now())).toBeUndefined();
    expect(chat.messages.at(-1)?.text).toBe('Half');
    expect(chat.messages.at(-1)?.usage?.costUnknown).toBe(unknown || undefined);
  });

it('starts no interrupted reply once Pagoda has begun to close', async () => {
  const chats = ['one', 'two', 'three'].map((id): Thread => ({ id, title: id, updated: 0, mode: 'chat', messages: [] }));
  let closing = false;
  const resumed: string[] = [];
  const run = (closeDuring?: string) => recoverEach(chats, { closing: () => closing,
    ask: async thread => { if (thread.id === closeDuring) closing = true; },
    resume: async thread => { resumed.push(thread.id); } });
  await run();
  expect(resumed.sort()).toEqual(['one', 'three', 'two']);
  resumed.length = 0;
  await run('one');
  expect(resumed).toEqual([]);
});
