import { afterEach, expect, it, vi } from 'vitest';
import { relayTarget, type RelayPreview } from '../src/relay';
import { defaultData, decodeHistory } from '../src/main/history-codec';
import { respond } from '../src/main/index';
import { providerBinding, streamChat } from '../src/main/provider';
import { RelayCooldowns } from '../src/main/relay-policy';
import { chatRelay, type RelayAccess } from '../src/main/relay-chat';
import { defaultReplyStyle } from '../src/main/system-prompt';
import type { Connection, Message, Thread } from '../src/shared';

vi.mock('electron', () => ({
  crashReporter: { start() {} },
  // Orbit's own error handler closes the app. Here Vitest reports the error instead of the worker dying without it.
  app: { exit() {}, getPath: () => 'no-such-profile', isPackaged: true, commandLine: { appendSwitch() {}, removeSwitch() {}, getSwitchValue: () => '' },
    enableSandbox() {}, requestSingleInstanceLock: () => true, on() {}, whenReady: () => new Promise(() => {}) },
  protocol: { registerSchemesAsPrivileged() {} },
}));
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const events = (body: string) => new Response(body, { headers: { 'content-type': 'text/event-stream' } });
const packet = (content: string) => 'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n';
const done = (content = 'Finished') => events(packet(content) + 'data: {"usage":{"total_tokens":72}}\n\ndata: [DONE]\n\n');
const rejected = (status: number, type?: string, wait?: string) =>
  new Response(type ? JSON.stringify({ error: { type } }) : null, { status, headers: wait ? { 'retry-after': wait } : {} });

function setup(...replies: Response[]) {
  const data = defaultData();
  data.connections = ['First', 'Second', 'Last'].map((name, index): Connection => ({
    id: 'id' + index, name, kind: 'custom', model: 'text' + index, contextTokens: 8192 * (index + 1),
    url: 'https://' + name.toLowerCase() + '.example/v1',
  }));
  const first = data.connections[0];
  data.activeConnection = first.id;
  data.relay = { enabled: true, order: data.connections.map(c => relayTarget(c)!), carry: 'balanced' };
  const thread: Thread = { id: 'chat', title: 'Example', mode: 'chat', updated: 0, connectionId: first.id,
    messages: [{ id: 'message', role: 'user', text: 'Example question.' }] };
  data.threads.push(thread);
  const controller = new AbortController();
  const revision = new AbortController();
  const review = vi.fn<RelayAccess['review']>(async () => true);
  const read = vi.fn<RelayAccess['read']>(async () => { throw new Error('No stored credentials.'); });
  const access = { revision: revision.signal, waits: new RelayCooldowns(), review, read };
  const sent: { url: string; body: { model: string; messages: unknown[]; tools?: unknown } }[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    sent.push({ url, body: JSON.parse(String(init.body)) });
    const reply = replies.shift();
    if (!reply) throw new Error('Unexpected request.');
    return reply;
  });
  const saves: boolean[] = [];
  const deltas: string[] = [];
  const send = (relay = true, stream = streamChat) => respond(thread, first, undefined,
    event => { if (event.delta) deltas.push(event.delta); },
    { stream, controller, data, save: async () => { saves.push(!!thread.resume); }, prompt: async () => defaultReplyStyle },
    { relay: relay ? access : undefined });
  return { data, first, thread, controller, revision, access, review, read, sent, saves, deltas, send };
}

it.each([[429, 'rate_limit_error'], [503, 'service_unavailable_error']] as const)(
  'retries a definite %i refusal once, then sends the exact reviewed text to a separate service', async (status, type) => {
    vi.useFakeTimers();
    const app = setup(rejected(status, type, '2'), rejected(status, type), done());
    const result = app.send();
    await vi.advanceTimersByTimeAsync(1999);
    expect(app.sent).toHaveLength(1);
    expect(app.review).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    const thread = await result;
    expect(app.sent.map(r => r.body.model)).toEqual(['text0', 'text0', 'text1']);
    expect(app.review).toHaveBeenCalledTimes(1);
    const preview = app.review.mock.calls[0][0];
    expect(preview.to.url + '/chat/completions').toEqual(app.sent[2].url);
    expect(app.sent[2].body.messages).toEqual([{ role: 'system', content: preview.system },
      ...preview.messages.map(m => ({ role: m.role, content: m.text }))]);
    expect(app.sent[2].body.tools).toBeUndefined();
    expect(app.saves).not.toContain(true);
    expect(thread.messages.at(-1)).toMatchObject({ text: 'Finished', status: 'done', model: 'text1', usage: { total: 72 },
      relay: [{ to: 'Second', from: 'First', carried: preview.carried, full: preview.full }] });
    expect(thread.connectionId).toBe(app.first.id);
    expect(app.data.activeConnection).toBe(app.first.id);
  });

