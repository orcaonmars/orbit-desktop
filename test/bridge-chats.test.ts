import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { ChatSync, mergeMessages } from '../src/main/bridge/chats';
import { DeskClient } from '../src/main/bridge/client';
import { PhoneHost } from '../src/main/bridge/host';
import { generateKeyPair } from '../src/main/bridge/noise';
import { chatSyncLimits, decodeQr, parseRequest, type ChatPutResult, type ChatSummary, type ChatView } from '../src/main/bridge/protocol';
import { DeskBridge, defaultBridgeConfig, type BridgeConfig } from '../src/main/bridge/server';
import { parseBridgeConfig } from '../src/main/bridge/store';
import { decodeHistory } from '../src/main/history-codec';
import { branchSession } from '../src/main/session-branch';
import { forkChat } from '../src/preferences';
import type { Message, Thread } from '../src/shared';
import { activePath, fromLinear, siblingsOf, switchSibling, treeOf } from '../src/tree';

const turn = (id: string, role: Message['role'], text: string, more: Partial<Message> = {}): Message => ({ id, role, text, status: 'done', ...more });
function chat(id: string, messages: Message[], more: Partial<Thread> = {}): Thread {
  const tree = fromLinear(messages);
  return { id, title: 'Garden plan', mode: 'chat', updated: 100, ...tree, messages: activePath(tree), ...more };
}
const talk = () => [turn('u1', 'user', 'When do I plant beans?'), turn('a1', 'assistant', 'After the last frost.', { model: 'gemma3' })];
const said = (thread: Thread) => thread.messages.map(message => message.id);

function desk(threads: Thread[]) {
  const busy = new Set<string>(), shown: string[] = [];
  let saves = 0, fail = false;
  const sync = new ChatSync({
    threads: () => threads, busy: thread => busy.has(thread.id), now: () => 500,
    add: thread => { threads.unshift(thread); }, drop: thread => { threads.splice(threads.indexOf(thread), 1); },
    save: async () => { if (fail) throw new Error('Disk full'); saves++; }, changed: thread => { shown.push(thread.id); },
  });
  return { threads, sync, busy, shown, get saves() { return saves; }, set fail(value: boolean) { fail = value; } };
}

describe('what a phone may see', () => {
  it('lists nothing until the owner chooses a chat, and only ordinary saved chats can be chosen', async () => {
    const pc = desk([chat('garden', talk()), chat('secret', talk(), { temporary: true }), chat('task', talk(), { mode: 'plan' }),
      chat('folder', talk(), { workspace: '/work' })]);
    expect(pc.sync.list()).toEqual([]);
    expect(pc.sync.choices().map(item => item.id)).toEqual(['garden']);
    for (const id of ['secret', 'task', 'folder', 'missing']) await expect(pc.sync.choose(id, true)).rejects.toThrow('Only saved chats');
    await pc.sync.choose('garden', true);
    expect(pc.sync.list()).toMatchObject([{ title: 'Garden plan', count: 2 }]);
    await pc.sync.choose('garden', false);
    expect(pc.sync.list()).toEqual([]);
    expect(() => pc.sync.get('garden')).toThrow('not synced');
  });

  it('stops listing a chat that became a task', async () => {
    const pc = desk([chat('garden', talk(), { phoneSync: true })]);
    pc.threads[0].mode = 'plan';
    expect(pc.sync.list()).toEqual([]);
    await expect(pc.sync.put({ chat: 'garden', title: 'x', messages: [], base: '0'.repeat(32) })).rejects.toMatchObject({ code: 'not-found' });
  });

  it('sends words only: no files, tools, thinking, notes, comparisons or unfinished replies', () => {
    const file = { id: 'f', kind: 'image' as const, name: 'bed.png', size: 3, mime: 'image/png' };
    const pc = desk([chat('garden', [turn('u1', 'user', 'Look', { attachments: [file] }),
      turn('t1', 'tool', 'C:\\Users\\someone\\notes'), turn('n1', 'assistant', 'Summary', { notice: 'summary' }),
      turn('c1', 'assistant', 'Other model', { displayOnly: true }),
      turn('a1', 'assistant', 'Nice bed.', { thinking: 'private thoughts', model: 'gemma3' }),
      turn('u2', 'user', 'My key is sk-abcdefghijklmnop'), turn('a2', 'assistant', 'Hal', { status: 'cancelled' }),
      turn('u3', 'user', 'Again'), turn('a3', 'assistant', 'Stil', { status: 'streaming' })], { phoneSync: true, systemPrompt: 'Be brief' })]);
    const view = pc.sync.get('garden');
    expect(view.messages).toEqual([
      { id: 'u1', role: 'user', text: 'Look\n\n[file: bed.png]' },
      { id: 'a1', role: 'assistant', text: 'Nice bed.', model: 'gemma3' },
      { id: 'u2', role: 'user', text: 'My key is [hidden]', hidden: true },
      { id: 'a2', role: 'assistant', text: 'Hal', stopped: true },
      { id: 'u3', role: 'user', text: 'Again' },
    ]);
    expect(JSON.stringify(view)).not.toMatch(/private thoughts|someone|Be brief|Other model|Stil/);
  });

  it('never copies the choice to a fork or a branch, and keeps it across a restart', async () => {
    const thread = chat('garden', talk(), { phoneSync: true });
    expect(forkChat(thread, 'copy', 1).phoneSync).toBeUndefined();
    expect((await branchSession(thread, 'copy', '', 1, () => true)).phoneSync).toBeUndefined();
    expect(decodeHistory(JSON.stringify({ threads: [thread] })).data.threads[0].phoneSync).toBe(true);
  });
});

