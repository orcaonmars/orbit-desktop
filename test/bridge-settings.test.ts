import { afterEach, beforeEach, expect, it, vi, type Mock } from 'vitest';
import { DeskClient } from '../src/main/bridge/client';
import { PhoneHost, type HostDeps } from '../src/main/bridge/host';
import { generateKeyPair } from '../src/main/bridge/noise';
import { decodeQr, parseRequest, ProtocolError } from '../src/main/bridge/protocol';
import { defaultBridgeConfig, DeskBridge } from '../src/main/bridge/server';
import { settingsPhoneView, type SettingsPhoneView } from '../src/main/bridge/settings';
import { parseBridgeConfig } from '../src/main/bridge/store';
import { defaultData } from '../src/main/history-codec';
import { SettingsAgent } from '../src/main/settings-agent';
import { savedSettingsAgent } from '../src/settings-agent';
import { presets, type AppData } from '../src/shared';

vi.mock('electron', () => ({ safeStorage: {} }));

let data: AppData, agent: SettingsAgent, bridge: DeskBridge, phone: DeskClient, answer: object, now: number, full: boolean;
let host: PhoneHost;
let persist: () => Promise<void>, changed: Mock<() => void>, asked: Mock<() => Promise<string>>, logged: { event: string }[];

beforeEach(async () => {
  data = defaultData();
  data.connections = [
    { id: 'local', kind: 'lmstudio', name: 'Reader', url: presets.lmstudio.url, model: 'reader-7b' },
    { id: 'paid', kind: 'openai', name: 'Writing', url: presets.openai.url, model: 'gpt-5.5', keyMask: '••••1234' },
    { id: 'other', kind: 'openai', name: 'Unrelated', url: presets.openai.url, model: 'gpt-5-mini', keyMask: '••••5678' },
  ];
  data.activeConnection = 'local';
  data.theme = 'light';
  data.settingsAgent = { on: true, auto: 'off', log: [] };
  now = 1_000_000; full = false; logged = [];
  persist = async () => undefined;
  changed = vi.fn<() => void>();
  asked = vi.fn(async () => JSON.stringify(answer));
  agent = new SettingsAgent({ data: () => data, live: { fullAutonomy: { read: () => full, write: async value => { full = value === true; } } }, applied: () => undefined,
    persist: () => persist(), ask: asked, changed, now: () => now });
  host = new PhoneHost({ name: () => 'Desktop', version: () => '1', allows: () => false, settings: agent } as unknown as HostDeps);
  bridge = new DeskBridge({ identity: generateKeyPair(), host, bind: '127.0.0.1', addresses: () => ['192.168.1.20'], log: entry => logged.push(entry),
    config: { ...defaultBridgeConfig(), enabled: true, approveSettings: true, port: 0 }, save: async () => undefined });
  await bridge.start();
  const offer = decodeQr(bridge.createOffer().qr);
  phone = new DeskClient({ host: '127.0.0.1', port: bridge.port!, deskKey: offer.key, identity: generateKeyPair(), pair: { id: offer.pairing, code: offer.code } });
  await phone.connect();
});
afterEach(async () => { phone?.close(); await bridge?.close(); });

const hello = () => phone.request<Record<string, unknown>>('hello', { protocol: 1 });
const propose = async (...changes: [string, unknown][]) => { answer = { changes: changes.map(([setting, value]) => ({ setting, value })), why: 'You asked' }; await agent.ask('Change it', false); };
const get = async () => (await phone.request<{ proposal?: SettingsPhoneView }>('settings.proposal.get')).proposal;
const decide = (proposal: string, approve: boolean, confirmRisk?: boolean) => phone.request('settings.proposal.decide', { proposal, approve, ...(confirmRisk === undefined ? {} : { confirmRisk }) });
const denied = { code: 'denied' };

