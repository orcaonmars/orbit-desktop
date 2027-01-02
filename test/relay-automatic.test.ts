import { afterEach, describe, expect, it, vi } from 'vitest';
import { presets, type Connection, type Thread } from '../src/shared';
import { relayMayCost, relayReasonNames, relayRoute, relayTarget, type RelayAuto, type RelayRoute, type RelaySpent } from '../src/relay';
import { decodeHistory, defaultData } from '../src/main/history-codec';
import { respond } from '../src/main/index';
import { streamChat } from '../src/main/provider';
import type { RelayAccess } from '../src/main/relay-chat';
import { RelayCooldowns, RelayTurn, switchReason } from '../src/main/relay-policy';
import { localDay, RelaySpend, replyUsd, spentAtStart } from '../src/main/relay-spend';
import { defaultReplyStyle } from '../src/main/system-prompt';

vi.mock('electron', () => ({
  crashReporter: { start() {} },
  app: { exit() {}, getPath: () => 'no-such-profile', isPackaged: true, commandLine: { appendSwitch() {}, removeSwitch() {}, getSwitchValue: () => '' },
    enableSandbox() {}, requestSingleInstanceLock: () => true, on() {}, whenReady: () => new Promise(() => {}) },
  protocol: { registerSchemesAsPrivileged() {} },
}));
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const hosted = (name: string, extra: Partial<Connection> = {}): Connection =>
  ({ id: name, name, kind: 'custom', model: 'text-' + name, url: 'https://' + name.toLowerCase() + '.example/v1', contextTokens: 32768, ...extra });
const desk: Connection = { id: 'Desk', name: 'Desk', kind: 'ollama', url: presets.ollama.url, model: 'small', contextTokens: 32768 };
const router = (id: string, model: string): Connection =>
  ({ id, name: id, kind: 'openrouter', url: presets.openrouter.url, model, keyMask: 'masked', contextTokens: 32768 });
const route = (connections: Connection[], auto?: RelayAuto): RelayRoute =>
  ({ enabled: true, carry: 'balanced', order: connections.map(item => relayTarget(item)!), ...(auto ? { auto } : {}) });

describe('why an automatic order moves on', () => {
  const body = (error: object) => JSON.stringify({ error });
  it.each([
    ['a plain 429', 429, '', 'rate'],
    ['Google, per minute', 429, body({ code: 429, status: 'RESOURCE_EXHAUSTED', message: 'You exceeded your current quota, please check your plan and billing details.', details: [{ violations: [{ quotaId: 'GenerateRequestsPerMinutePerProjectPerModel' }] }] }), 'rate'],
    ['Google, per day', 429, body({ code: 429, status: 'RESOURCE_EXHAUSTED', message: 'You exceeded your current quota, please check your plan and billing details.', details: [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }] }), 'quota'],
    ['OpenRouter, free models per day', 429, body({ code: 429, message: 'Rate limit exceeded: free-models-per-day', metadata: { headers: {} } }), 'quota'],
    ['OpenAI, no credit', 429, body({ type: 'insufficient_quota', code: 'insufficient_quota', message: 'You exceeded your current quota, please check your plan and billing details.', param: null }), 'credits'],
    ['no credit', 402, '', 'credits'],
    ['Anthropic, no credit', 400, body({ type: 'invalid_request_error', message: 'Your credit balance is too low to access the API. Please go to Plans & Billing.' }), 'credits'],
    ['a refused key', 401, '', 'auth'],
    ['Google, a refused key', 400, body({ status: 'INVALID_ARGUMENT', message: 'API key not valid. Please pass a valid API key.' }), 'auth'],
    ['a server error', 500, '', 'outage'], ['a bad gateway', 502, '<html>', 'outage'], ['unavailable', 503, '', 'outage'],
    ['a gateway timeout', 504, '', 'outage'], ['overloaded', 529, '', 'outage'],
    ['OpenAI, too long', 400, body({ code: 'context_length_exceeded', type: 'invalid_request_error', param: 'messages', message: 'Your messages resulted in 140000 tokens.' }), 'context'],
  ] as const)('%s', (_, status, detail, reason) => { expect(switchReason(status, detail)).toBe(reason); });

  it.each([[400, body({ message: 'Unknown field' })], [403, ''], [403, body({ message: 'Flagged by moderation' })], [404, ''], [408, ''], [422, ''], [451, ''], [501, '']] as const)(
    'stays with the error on %i', (status, detail) => { expect(switchReason(status, detail)).toBeUndefined(); });
});