describe('taking a version from the phone', () => {
  const put = (pc: ReturnType<typeof desk>, messages: ChatView['messages'], title = 'Garden plan') =>
    pc.sync.put({ chat: 'garden', base: pc.sync.get('garden').revision, title, messages });
  const known = [{ id: 'u1', role: 'user' as const, text: 'When do I plant beans?' }, { id: 'a1', role: 'assistant' as const, text: 'After the last frost.' }];

  it('adds what the phone added, and renames', async () => {
    const pc = desk([chat('garden', talk(), { phoneSync: true })]);
    const result = await put(pc, [...known, { id: 'u2', role: 'user', text: 'And peas?' }, { id: 'a2', role: 'assistant', text: 'Earlier.', model: 'claude', stopped: true }], 'Beans and peas');
    expect(said(pc.threads[0])).toEqual(['u1', 'a1', 'u2', 'a2']);
    expect(pc.threads[0].messages[3]).toMatchObject({ model: 'claude', status: 'cancelled' });
    expect(pc.threads[0]).toMatchObject({ title: 'Beans and peas', updated: 500 });
    expect(result).toEqual({ revision: pc.sync.get('garden').revision });
    expect(pc.shown).toEqual(['garden']);
  });

  it('saves nothing when the PC changed since the phone looked', async () => {
    const pc = desk([chat('garden', talk(), { phoneSync: true })]);
    const { revision } = pc.sync.get('garden');
    await put(pc, [...known, { id: 'u2', role: 'user', text: 'From one phone' }]);
    const again = await pc.sync.put({ chat: 'garden', base: revision, title: 'Late', messages: known });
    expect(again).toEqual({ conflict: true, revision: pc.sync.get('garden').revision });
    expect(said(pc.threads[0])).toEqual(['u1', 'a1', 'u2']);
    expect(pc.saves).toBe(1);
  });

  it('rejects a stale correction to the same message id and exposes the current title and words for recovery', async () => {
    const pc = desk([chat('garden', talk(), { phoneSync: true })]);
    const base = pc.sync.get('garden').revision;
    const balcony = [known[0], { ...known[1], text: 'In June.' }];
    const { revision } = await put(pc, balcony, 'Balcony');
    const late = await pc.sync.put({
      chat: 'garden', base, title: 'Terrace', messages: [known[0], { ...known[1], text: 'In April.' }],
    });
    expect(late).toEqual({ conflict: true, revision });
    expect(pc.sync.get('garden')).toMatchObject({ title: 'Balcony', messages: balcony, revision });
    expect(pc.saves).toBe(1);
    expect(pc.shown).toEqual(['garden']);

    const next = [...balcony, { id: 'u2', role: 'user' as const, text: 'And peas?' }];
    const retry = await pc.sync.put({ chat: 'garden', base: revision, title: 'Balcony', messages: next });
    expect(retry.conflict).toBeUndefined();
    expect(pc.sync.get('garden')).toMatchObject({ messages: next });
    expect(pc.sync.list().map(chat => chat.id)).toEqual(['garden']);
  });

  it('builds two phones on one version in turn, never on top of each other', async () => {
    const pc = desk([chat('garden', talk(), { phoneSync: true })]);
    const base = pc.sync.get('garden').revision;
    const [first, second] = await Promise.all(['x', 'y'].map(id => pc.sync.put({ chat: 'garden', base, title: 'Garden plan', messages: [...known, { id, role: 'user', text: id }] })));
    expect(first.conflict).toBeUndefined();
    expect(second.conflict).toBe(true);
    expect(said(pc.threads[0])).toEqual(['u1', 'a1', 'x']);
  });

  it('keeps the PC version behind the arrows when the phone went another way', async () => {
    const pc = desk([chat('garden', talk(), { phoneSync: true })]);
    await put(pc, [known[0], { id: 'b1', role: 'assistant', text: 'In May.' }]);
    const thread = pc.threads[0];
    expect(said(thread)).toEqual(['u1', 'b1']);
    expect(siblingsOf(treeOf(thread), 'b1')).toEqual(['a1', 'b1']);
    expect(activePath(switchSibling(treeOf(thread), 'b1', -1)).map(message => message.id)).toEqual(['u1', 'a1']);
    // The phone goes back to the first version, which the PC still has.
    await put(pc, known);
    expect(said(thread)).toEqual(['u1', 'a1']);
  });

  it('ends where the phone ended, without deleting the rest', async () => {
    const pc = desk([chat('garden', talk(), { phoneSync: true })]);
    await put(pc, [known[0]]);
    expect(said(pc.threads[0])).toEqual(['u1']);
    expect(pc.threads[0].nodes).toHaveProperty('a1');
    await put(pc, known);
    expect(said(pc.threads[0])).toEqual(['u1', 'a1']);
  });

  it('keeps files, hidden keys, tool results and notes the phone never got', async () => {
    const file = { id: 'f', kind: 'image' as const, name: 'bed.png', size: 3, mime: 'image/png' };
    const pc = desk([chat('garden', [turn('u1', 'user', 'password: hunter22', { attachments: [file] }), turn('t1', 'tool', 'Result'),
      turn('a1', 'assistant', 'Ok'), turn('c1', 'assistant', 'Other', { displayOnly: true })], { phoneSync: true })]);
    await put(pc, [...pc.sync.get('garden').messages, { id: 'u2', role: 'user', text: 'Next' }]);
    expect(said(pc.threads[0])).toEqual(['u1', 't1', 'a1', 'c1', 'u2']);
    expect(pc.threads[0].messages[0]).toMatchObject({ text: 'password: hunter22', attachments: [file] });
    // The phone’s own text, before anything was hidden, is no change either.
    await put(pc, [{ id: 'u1', role: 'user', text: 'password: hunter22\n\n[file: bed.png]' }, { id: 'a1', role: 'assistant', text: 'Ok, longer' }, { id: 'u2', role: 'user', text: 'Next' }]);
    expect(pc.threads[0].messages[0]).toMatchObject({ text: 'password: hunter22', attachments: [file] });
    expect(pc.threads[0].messages[2].text).toBe('Ok, longer');
    expect(said(pc.threads[0])).toEqual(['u1', 't1', 'a1', 'c1', 'u2']);
  });

  it('refuses a message that changed sides or sits elsewhere in the chat', () => {
    const thread = chat('garden', [...talk(), turn('u2', 'user', 'And peas?')]);
    expect(() => mergeMessages(thread, [{ id: 'u1', role: 'assistant', text: 'When do I plant beans?' }])).toThrow('does not fit');
    expect(() => mergeMessages(thread, [{ id: 'new', role: 'user', text: 'Hi' }, { id: 'a1', role: 'assistant', text: 'After the last frost.' }])).toThrow('does not fit');
    expect(said(thread)).toEqual(['u1', 'a1', 'u2']);
  });

  it('waits while a reply runs, and puts everything back when saving fails', async () => {
    const pc = desk([chat('garden', talk(), { phoneSync: true })]);
    pc.busy.add('garden');
    await expect(put(pc, known)).rejects.toMatchObject({ code: 'busy' });
    pc.busy.clear();
    pc.fail = true;
    const before = structuredClone(pc.threads[0]);
    await expect(put(pc, [...known, { id: 'u2', role: 'user', text: 'And peas?' }], 'Other')).rejects.toThrow('Disk full');
    expect(pc.threads[0]).toEqual(before);
    await expect(pc.sync.put({ chat: 'new', title: 'New', messages: known })).rejects.toThrow('Disk full');
    expect(pc.threads).toHaveLength(1);
  });

  it('creates a chat the phone chose, once, up to the limit', async () => {
    const pc = desk([]);
    await pc.sync.put({ chat: 'p', title: 'From the phone', messages: known });
    expect(pc.threads).toMatchObject([{ title: 'From the phone', mode: 'chat', id: 'p', phoneSync: true }]);
    expect(await pc.sync.put({ chat: 'p', title: 'Twice', messages: known })).toMatchObject({ conflict: true });
    expect(pc.threads).toHaveLength(1);
    for (let index = 1; index < chatSyncLimits.chats; index++) await pc.sync.put({ chat: 'p' + index, title: 'More', messages: known });
    await expect(pc.sync.put({ chat: 'last', title: 'Too many', messages: known })).rejects.toMatchObject({ code: 'denied' });
    pc.threads.push(chat('one-more', talk()));
    await expect(pc.sync.choose('one-more', true)).rejects.toThrow('at most 50');
  });

  it('never copies or replaces a PC chat that is not chosen', async () => {
    const pc = desk([chat('garden', talk()), chat('secret', talk(), { temporary: true }), chat('task', talk(), { mode: 'plan', phoneSync: true })]);
    const before = structuredClone(pc.threads);
    for (const id of ['garden', 'secret', 'task']) {
      await expect(pc.sync.put({ chat: id, title: 'Mine now', messages: known })).rejects.toMatchObject({ code: 'denied' });
    }
    expect(pc.threads).toEqual(before);
    // Choosing it again continues the same chat.
    await pc.sync.choose('garden', true);
    await put(pc, [...known, { id: 'u2', role: 'user', text: 'And peas?' }]);
    expect(pc.threads).toHaveLength(3);
    expect(said(pc.threads[0])).toEqual(['u1', 'a1', 'u2']);
  });

  it('keeps a chat that grew too long on the PC', async () => {
    const pc = desk([chat('garden', talk(), { phoneSync: true }), chat('long', [turn('u1', 'user', 'x'.repeat(chatSyncLimits.text + 1))])]);
    await expect(pc.sync.choose('long', true)).rejects.toThrow('too long');
    pc.threads[1].phoneSync = true;
    expect(pc.sync.list().map(item => item.id)).toEqual(['garden']);
    expect(() => pc.sync.get('long')).toThrow('too long');
    expect(pc.sync.choices()[1]).toMatchObject({ synced: true, tooLong: true });
  });

  it('marks only a synced chat as too long, and syncs one right at the limits', async () => {
    const pc = desk([chat('long', [turn('u1', 'user', 'x'.repeat(chatSyncLimits.text + 1))]), chat('edge', [turn('u1', 'user', 'x'.repeat(chatSyncLimits.text))])]);
    expect(pc.sync.choices()[0]).not.toHaveProperty('tooLong');
    await pc.sync.choose('edge', true);
    expect(pc.sync.get('edge').messages[0].text).toHaveLength(chatSyncLimits.text);
    const many = Array.from({ length: chatSyncLimits.messages }, (_, index) => turn('m' + index, index % 2 ? 'assistant' : 'user', 'ok'));
    const full = desk([chat('full', many), chat('over', [...many, turn('m-last', 'user', 'one more')])]);
    await full.sync.choose('full', true);
    await expect(full.sync.choose('over', true)).rejects.toThrow('too long');
  });
});