it('is off by default, stays off in older files, and turns off at once', async () => {
  expect(defaultBridgeConfig().approveSettings).toBe(false);
  expect(parseBridgeConfig('{"enabled":true,"approveResults":true,"approveSettings":"yes"}').approveSettings).toBe(false);
  expect(parseBridgeConfig('{"approveSettings":true}').approveSettings).toBe(true);
  expect(await hello()).toMatchObject({ settingsApprovals: true });
  await propose(['theme', 'dark']);
  const { id } = (await get())!;
  await bridge.update({ approveSettings: false });
  expect(await hello()).not.toHaveProperty('settingsApprovals');
  await expect(get()).rejects.toMatchObject(denied);
  await expect(decide(id, true)).rejects.toMatchObject(denied);
  expect([data.theme, agent.status().proposal !== undefined]).toEqual(['light', true]);
});

it('advertises settings answers and Fleet starts independently', async () => {
  const start = vi.spyOn(host, 'canStartLead');
  try {
    for (const settings of [false, true]) for (const fleet of [false, true]) {
      start.mockReturnValue(fleet);
      await bridge.update({ approveSettings: settings });
      const view = await hello();
      expect(view.fleetReadPage).toBe(true);
      expect(view.settingsApprovals).toBe(settings ? true : undefined);
      expect(view.fleetLeadStart).toBe(fleet ? true : undefined);
    }
  } finally { start.mockRestore(); }
});

it('takes an exact answer and has no request that asks for a change or edits one', async () => {
  const parse = (input: object) => parseRequest(Buffer.from(JSON.stringify({ id: 1, ...input })));
  expect(parse({ type: 'settings.proposal.decide', proposal: 'p', approve: true, confirmRisk: true })).toEqual({ id: 1, type: 'settings.proposal.decide', proposal: 'p', approve: true, confirmRisk: true });
  for (const input of [{ type: 'settings.proposal.get', words: 'x' }, { type: 'settings.proposal.decide', approve: true }, { type: 'settings.proposal.decide', proposal: 'p' },
    { type: 'settings.proposal.decide', proposal: 'p', approve: 'yes' }, { type: 'settings.proposal.decide', proposal: 'p', approve: true, confirmRisk: 1 },
    { type: 'settings.proposal.decide', proposal: 'p', approve: true, values: { theme: 'dark' } }]) expect(() => parse(input), JSON.stringify(input)).toThrow(ProtocolError);
  await hello();
  for (const type of ['settings.proposal.ask', 'settings.proposal.edit', 'settings.proposal.undo', 'settings.set']) await expect(phone.request(type, { words: 'dark' })).rejects.toThrow();
});

it('shows only what the change needs, and applies it once', async () => {
  await hello();
  expect(await get()).toBeUndefined();
  await propose(['theme', 'dark'], ['relay', ['m1', 'm2']]);
  const view = (await get())!;
  expect(view).toMatchObject({ risk: 'high', why: 'You asked', changes: [{ setting: 'theme', before: 'light', after: 'dark' }, { setting: 'relay', before: null, after: ['local', 'paid'] }],
    models: [{ id: 'local', name: 'Reader', model: 'reader-7b', here: true, paid: false }, { id: 'paid', name: 'Writing', model: 'gpt-5.5', here: false, paid: true }] });
  for (const hidden of ['Unrelated', '1234', 'http', 'keyMask', agent.status().proposal!.id]) expect(JSON.stringify(view)).not.toContain(hidden);
  await expect(decide(view.id, true)).rejects.toMatchObject(denied);
  await expect(decide(view.id, true, false)).rejects.toMatchObject(denied);
  expect(data.theme).toBe('light');
  const results = await Promise.allSettled([decide(view.id, true, true), decide(view.id, true, true)]);
  expect(results.map(item => item.status)).toEqual(['fulfilled', 'rejected']);
  expect([data.theme, data.relay?.order.map(item => item.id)]).toEqual(['dark', ['local', 'paid']]);
  expect(agent.status().log).toMatchObject([{ by: 'phone', changes: [{ setting: 'theme' }, { setting: 'relay' }] }]);
  expect(savedSettingsAgent(structuredClone(data.settingsAgent)).log).toHaveLength(1);
  expect(logged.map(item => item.event)).toContain('approved');
  await agent.undo(agent.status().log[0].id);
  expect([data.theme, data.relay]).toEqual(['light', undefined]);
});