describe('the owner’s limits', () => {
  it('counts every hosted model as paid unless its name says free', () => {
    expect([desk, { ...desk, model: 'big-cloud' }, hosted('A'), router('R', 'maker/model:free'), router('R', 'maker/model'),
      hosted('Local', { url: 'http://127.0.0.1:1234/v1' }), hosted('Fake', { model: 'model:free' })].map(relayMayCost))
      .toEqual([false, true, true, false, true, false, true]);
  });

  it('refuses an order in which nothing after the first model may be used', () => {
    const saved = [hosted('A'), hosted('B'), desk];
    expect(relayRoute(route([saved[0], saved[1]], {}), saved)).toBeUndefined();
    expect(relayRoute(route([saved[0], saved[1]], { pcOnly: true, dailyUsd: 5 }), saved)).toBeUndefined();
    expect(relayRoute(route([saved[2], saved[1]], {}), saved)).toBeUndefined();
    expect(relayRoute(route([saved[0], saved[1]], { dailyUsd: 1 }), saved)?.auto).toEqual({ dailyUsd: 1 });
    expect(relayRoute(route(saved, {}), saved)?.auto).toEqual({});
  });

  it('refuses damaged limits instead of dropping them', () => {
    const saved = [hosted('A'), desk];
    for (const auto of [null, true, 1, [], 'yes', { dailyUsd: 0 }, { dailyUsd: -1 }, { dailyUsd: 101 }, { dailyUsd: NaN }, { dailyUsd: Infinity }, { dailyUsd: '5' }, { pcOnly: false }, { pcOnly: 'no' }])
      expect(relayRoute({ ...route(saved), auto }, saved)).toBeUndefined();
  });

  it('allows two keys at one provider only in an automatic order', () => {
    const saved = [router('Home', 'maker/model'), router('Work', 'maker/model')];
    expect(relayRoute(route(saved), saved)).toBeUndefined();
    expect(relayRoute(route(saved, { dailyUsd: 1 }), saved)?.order.map(item => item.id)).toEqual(['Home', 'Work']);
    expect(relayRoute(route([saved[0], saved[0]], { dailyUsd: 1 }), saved)).toBeUndefined();
  });

  const next = (connections: Connection[], auto: RelayAuto, affordable = true, waits = new RelayCooldowns()) =>
    RelayTurn.start(route(connections, auto), connections, connections[0], waits)?.offer('rate', 100, () => affordable)?.to.id;
  it('skips paid models without the yes, over the amount, or when only this PC is allowed', () => {
    const order = [hosted('A'), hosted('B'), desk];
    expect(next(order, { dailyUsd: 1 })).toBe('B');
    expect(next(order, {})).toBe('Desk');
    expect(next(order, { dailyUsd: 1 }, false)).toBe('Desk');
    expect(next(order, { pcOnly: true })).toBe('Desk');
    expect(next([hosted('A'), hosted('B')], { dailyUsd: 1 }, false)).toBeUndefined();
  });

  it('rests one key for its own limit and the whole provider for an outage', () => {
    const [home, work] = [router('Home', 'maker/one'), router('Work', 'maker/two')];
    const waits = new RelayCooldowns(() => 0);
    waits.record(home, 'rate', 1000, true);
    expect([waits.reason(home), waits.reason(work)]).toEqual(['rate', undefined]);
    waits.record(home, 'outage', 1000, true);
    expect([waits.reason(home), waits.reason(work)]).toEqual(['outage', 'outage']);
    const keys = new RelayCooldowns(() => 0);
    keys.record(home, 'auth', 1000, true);
    keys.forgetKeys();
    expect(keys.reason(home)).toBeUndefined();
  });
});