it.each([[429, 'daily_quota_exceeded'], [402, 'insufficient_credits'], [400, 'context_length_exceeded']] as const)(
  'offers without retry on %s %s and requires the declared larger window only for context', async (status, type) => {
    const app = setup(rejected(status, type), done());
    app.data.connections[1].contextTokens = app.data.relay!.order[1].contextTokens = 8192;
    await app.send();
    expect(app.sent.map(x => x.body.model)).toEqual(['text0', status === 400 ? 'text2' : 'text1']);
    expect(app.review).toHaveBeenCalledTimes(1);
  });

it('remembers server cooldown across chats, needs fresh review and returns to the primary after expiry', async () => {
  vi.useFakeTimers();
  const app = setup(rejected(429, 'rate_limit_error', '120'), done(), done(), done());
  await app.send();
  await vi.advanceTimersByTimeAsync(119_999);
  app.thread.messages.push({ id: 'second', role: 'user', text: 'Next' });
  // Use a fresh linear tree for the next send, as a newly opened history would.
  delete app.thread.nodes;
  await app.send();
  await vi.advanceTimersByTimeAsync(1);
  app.thread.messages.push({ id: 'third', role: 'user', text: 'Now' });
  delete app.thread.nodes;
  await app.send();
  expect(app.sent.map(row => row.body.model)).toEqual(['text0', 'text1', 'text1', 'text0']);
  expect(app.review).toHaveBeenCalledTimes(2);
});

it('continues the same reply and de-duplicates visible text across chunks', async () => {
  const intro = 'The bridge is';
  const app = setup(events(packet(intro) + 'data: {"error":{"code":503,"message":"Overloaded"}}\n\n'),
    events(packet('The bri') + packet('dge is open.') + 'data: [DONE]\n\n'));
  await app.send();
  expect(app.thread.messages).toHaveLength(2);
  expect(app.thread.messages.at(-1)).toMatchObject({ status: 'done', text: intro + ' open.' });
  expect(app.deltas.join('')).toBe(intro + ' open.');
  expect(app.review.mock.calls[0][0]).toMatchObject({ continuing: true });
  expect(app.review.mock.calls[0][0].messages.at(-2)).toEqual({ role: 'assistant', text: intro });
});

it('requires a new review after an approved service refuses, with one call each and no fallback-model retry', async () => {
  const app = setup(rejected(402, 'insufficient_credits'), rejected(429, 'rate_limit_error'), done());
  app.thread.options = { fallback: 'different' };
  app.review.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  await app.send();
  expect(app.review.mock.calls.map(call => call[0].to.name)).toEqual(['Second', 'Last']);
  expect(app.sent.map(row => row.body.model)).toEqual(['text0', 'text1']);
  expect(app.thread.messages.at(-1)?.status).toBe('error');
});

it('binds review to the main-process snapshot even when the copy is changed', async () => {
  const app = setup(rejected(402, 'insufficient_credits'), done());
  app.review.mockImplementation(async (copy: RelayPreview) => {
    copy.to.url = 'https://unapproved.example/v1';
    copy.messages[0].text = 'Not part of the request';
    return true;
  });
  await app.send();
  expect(app.sent[1].url).toBe('https://second.example/v1/chat/completions');
  expect(app.sent[1].body.messages.at(-1)).toEqual({ role: 'user', content: 'Example question.' });
});

it('refuses stale settings, changed text or scope, cancellation and credential revisions during review', async () => {
  for (const invalidate of [
    (app: ReturnType<typeof setup>) => { app.data.connections[1].url = 'https://edited.example'; },
    (app: ReturnType<typeof setup>) => { app.data.relay!.carry = 'full'; },
    (app: ReturnType<typeof setup>) => { app.thread.messages[0].text += 'Changed'; },
    (app: ReturnType<typeof setup>) => { app.thread.temporary = true; },
    (app: ReturnType<typeof setup>) => { app.revision.abort(); },
    (app: ReturnType<typeof setup>) => { app.controller.abort(); },
  ]) {
    const app = setup(rejected(402, 'insufficient_credits'), done());
    app.review.mockImplementation(async () => { invalidate(app); return true; });
    await app.send();
    expect(app.review).toHaveBeenCalledOnce();
    expect(app.sent).toHaveLength(1);
  }
});