it('declines, and the first answer on either side counts', async () => {
  await hello();
  await propose(['theme', 'dark']);
  changed.mockClear();
  await decide((await get())!.id, false);
  expect(changed).toHaveBeenCalled();
  expect([data.theme, agent.status().outcome, agent.status().log]).toEqual(['light', { kind: 'declined' }, []]);
  await propose(['theme', 'dark']);
  const { id } = (await get())!;
  await agent.decide(agent.status().proposal!.id, false);
  await expect(decide(id, true)).rejects.toMatchObject(denied);
  expect(data.theme).toBe('light');
});

it('refuses an answer to anything other than what the phone showed', async () => {
  await hello();
  await propose(['defaultModel', 'm2']);
  const first = (await get())!;
  // The same saved model now points somewhere else.
  data.connections[1].model = 'gpt-5.5-pro';
  await expect(decide(first.id, true, true)).rejects.toMatchObject(denied);
  expect((await get())!.id).not.toBe(first.id);
  await propose(['theme', 'dark']);
  const second = (await get())!;
  agent.edit(agent.status().proposal!.id, { theme: 'midnight' });
  await expect(decide(second.id, true)).rejects.toMatchObject(denied);
  const third = (await get())!;
  now += 10 * 60_000;
  await expect(decide(third.id, true)).rejects.toMatchObject(denied);
  expect(await get()).toBeUndefined();
  await propose(['theme', 'dark']);
  const fourth = (await get())!;
  data.theme = 'midnight';
  await expect(decide(fourth.id, true)).rejects.toMatchObject(denied);
  expect([data.theme, data.activeConnection]).toEqual(['midnight', 'local']);
});

it('raises the risk when a model starts to cost money while the change waits', async () => {
  data.connections.push({ id: 'second', kind: 'ollama', name: 'Second', url: presets.ollama.url, model: 'coder' });
  await hello();
  await propose(['defaultModel', 'm4']);
  expect(await get()).toMatchObject({ risk: 'medium', models: [{ id: 'local' }, { id: 'second', here: true }] });
  data.connections[3].model = 'coder:cloud';
  const view = (await get())!;
  expect(view).toMatchObject({ risk: 'high', models: [{}, { id: 'second', here: false, paid: true }] });
  await expect(decide(view.id, true)).rejects.toMatchObject(denied);
});

it('never turns on Full autonomy, and may turn it off', async () => {
  await hello();
  await propose(['fullAutonomy', true]);
  const { id } = (await get())!;
  await expect(decide(id, true, true)).rejects.toMatchObject(denied);
  expect(full).toBe(false);
  await decide(id, false);
  full = true;
  await propose(['fullAutonomy', false]);
  await decide((await get())!.id, true);
  expect(full).toBe(false);
});

it('leaves out a value that looks like a key, and takes only a no for it', async () => {
  const key = 'sk-or-v1-' + 'a1b2c3d4'.repeat(4);
  data.personal = { name: '', about: '', reply: 'Use ' + key };
  await hello();
  // Even creating a proposal from a legacy private reply must stop before it leaves the PC.
  await expect(propose(['replyStyle', 'Be brief.'])).rejects.toThrow('Nothing was sent');
  expect(asked).not.toHaveBeenCalled();
  expect(await get()).toBeUndefined();
  // Keep the legacy view test too: any incomplete value can only be declined, not approved remotely.
  const legacy = settingsPhoneView({ id: 'legacy-proposal', risk: 'low', expires: 200,
    changes: [{ setting: 'replyStyle', before: data.personal.reply, after: 'Be brief.' }] }, 'low', [], data.connections);
  expect(legacy.view.changes).toEqual([{ setting: 'replyStyle', after: 'Be brief.' }]);
  expect(legacy.approvable).toBe(false);
  await expect(decide(legacy.view.id, true, true)).rejects.toMatchObject(denied);
  data.personal.reply = 'Be brief.';
  await propose(['defaultModel', 'm2']);
  data.personal.reply = 'Use ' + key;
  data.connections[1].name = key;
  const named = (await get())!;
  expect(named.models).toEqual([{ id: 'local', name: 'Reader', model: 'reader-7b', here: true, paid: false }, { id: 'paid' }]);
  await expect(decide(named.id, true, true)).rejects.toMatchObject(denied);
  await decide(named.id, false);
  expect([data.personal.reply, data.activeConnection]).toEqual(['Use ' + key, 'local']);
});