describe('the day’s amount', () => {
  it('takes the reported price, then a high count for a price nobody reports', () => {
    expect(replyUsd({ credits: 0.02, estimatedUsd: 5 }, 1000, 1000)).toBe(0.02);
    expect(replyUsd({ estimatedUsd: 0.03 }, 1000, 1000)).toBe(0.03);
    expect(replyUsd({ input: 1000, output: 1000 }, 0, 0)).toBeCloseTo(0.12);
    expect(replyUsd({ costUnknown: true, credits: 0 }, 1000, 3000)).toBeCloseTo(0.12);
    expect(replyUsd(undefined, 1000, 0)).toBeCloseTo(0.02);
  });

  it('is shared by replies at the same time, counts once and starts again the next day', () => {
    let saved: RelaySpent | undefined, now = new Date(2026, 5, 1, 23, 0).getTime();
    const spend = new RelaySpend(() => saved, value => { saved = value; }, () => now);
    expect(spend.affords(undefined, 1)).toBe(false);
    const settle = spend.reserve(1, 40_000)!;
    expect(spend.reserve(1, 20_000)).toBeUndefined();
    expect(spend.affords(1, 20_000)).toBe(false);
    settle(0.5); settle(0.5);
    expect(spend.today).toBe(0.5);
    expect(spend.affords(1, 20_000)).toBe(true);
    spend.reserve(1, 0)!(0.5);
    expect(spend.affords(1, 1)).toBe(false);
    now += 2 * 3_600_000;
    expect(saved?.day).toBe('2026-06-01');
    expect([spend.today, spend.affords(1, 1)]).toEqual([0, true]);
  });

  it('counts the request of a reply that a crash cut off', () => {
    let saved: RelaySpent | undefined = { day: '2026-06-01', usd: 0.25 };
    const now = new Date(2026, 5, 1, 12, 0).getTime();
    const spend = new RelaySpend(() => saved, value => { saved = value; }, () => now);
    const first = spend.reserve(5, 10_000)!, second = spend.reserve(5, 5_000)!;
    expect(saved).toEqual({ day: '2026-06-01', usd: 0.25, held: expect.closeTo(0.3) });
    // Pagoda closes here. What is read from the file counts both requests.
    const again = decodeHistory(JSON.stringify({ relaySpent: saved })).data.relaySpent;
    expect(again).toEqual({ day: '2026-06-01', usd: expect.closeTo(0.55) });
    first(0.02); second(0);
    expect(saved).toEqual({ day: '2026-06-01', usd: 0.27 });
    for (const held of [-1, NaN, '2', null]) expect(spentAtStart({ day: '2026-06-01', usd: 1, held })).toEqual({ day: '2026-06-01', usd: 1 });
  });

  it('does not start again when the date moves back, as on a flight west', () => {
    const hour = 3_600_000, evening = new Date(2026, 5, 2, 1, 0).getTime();
    let saved: RelaySpent | undefined = { day: '2026-06-02', usd: 1 }, now = evening - 3 * hour;
    const spend = new RelaySpend(() => saved, value => { saved = value; }, () => now);
    expect(localDay(now)).toBe('2026-06-01');
    expect([spend.today, spend.affords(1, 1)]).toEqual([1, false]);
    // What is added meanwhile stays on the later day, so it still counts once that day comes.
    spend.reserve(2, 0)!(0.25);
    expect(saved).toEqual({ day: '2026-06-02', usd: 1.25 });
    now = evening;
    expect(spend.today).toBe(1.25);
    now += 24 * hour;
    expect(spend.today).toBe(0);
  });

  it('is not used up for long by a day saved while the clock was far ahead', () => {
    let saved: RelaySpent | undefined = { day: '2031-01-01', usd: 100 };
    const now = new Date(2026, 5, 1, 12, 0).getTime();
    const spend = new RelaySpend(() => saved, value => { saved = value; }, () => now);
    expect([spend.today, spend.affords(1, 1)]).toEqual([0, true]);
    spend.reserve(1, 0)!(0.5);
    expect(saved).toEqual({ day: '2026-06-01', usd: 0.5 });
  });
});