it('looks up only the approved destination binding and stops if credentials change while unlocking', async () => {
  const app = setup(rejected(402, 'insufficient_credits'), done());
  const second = app.data.connections[1];
  second.keyMask = '••••';
  app.read.mockImplementation(async () => { app.revision.abort(); return ''; });
  await app.send();
  expect(app.read).toHaveBeenCalledExactlyOnceWith(second.id, providerBinding(second));
  expect(app.sent).toHaveLength(1);
  expect(JSON.stringify(app.review.mock.calls)).not.toContain(second.keyMask);
});

it('never offers on auth rejection, unknown EOF, or hidden output, and ignores the relay on other entry points', async () => {
  for (const response of [rejected(403), rejected(500, 'server_error'), rejected(502, 'api_error'), rejected(429),
    new Response('{"error":{"status":"UNAVAILABLE","message":"Reply lost"}}', { status: 503 }), events(packet('Unfinished')), events('data: {"choices":[{"delta":{"reasoning":"hidden"}}]}\n\n' +
    packet('Visible') + 'data: {"error":{"code":503,"message":"Overloaded"}}\n\n')]) {
    const app = setup(response);
    await app.send();
    expect(app.sent).toHaveLength(1);
    expect(app.review).not.toHaveBeenCalled();
  }
  const app = setup(rejected(402, 'insufficient_credits'));
  await app.send(false);
  expect(app.review).not.toHaveBeenCalled();
  expect(app.saves).toContain(true);
});

it('stops a pending retry and never restarts a silent stream or bookmarks it for a crash replay', async () => {
  vi.useFakeTimers();
  const one = setup(rejected(429, 'rate_limit_error'));
  const first = one.send();
  await vi.advanceTimersByTimeAsync(500);
  one.controller.abort();
  await vi.advanceTimersByTimeAsync(5000);
  expect((await first).messages.at(-1)?.status).toBe('cancelled');
  expect(one.sent).toHaveLength(1);
  const app = setup();
  const silent = vi.fn<typeof streamChat>(async (_model, _key, _messages, signal) =>
    new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('Silence')))));
  const answer = app.send(true, silent);
  await vi.advanceTimersByTimeAsync(95_000);
  expect((await answer).messages.at(-1)?.status).toBe('error');
  expect(silent).toHaveBeenCalledOnce();
  expect(app.saves).not.toContain(true);
  expect(app.review).not.toHaveBeenCalled();
});

it('checks the entire original transcript before projecting the last 48 turns, not just the latest message', () => {
  const app = setup();
  const hidden: Message[] = Array.from({ length: 50 }, (_, index) =>
    ({ id: String(index), role: index % 2 ? 'assistant' : 'user', text: 'Ordinary' }));
  hidden[0].text = 'Password:';
  app.thread.messages.unshift(...hidden);
  expect(chatRelay(app.data, app.thread, app.first, app.access)).toBeUndefined();
  hidden[0].text = 'Ordinary';
  expect(chatRelay(app.data, app.thread, app.first, app.access)).toBeTypeOf('function');
  app.data.personal = { name: '', about: 'Private', reply: '' };
  expect(chatRelay(app.data, app.thread, app.first, app.access)).toBeUndefined();
});

it('restores only a valid route and safe receipts, not changed settings or untrusted receipt shapes', async () => {
  const app = setup(rejected(402, 'insufficient_credits'), done());
  await app.send();
  const state = decodeHistory(JSON.stringify(app.data)).data;
  expect(state.relay).toEqual(app.data.relay);
  expect(state.threads[0].messages.at(-1)?.relay).toHaveLength(1);
  state.connections[0].model = 'changed';
  state.threads[0].messages.at(-1)!.relay![0].to = '\u200b';
  const restored = decodeHistory(JSON.stringify(state)).data;
  expect(restored.threads[0].messages.at(-1)?.relay).toBeUndefined();
  expect(restored.relay).toBeUndefined();
});

it('discards false or malformed receipts without losing an otherwise usable conversation', async () => {
  const app = setup(rejected(402, 'insufficient_credits'), done());
  await app.send();
  for (const invalid of [false, '', 0, null, [null], {}]) {
    const restored = decodeHistory(JSON.stringify(app.data, (key, value) => key === 'relay' && Array.isArray(value) ? invalid : value)).data;
    expect(restored.threads[0].messages.at(-1)?.text).toBe('Finished');
    expect(restored.threads[0].messages.at(-1)?.relay).toBeUndefined();
  }
});