it.each([
  'password is example982736',
  'hf_' + 'a1b2c3d4'.repeat(3),
  'prefixsk-or-v1-' + 'a1b2c3d4'.repeat(3),
  'https://user:example982736@example.invalid/v1',
  '密钥：example982736',
  'C:\\private\\folder',
  'password is exa\u200bmple982736',
  '[hidden]',
])('omits an incomplete before, after or explanation instead of approving it: %s', value => {
  const before = settingsPhoneView({ id: 'proposal', risk: 'low', expires: 200,
    changes: [{ setting: 'replyStyle', before: value, after: 'Be brief.' }], why: value }, 'low', [], []);
  expect(before.view.changes).toEqual([{ setting: 'replyStyle', after: 'Be brief.' }]);
  expect(before.view).not.toHaveProperty('why');
  expect(before.approvable).toBe(false);
  expect(JSON.stringify(before.view)).not.toContain(value);
  const after = settingsPhoneView({ id: 'other-proposal', risk: 'low', expires: 200,
    changes: [{ setting: 'replyStyle', before: 'Be brief.', after: value }] }, 'low', [], []);
  expect(after.view.changes).toEqual([{ setting: 'replyStyle', before: 'Be brief.' }]);
  expect(after.approvable).toBe(false);
});

it('does not repeat an unsafe model ID independently of an omitted setting value', () => {
  const id = 'hf_' + 'a1b2c3d4'.repeat(3);
  const result = settingsPhoneView({ id: 'proposal', risk: 'high', expires: 200,
    changes: [{ setting: 'defaultModel', before: null, after: id }] }, 'high',
    [{ id, name: 'Reader', model: 'text', provider: 'Local', here: true, paid: false }], []);
  expect(result.view.changes).toEqual([{ setting: 'defaultModel', before: null }]);
  expect(result.view.models).toEqual([]);
  expect(JSON.stringify(result.view)).not.toContain(id);
  expect(result.approvable).toBe(false);
});

it('refuses an old model approval after only its endpoint changes', async () => {
  Object.assign(data.connections[1], { kind: 'custom', url: 'https://first.example/v1' });
  await hello();
  await propose(['defaultModel', 'm2']);
  const first = (await get())!;
  data.connections[1].url = 'https://second.example/v1';
  const second = (await get())!;
  expect(second.models).toEqual(first.models);
  expect(second.changes).toEqual(first.changes);
  expect(JSON.stringify(second)).not.toContain('second.example');
  expect(second.id).not.toBe(first.id);
  await expect(decide(first.id, true, true)).rejects.toMatchObject(denied);
  expect(data.activeConnection).toBe('local');
  await decide(second.id, true, true);
  expect(data.activeConnection).toBe('paid');
});

it.each(['密钥：example982736', 'hf_' + 'a1b2c3d4'.repeat(3), 'https://server.example/v1', 'HTTPS://SERVER.EXAMPLE', 'opaque-example-credential-1234'])(
  'shows only a safe model reference when its current label is private: %s', async label => {
    Object.assign(data.connections[1], { kind: 'custom', url: 'https://server.example/v1' });
    await hello();
    await propose(['defaultModel', 'm2']);
    data.connections[1].name = label;
    const view = (await get())!;
    expect(view.models).toEqual([{ id: 'local', name: 'Reader', model: 'reader-7b', here: true, paid: false }, { id: 'paid' }]);
    expect(JSON.stringify(view)).not.toContain(label);
    await expect(decide(view.id, true, true)).rejects.toMatchObject(denied);
    await decide(view.id, false);
    expect(data.activeConnection).toBe('local');
  },
);