const events = (body: string) => new Response(body, { headers: { 'content-type': 'text/event-stream' } });
const packet = (content: string) => 'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n';
const done = (content = 'Finished') => events(packet(content) + 'data: {"usage":{"prompt_tokens":60,"completion_tokens":12,"total_tokens":72}}\n\ndata: [DONE]\n\n');
const refused = (status: number, detail = '') => new Response(detail, { status });

function setup(connections: Connection[], auto: RelayAuto, ...replies: (Response | Error)[]) {
  const data = defaultData();
  data.connections = connections;
  data.activeConnection = connections[0].id;
  data.relay = route(connections, auto);
  const thread: Thread = { id: 'chat', title: 'Example', mode: 'chat', updated: 0, connectionId: connections[0].id,
    messages: [{ id: 'message', role: 'user', text: 'Example question.' }] };
  data.threads.push(thread);
  const controller = new AbortController();
  const review = vi.fn<RelayAccess['review']>(async () => true);
  const switched = vi.fn<NonNullable<RelayAccess['switched']>>();
  const sent: { url: string; body: { model: string; messages: { role: string; content: string }[] } }[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('/api/show')) throw new Error('Not running.');
    sent.push({ url, body: JSON.parse(String(init.body)) });
    const reply = replies.shift();
    if (!reply) throw new Error('Unexpected request.');
    if (reply instanceof Error) throw reply;
    return reply;
  });
  const access: RelayAccess = { revision: new AbortController().signal, waits: new RelayCooldowns(), review, switched, read: async id => 'key-' + id,
    spend: new RelaySpend(() => data.relaySpent, value => { data.relaySpent = value; }) };
  const system = { text: defaultReplyStyle };
  const send = (chat = thread) => respond(chat, connections[0], undefined, () => {},
    { stream: streamChat, controller, data, save: async () => {}, prompt: async () => system.text }, { relay: access });
  const ask = (text: string) => { delete thread.nodes; thread.messages.push({ id: text, role: 'user', text }); return send(); };
  return { data, thread, access, review, switched, sent, send, ask, controller, system, last: () => thread.messages.at(-1)! };
}