describe('requests', () => {
  const parse = (value: object) => parseRequest(Buffer.from(JSON.stringify({ id: 1, ...value })));
  const good = { type: 'chats.put', chat: 'garden', title: 'Garden', messages: [{ id: 'u1', role: 'user', text: 'Hi' }] };
  it('accepts one well-formed chat and drops fields it does not know in a message', () => {
    expect(parse(good)).toEqual({ id: 1, ...good });
    expect(parse({ ...good, messages: [{ ...good.messages[0], attachments: [1], status: 'streaming' }] })).toEqual({ id: 1, ...good });
    expect(parse({ ...good, title: 'Two\nlines' })).toMatchObject({ title: 'Two lines' });
  });
  it.each([
    [{ ...good, chat: '../x' }], [{ ...good, base: 'newest' }], [{ ...good, title: ' ' }], [{ ...good, title: 'x'.repeat(101) }],
    [{ ...good, workspace: 'C:\\' }], [{ ...good, messages: {} }], [{ ...good, messages: [good.messages[0], good.messages[0]] }],
    [{ ...good, messages: [{ id: 'u1', role: 'tool', text: 'Hi' }] }], [{ ...good, messages: [{ id: 'u1', role: 'user', text: '' }] }],
    [{ ...good, messages: [{ id: '__proto__', role: 'user', text: 'Hi' }] }], [{ ...good, messages: [{ id: 'u1', role: 'user', text: 'Hi', stopped: 'yes' }] }],
    [{ ...good, messages: Array.from({ length: 2001 }, (_, index) => ({ id: 'm' + index, role: 'user', text: 'Hi' })) }],
  ])('refuses %j', value => expect(() => parse(value)).toThrow());
});