it('also omits a private model identifier even after the proposal was made', async () => {
  await hello();
  await propose(['defaultModel', 'm2']);
  data.connections[1].model = 'hf_' + 'a1b2c3d4'.repeat(3);
  const view = (await get())!;
  expect(view.models).toEqual([{ id: 'local', name: 'Reader', model: 'reader-7b', here: true, paid: false }, { id: 'paid' }]);
  expect(JSON.stringify(view)).not.toContain(data.connections[1].model);
  await expect(decide(view.id, true, true)).rejects.toMatchObject(denied);
  await decide(view.id, false);
  expect(data.activeConnection).toBe('local');
});

it('says that it failed, not that nothing changed, when saving fails', async () => {
  await hello();
  await propose(['theme', 'dark']);
  const { id } = (await get())!;
  persist = async () => { throw new Error('Disk C:\\private is full'); };
  await expect(decide(id, true)).rejects.toMatchObject({ code: 'failed', message: expect.not.stringContaining('private') });
  expect(data.theme).toBe('light');
});

it('checks the owner’s setting again after waiting for another change', async () => {
  await hello();
  await propose(['theme', 'dark']);
  const { id } = (await get())!;
  let release = () => {};
  persist = () => new Promise(done => { release = done; });
  const other = agent.set({ auto: 'low' });
  const waiting = decide(id, true).then(() => 'applied', error => error.code);
  await phone.request('ping');
  await bridge.update({ approveSettings: false });
  persist = async () => undefined;
  release();
  await other;
  expect(await waiting).toBe('denied');
  expect(data.theme).toBe('light');
});

it('tells a phone that a new order is used without asking', async () => {
  await hello();
  const target = ({ id, name, kind, model, url }: AppData['connections'][number]) => ({ id, name, kind, model, url, contextTokens: undefined });
  data.connections[2] = { id: 'other', kind: 'ollama', name: 'Second', url: presets.ollama.url, model: 'small' };
  data.relay = { enabled: true, carry: 'balanced', order: [data.connections[1], data.connections[0]].map(target), auto: { dailyUsd: 5 } };
  await propose(['relay', ['m2', 'm3']]);
  const view = (await get())!;
  // A phone that doesn't know this row can only decline, instead of saying that the PC asks first.
  expect(view.changes).toEqual([{ setting: 'relay', before: ['paid', 'local'], after: ['paid', 'other'] }, { setting: 'relayAuto', before: true, after: true }]);
  // Switching went back to asking while it waited, so the phone showed something else.
  data.relay = { ...data.relay, auto: undefined };
  await expect(decide(view.id, true, true)).rejects.toMatchObject(denied);
  await decide((await get())!.id, false);
});

it('leaves phone access and long cards to the PC', async () => {
  await hello();
  await propose(['driveOnly', ['Notepad']], ['blockedCommands', ['git push *']]);
  const plain = (await get())!;
  expect(plain.changes).toEqual([{ setting: 'driveOnly', before: [], after: ['Notepad'] }, { setting: 'blockedCommands', before: [], after: ['git push *'] }]);
  await decide(plain.id, true);
  expect(data.neverRun?.patterns).toEqual(['git push *']);
  await propose(['blockedCommands', []]);
  await expect(decide((await get())!.id, true, true)).rejects.toMatchObject(denied);
  expect(data.neverRun?.patterns).toEqual(['git push *']);
  // More rows than a phone takes: the last one has no values, so the phone offers only a no.
  await propose(['theme', 'dark'], ['accent', 'tide'], ['readingFont', 'serif'], ['zoom', 1.25], ['noticeSound', 'always'], ['reduceMotion', true], ['showThinking', true], ['vimKeys', true], ['sidebarCollapsed', true], ['codeSize', 15], ['sidebarWidth', 300], ['ownName', 'Sam']);
  const long = (await get())!;
  expect(long.changes).toHaveLength(11);
  expect(long.changes.at(-1)).toEqual({ setting: 'sidebarWidth' });
  await expect(decide(long.id, true, true)).rejects.toMatchObject(denied);
  expect(data.theme).toBe('light');
});