describe('an automatic chat', () => {
  it.each([[401, 'auth'], [402, 'credits'], [429, 'quota'], [500, 'outage']] as const)('switches on %i without a question and says why', async (status, reason) => {
    vi.useFakeTimers();
    const detail = status === 429 ? 'Requests per day' : '';
    const app = setup([hosted('Hydrogen'), hosted('Router')], { dailyUsd: 1 }, ...(status === 500 ? [refused(500), refused(500)] : [refused(status, detail)]), done());
    const reply = app.send();
    await vi.advanceTimersByTimeAsync(1000);
    await reply;
    expect(app.review).not.toHaveBeenCalled();
    expect(app.last()).toMatchObject({ status: 'done', text: 'Finished', model: 'text-Router', provider: 'Router', relay: [{ from: 'Hydrogen', to: 'Router', auto: reason }] });
    expect(app.switched).toHaveBeenCalledOnce();
    expect(app.switched.mock.calls[0][0]).toEqual({ from: 'Hydrogen', to: 'Router', model: 'text-Router', reason });
    expect(app.thread.connectionId).toBe('Hydrogen');
  });

  it('asks once more after a short 429, and only then switches', async () => {
    vi.useFakeTimers();
    const app = setup([hosted('A'), desk], {}, refused(429), done());
    const reply = app.send();
    await vi.advanceTimersByTimeAsync(1000);
    await reply;
    expect(app.sent.map(item => item.body.model)).toEqual(['text-A', 'text-A']);
    expect(app.last().relay).toBeUndefined();
  });

  it('switches when nothing answers at the first address', async () => {
    vi.useFakeTimers();
    const down = () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    const app = setup([hosted('A'), desk], {}, down(), down(), done());
    const reply = app.send();
    await vi.advanceTimersByTimeAsync(1000);
    await reply;
    expect(app.last()).toMatchObject({ status: 'done', relay: [{ to: 'Desk', auto: 'outage' }] });
  });

  it('never sends to a paid model without the yes, and shows the first error', async () => {
    const app = setup([hosted('A'), hosted('B'), router('Free', 'maker/model:free')], {}, refused(402), refused(402));
    await app.send();
    expect(app.sent.map(item => item.body.model)).toEqual(['text-A', 'maker/model:free']);
    expect(app.last().status).toBe('error');
  });

  it('stops at the day’s amount and counts only what the switch added', async () => {
    const app = setup([hosted('A'), hosted('B')], { dailyUsd: 0.1 }, done(), refused(402), done(), done());
    await app.send();
    expect(app.data.relaySpent).toBeUndefined();
    await app.ask('Two');
    expect(app.data.relaySpent).toEqual({ day: localDay(Date.now()), usd: expect.closeTo(60 * 20e-6 + 12 * 100e-6) });
    app.data.relaySpent!.usd = 0.1;
    await app.ask('Three');
    // The resting first model is asked again, because nothing else may be used.
    expect(app.sent.map(item => item.body.model)).toEqual(['text-A', 'text-A', 'text-B', 'text-A']);
    expect(app.last().status).toBe('done');
  });

  it('admits only one concurrent paid switch and leaves the free model available to the other chat', async () => {
    const [first, paid, free] = [hosted('First'), hosted('Paid', { keyMask: 'masked' }), router('Free', 'example/model:free')];
    const app = setup([first, paid, free], { dailyUsd: 0.1 }, done(), done());
    app.thread.messages[0].text = 'An example question. '.repeat(600);
    const second = structuredClone(app.thread);
    second.id = 'second-chat';
    app.data.threads.push(second);
    app.access.waits.record(relayTarget(first)!, 'credits', 60_000, true);

    // Keep the winner at credential lookup. Before the fix, the second chat also chose Paid
    // before either one had reserved its share. The gate has no timers or network requests.
    let firstRead!: () => void, secondRead!: () => void, open!: () => void;
    const waiting = new Promise<void>(resolve => { firstRead = resolve; });
    const bothRead = new Promise<void>(resolve => { secondRead = resolve; });
    const gate = new Promise<void>(resolve => { open = resolve; });
    let reads = 0;
    app.access.read = async id => {
      if (id === paid.id) {
        if (++reads === 1) firstRead(); else secondRead();
        await gate;
      }
      return 'test-key';
    };
    const one = app.send();
    await Promise.race([waiting, one.then(() => { throw new Error('First chat finished before reading the paid key.'); })]);
    const two = app.send(second);
    try { await Promise.race([bothRead, two]); } finally { open(); }
    await Promise.all([one, two]);

    expect(app.sent.map(request => request.body.model).sort()).toEqual([free.model, paid.model].sort());
    expect(app.last()).toMatchObject({ status: 'done', relay: [{ from: 'First', to: 'Paid' }] });
    expect(second.messages.at(-1)).toMatchObject({ status: 'done', relay: [{ from: 'First', to: 'Free' }] });
    expect(app.data.relaySpent?.usd).toBeCloseTo(60 * 20e-6 + 12 * 100e-6, 8);
  });

  it('goes straight to the next model while the first one rests, with a note each time', async () => {
    const app = setup([hosted('A'), desk], {}, refused(402), done(), done());
    await app.send();
    await app.ask('Next');
    expect(app.sent.map(item => item.body.model)).toEqual(['text-A', 'small', 'small']);
    expect(app.last().relay).toMatchObject([{ auto: 'credits' }]);
  });

  it('uses the second key of one provider', async () => {
    const app = setup([hosted('Home', { url: 'https://one.example/v1', keyMask: 'm' }), hosted('Work', { url: 'https://one.example/v1', keyMask: 'm' })], { dailyUsd: 1 }, refused(401), done());
    await app.send();
    expect(app.last()).toMatchObject({ status: 'done', provider: 'Work' });
  });

  it('carries the personal instructions a normal request would, and skips failed replies', async () => {
    const app = setup([hosted('A'), desk], {}, refused(402), done());
    app.data.personal = { name: '', about: 'I bake.', reply: 'Be brief.' };
    app.system.text = defaultReplyStyle + '\n\nThe person bakes.';
    app.thread.messages = [{ id: '1', role: 'user', text: 'First' }, { id: '2', role: 'assistant', text: 'Half', status: 'error', error: 'Failed' }, { id: '3', role: 'user', text: 'Again' }];
    await app.send();
    expect(app.sent[1].body.messages).toEqual([{ role: 'system', content: app.system.text }, { role: 'user', content: 'First' }, { role: 'user', content: 'Again' }]);
  });

  it.each([
    ['a file', (thread: Thread) => { thread.messages[0].attachments = [{ id: 'f', name: 'a.txt', kind: 'text', size: 1 } as never]; }],
    ['a project', (thread: Thread) => { thread.projectId = 'p'; }],
    ['a temporary chat', (thread: Thread) => { thread.temporary = true; }],
    ['a saved password', (thread: Thread) => { thread.messages[0].text = 'The password is hunter2'; }],
    ['a web search chat', (thread: Thread) => { thread.options = { webSearch: true }; }],
  ])('never sends %s to another provider', async (_, change) => {
    const app = setup([hosted('A'), desk], {}, refused(402));
    change(app.thread);
    await app.send().catch(() => undefined);
    expect(app.sent.every(item => item.body.model === 'text-A')).toBe(true);
    expect(app.switched).not.toHaveBeenCalled();
  });

  it('keeps a password in the saved memory or instructions with the first provider', async () => {
    const app = setup([hosted('A'), desk], {}, refused(402));
    app.system.text = defaultReplyStyle + '\n\nRemember: the wifi password is hunter2';
    await app.send();
    expect(app.sent).toHaveLength(0);
    expect(app.switched).not.toHaveBeenCalled();
  });

  it('does not switch after Stop, on moderation, or once words have arrived', async () => {
    const cut = setup([hosted('A'), desk], {}, events(packet('Half a')));
    await cut.send();
    expect(cut.sent).toHaveLength(1);
    const flagged = setup([hosted('A'), desk], {}, refused(403));
    await flagged.send();
    expect(flagged.sent).toHaveLength(1);
    const stopped = setup([hosted('A'), desk], {}, refused(429));
    const reply = stopped.send();
    setTimeout(() => stopped.controller.abort(), 50);
    await reply;
    expect(stopped.sent).toHaveLength(1);
    expect(stopped.last().status).toBe('cancelled');
  });

  it('ends an order that changed while a reply was on its way', async () => {
    const app = setup([hosted('A'), desk, hosted('B')], {}, refused(402));
    app.access.read = async () => 'key';
    const real = app.access.waits.record.bind(app.access.waits);
    app.access.waits.record = (...input) => { real(...input); app.data.relay = { ...app.data.relay!, auto: { pcOnly: true } }; };
    await app.send();
    expect(app.sent).toHaveLength(1);
  });
});

it('keeps the order, the log and the amount over a restart, and drops damaged entries', () => {
  const connections = [hosted('A'), desk];
  const good = { at: 5, from: 'A', to: 'Desk', model: 'small', reason: 'rate' };
  const { data } = decodeHistory(JSON.stringify({ ...defaultData(), connections, relay: route(connections, { pcOnly: true }),
    relayLog: [good, { ...good, reason: 'other' }, { ...good, to: 5 }, null], relaySpent: { day: '2026-06-01', usd: 0.4 } }));
  expect(data).toMatchObject({ relay: { auto: { pcOnly: true } }, relayLog: [good], relaySpent: { day: '2026-06-01', usd: 0.4 } });
  const damaged = decodeHistory(JSON.stringify({ ...defaultData(), relayLog: 'x', relaySpent: { day: 'today', usd: -4 } })).data;
  expect([damaged.relayLog, damaged.relaySpent]).toEqual([[], undefined]);
  expect(relayReasonNames).toHaveLength(6);
});