/** The Android tests read the same file, so both apps agree on the exact messages. */
it('matches the example both apps are tested with', async () => {
  const example = JSON.parse(readFileSync(new URL('./fixtures/chat-sync-v1.json', import.meta.url), 'utf8')) as
    { thread: Message[]; list: ChatSummary[]; chat: ChatView; put: Parameters<ChatSync['put']>[0]; saved: ChatPutResult; after: ChatView };
  const pc = desk([chat(example.chat.id, example.thread, { phoneSync: true })]);
  expect(pc.sync.list()).toEqual(example.list);
  expect(pc.sync.get(example.chat.id)).toEqual(example.chat);
  expect(await pc.sync.put(example.put)).toEqual(example.saved);
  expect(pc.sync.get(example.chat.id)).toEqual(example.after);
});

describe('over the encrypted link', () => {
  const open: { close(): unknown }[] = [];
  afterEach(async () => { for (const item of open.splice(0).reverse()) await item.close(); });

  async function linked(config: Partial<BridgeConfig> = {}) {
    const pc = desk([chat('garden', talk(), { phoneSync: true }), chat('private', [turn('p1', 'user', 'Nobody sees this')])]);
    const host = new PhoneHost({ name: () => 'PC', version: () => '1', threads: () => pc.threads, busy: () => false, allows: () => false,
      create: async () => { throw new Error(); }, send: async () => {}, act: async () => {}, decide: async () => {}, stop: () => {}, publish: () => {}, chats: pc.sync });
    const identity = generateKeyPair();
    const bridge = new DeskBridge({ identity, host, bind: '127.0.0.1', save: async () => {},
      config: { ...defaultBridgeConfig(), enabled: true, port: 0, ...config } });
    open.push(bridge);
    await bridge.start();
    async function phone() {
      const offer = decodeQr(bridge.createOffer().qr);
      const client = new DeskClient({ host: '127.0.0.1', port: bridge.port!, deskKey: offer.key, identity: generateKeyPair(), pair: { id: offer.pairing, code: offer.code } });
      open.push(client);
      await client.connect();
      return { client, hello: await client.request<Record<string, unknown>>('hello', { protocol: 1 }) };
    }
    return { pc, bridge, phone };
  }

  it('is off by default, in new and old settings files', async () => {
    expect(defaultBridgeConfig().chatSync).toBe(false);
    expect(parseBridgeConfig('{"enabled":true,"chatSync":"yes"}').chatSync).toBe(false);
    const { phone, pc, bridge } = await linked();
    const { client, hello } = await phone();
    expect(hello.chatSync).toBe(true);
    const good = { chat: 'new', title: 'Hi', messages: [{ id: 'u1', role: 'user', text: 'Hi' }] };
    for (const [type, fields] of [['chats.follow', {}], ['chats.get', { chat: 'garden' }], ['chats.put', good]] as const) {
      await expect(client.request(type, fields)).rejects.toMatchObject({ code: 'denied' });
    }
    pc.threads[0].title = 'Changed';
    bridge.chatsChanged();
    await new Promise(done => setTimeout(done, 400));
    expect(client.events).toEqual([]);
    expect(pc.threads).toHaveLength(2);
  });

  it('sends a phone only chosen chats, tells it about changes, and stops when the owner turns it off', async () => {
    const { phone, pc, bridge } = await linked({ chatSync: true });
    const { client } = await phone();
    const quiet = (await phone()).client;
    const { chats } = await client.request<{ chats: ChatSummary[] }>('chats.follow');
    expect(chats.map(item => item.id)).toEqual(['garden']);
    await expect(client.request('chats.get', { chat: 'private' })).rejects.toMatchObject({ code: 'not-found' });

    bridge.chatsChanged(); // Another save, with nothing new in a synced chat.
    await new Promise(done => setTimeout(done, 400));
    expect(client.events).toEqual([]);

    const view = await client.request<ChatView>('chats.get', { chat: 'garden' });
    const other = (await phone()).client;
    await other.request('chats.follow');
    const saved = await client.request<ChatPutResult>('chats.put', { chat: 'garden', base: view.revision, title: view.title,
      messages: [...view.messages, { id: 'u2', role: 'user', text: 'From the phone' }] });
    const event = await other.waitFor(item => item.event === 'chats') as { chats: ChatSummary[] };
    expect(event.chats[0]).toMatchObject({ id: 'garden', revision: saved.revision, count: 3 });

    await bridge.update({ chatSync: false });
    await client.waitFor(item => item.event === 'chats' && item.off === true);
    await expect(client.request('chats.get', { chat: 'garden' })).rejects.toMatchObject({ code: 'denied' });
    expect(quiet.events).toEqual([]);
    expect(pc.threads[1].messages).toHaveLength(1);
  });
});
