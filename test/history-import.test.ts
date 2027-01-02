import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { readHistoryExport } from '../src/main/history-import';
import { decodeHistory } from '../src/main/history-codec';
import { chatSearch } from '../src/ui/chat-search';
import { contextTurns } from '../src/main/compaction';
import { lastGoal } from '../src/main/continuity';

const bytes = (value: unknown) => Buffer.from(JSON.stringify(value));
const read = (value: unknown, existing: string[] = []) => readHistoryExport(bytes(value), existing, 3000);
function node(parent: string | null, role = 'user', text = 'Where?', extra: object = {}) {
  return { parent, message: { author: { role }, content: { content_type: 'text', parts: [text] }, ...extra } };
}
const sample = {
  conversation_id: 'original', id: 'unused', title: '  Transit\n\t  notes ', create_time: 1, update_time: 2.5,
  mapping: { a: node(null), b: node('a', 'assistant', 'Platform 2') },
};

it('imports only the current path, never instructions, assets, actions, thought or hidden fields', () => {
  const value = { ...sample, current_node: 'reply', system_prompt: 'omit', workspace: 'omit', is_archived: true,
    mapping: {
      root: { parent: null, message: null }, system: node('root', 'system', 'omit'), user: node('system', 'user', '', {
        content: { content_type: 'multimodal_text', parts: ['Where ', { asset_pointer: 'omit' }, 'next?'] },
      }),
      alternate: node('user', 'assistant', 'omit'), thinking: node('user', 'assistant', 'omit', { channel: 'analysis' }),
      hidden: node('thinking', 'assistant', 'omit', { metadata: { is_visually_hidden_from_conversation: true } }),
      setup: node('hidden', 'user', 'omit', { metadata: { is_user_system_message: true } }),
      note: node('setup', 'assistant', 'omit', { metadata: { is_hidden: true } }),
      tool: node('note', 'assistant', 'omit', { recipient: 'tool' }), result: node('tool', 'tool', 'omit'),
      code: node('result', 'assistant', '', { content: { content_type: 'code', parts: ['omit'] } }),
      reply: node('code', 'assistant', '北 → 南', { channel: 'final', recipient: 'all', tool_calls: ['omit'] }),
    } };
  const { chats: [chat], duplicates, skipped } = read([value]);
  expect({ duplicates, skipped }).toEqual({ duplicates: 0, skipped: 0 });
  expect(chat).toMatchObject({ id: 'import-' + createHash('sha256').update('orbit-history:chat:original').digest('hex'),
    title: 'Transit notes', mode: 'chat', updated: 2500, archived: true });
  expect(chat.messages.map(m => [m.role, m.text])).toEqual([['user', 'Where next?'], ['assistant', '北 → 南']]);
  expect(chat.messages.every(m => m.status === 'done' && m.displayOnly && m.inherited)).toBe(true);
  expect(JSON.stringify(chat)).not.toMatch(/omit|original|unused|asset_pointer/);
  const reopened = decodeHistory(JSON.stringify({ threads: [chat] }));
  expect(reopened.problem).toBeUndefined();
  expect(contextTurns(reopened.data.threads[0].messages)).toEqual([]);
  expect(lastGoal(reopened.data.threads[0].messages)).toBe('');
});

it('skips ambiguous or broken paths rather than guessing or combining alternate replies', () => {
  const cycle = { x: node('y'), y: node('x') };
  const skipped = [{ mapping: cycle, current_node: 'x' }, { mapping: { ...sample.mapping, ...cycle } },
    { mapping: { a: node('missing') } }, { mapping: { a: node(null), b: node(null) } }, { ...sample, current_node: 'toString' },
    { ...sample, current_node: {} }, { mapping: { a: node(null, 'tool') } }, { mapping: { a: node(null, 'user', '  ') } }];
  expect(read([...skipped, sample])).toMatchObject({ chats: [{ title: 'Transit notes' }], skipped: skipped.length, duplicates: 0 });
});

it('deduplicates reordered files before or after a local rename and falls back to visible turns without an ID', () => {
  const unnamed = { mapping: sample.mapping };
  const reversed = { title: 'New label', mapping: { b: sample.mapping.b, a: sample.mapping.a } };
  const initial = read([sample, unnamed, reversed, { ...sample, id: 'new', mapping: { a: node(null, 'user', 'Edited') } }]);
  expect(initial.duplicates).toBe(2);
  expect(initial.chats).toHaveLength(2);
  initial.chats[0].title = 'My title';
  expect(read([reversed, sample], initial.chats.map(item => item.id))).toEqual({ chats: [], duplicates: 2, skipped: 0, older: 0 });
  expect(initial.chats[0].title).toBe('My title');
  expect(read([{ mapping: { a: node(null, 'assistant') } }]).chats[0].id).not.toBe(initial.chats[1].id);
});

it('accepts a BOM, quoted separators, escaped quotes and non-ASCII text, using visible time but no future date', () => {
  const text = '}} \\ " [ ,  \n{ 👋';
  const file = [{ title: '', update_time: 5, mapping: { a: node(null, 'user', text, { create_time: 2.125 }) } }, sample];
  const result = readHistoryExport(Buffer.from('\ufeff\n' + JSON.stringify(file, null, 2)), [], 3000);
  expect(result.chats[1]).toMatchObject({ title: 'Imported chat', updated: 2125, messages: [{ text }] });
  expect(read([])).toEqual({ chats: [], duplicates: 0, skipped: 0, older: 0 });
});

it('masks apparent private fields in titles and turns and never treats markup as an operation', () => {
  const address = ['demo', 'example.test'].join('@');
  const literal = '<button>Open</button>';
  const file = [{ title: address, mapping: { a: node(null, 'user', 'password: sample ' + address),
    b: node('a', 'assistant', literal, { metadata: { attachments: ['other'] } }) } }];
  const { chats: [chat] } = read(file);
  expect(chat.title).toBe('[hidden]');
  expect(chat.messages[0].text).toBe('password: [hidden] [hidden]');
  expect(chat.messages[1].text).toBe(literal);
  expect(chat.messages[1].attachments).toBeUndefined();
});

it('rejects a damaged, non-UTF-8 or ambiguous file without leaking its text or returning a partial batch', () => {
  for (const input of ['', 'missing', '{}', '[{},]', '[{} {}]', '[] []', '[{"x":1,"\\u0078":2}]', '[{"a":true},null]',
    JSON.stringify([sample]) + ' private-fragment', '[{"private-fragment":', '[{"mapping":{"a":{"message":{}}}]']) {
    expect(() => readHistoryExport(Buffer.from(input), [])).toThrow(/^Pagoda can’t read chats .*conversations\.json\.$/);
  }
  const invalid = Buffer.concat([Buffer.from('[{"a":"'), Buffer.of(255), Buffer.from('"}]')]);
  expect(() => readHistoryExport(invalid, [])).toThrow('can’t read chats');
  expect(() => read([{ ...sample, title: '\ud800' }])).toThrow('can’t read chats');
});

it('leaves out only the chats that are over a limit, and never parses one with huge metadata', () => {
  const good = JSON.stringify(sample), long = 'x'.repeat(256_001);
  const many = Array.from({ length: 10_001 }, (_, i) => [String(i), node(i ? String(i - 1) : null, 'user', 'Hi')]);
  const wide = Array.from({ length: 10 }, (_, i) => [String(i), node(i ? String(i - 1) : null, 'user', 'x'.repeat(250_000))]);
  for (const big of ['{"other":' + '['.repeat(65) + '0' + ']'.repeat(65) + '}', JSON.stringify({ other: 'x'.repeat(16_000_000) }),
    JSON.stringify({ other: new Array(500_001).fill(0) }), JSON.stringify({ mapping: { a: node(null, 'user', long) } }),
    JSON.stringify({ mapping: Object.fromEntries(many), current_node: '10000' }), JSON.stringify({ mapping: Object.fromEntries(wide), current_node: '9' })]) {
    const { chats, older, skipped } = readHistoryExport(Buffer.from(`[${big},${good}]`), []);
    expect([chats.map(chat => chat.title), older, skipped]).toEqual([['Transit notes'], 1, 0]);
  }
  // A long version that isn't shown doesn't count, and a cut-off file is still refused.
  expect(read([{ ...sample, current_node: 'b', mapping: { ...sample.mapping, c: node('a', 'assistant', long) } }])).toMatchObject({ chats: [{}], older: 0 });
  expect(() => readHistoryExport(Buffer.from('[{"other":' + '['.repeat(65)), [])).toThrow('can’t read chats');
});

it('keeps the newest 5,000 chats, and a second import adds the rest', () => {
  const all = Array.from({ length: 5002 }, (_, i) => ({ ...sample, conversation_id: 'c' + i, title: 'T' + i, create_time: 0, update_time: (i + 0.5) / 1000 }));
  const again = (ids: string[]) => readHistoryExport(bytes(all), ids, 10_000);
  const first = again([]);
  expect([first.chats.length, first.older, first.chats[0].title, first.chats.at(-1)!.title]).toEqual([5000, 2, 'T5001', 'T2']);
  const second = again(first.chats.map(chat => chat.id));
  expect([second.chats.map(chat => chat.title), second.duplicates, second.older]).toEqual([['T1', 'T0'], 5000, 0]);
});

// Written by hand in the layout of Claude's export. Nothing here comes from a real person.
const later = Date.UTC(2026, 0, 1);
const readClaude = (value: unknown, existing: string[] = []) => readHistoryExport(bytes(value), existing, later);
const said = (uuid: string, sender: string, text: string, extra: object = {}) => ({ uuid, sender, text,
  content: [{ type: 'text', text, citations: [] }], created_at: '2025-03-01T10:00:00.123456Z', attachments: [], files: [], ...extra });
const claude = (uuid: string, name: string, chat_messages: object[], extra: object = {}) => ({ uuid, name, summary: 'omit',
  created_at: '2025-03-01T09:00:00Z', updated_at: '2025-03-02T10:00:00.5Z', account: { uuid: 'omit' }, chat_messages, ...extra });

it('imports shown text from a Claude export and leaves thinking, tools and files behind', () => {
  const value = [claude('garden', 'Tulip bulbs', [
    said('a', 'human', 'When do I plant tulips?', { attachments: [{ file_name: 'omit', extracted_content: 'omit'.repeat(600_000) }] }),
    said('b', 'assistant', 'omit', { content: [{ type: 'thinking', thinking: 'omit' }, { type: 'text', text: 'Let me look.' },
      { type: 'tool_use', name: 'omit', input: {} }, { type: 'tool_result', content: [{ type: 'text', text: 'omit' }] },
      { type: 'text', text: 'Plant them in **autumn** \ud83c.' }] })])];
  const result = readClaude(value);
  const [chat] = result.chats;
  // The phone gives the same chat the same key, see ClaudeExportTest in Pagoda for Android.
  expect(chat).toMatchObject({ id: 'import-' + createHash('sha256').update('orbit-history:Claude:garden').digest('hex'),
    title: 'Tulip bulbs', updated: Date.UTC(2025, 2, 2, 10, 0, 0, 500) });
  expect(chat.id.slice(7, 15)).toBe('7ec9f266');
  expect(chat.messages.map(m => [m.role, m.text])).toEqual([['user', 'When do I plant tulips?'],
    ['assistant', 'Let me look.\n\nPlant them in **autumn** \ufffd.']]);
  expect(JSON.stringify(chat)).not.toContain('omit');
  expect(contextTurns(chat.messages)).toEqual([]);
  expect(readClaude(value, [chat.id])).toMatchObject({ chats: [], duplicates: 1 });
  expect(chatSearch(result.chats, 'AUTUMN')).toMatchObject([{ id: chat.id, messageId: chat.messages[1].id }]);
});

it('keeps one version of an edited Claude question, the order of older exports, and first words as a missing name', () => {
  const root = { parent_message_uuid: '00000000-0000-4000-8000-000000000000' };
  const messages = [said('a', 'human', 'First wording', root), said('b', 'assistant', 'First answer', { parent_message_uuid: 'a' }),
    said('c', 'human', 'Second wording', root), said('d', 'assistant', 'Second answer', { parent_message_uuid: 'c' })];
  const texts = (value: object) => readClaude([value]).chats[0]?.messages.map(m => m.text);
  expect(texts(claude('x', 'Edited', messages))).toEqual(['Second wording', 'Second answer']);
  expect(texts(claude('x', 'Edited', messages, { current_leaf_message_uuid: 'b' }))).toEqual(['First wording', 'First answer']);
  const old = claude('y', '', [said('a', 'human', '\n Which soil?\nMore', { content: [] }), said('b', 'assistant', 'Loose soil.', { content: null })]);
  expect(texts(old)).toEqual(['Which soil?\nMore', 'Loose soil.']);
  expect(readClaude([old]).chats[0].title).toBe('Which soil?');
  const rootless = claude('r', 'Rootless', [said('a', 'human', 'First wording'), said('b', 'assistant', 'First answer', { parent_message_uuid: 'a' }),
    said('c', 'human', 'Second wording'), said('d', 'assistant', 'Second answer', { parent_message_uuid: 'c' })]);
  expect(readClaude([rootless]).chats[0].messages.map(turn => turn.text)).toEqual(['Second wording', 'Second answer']);
  const tooLong = claude('big', 'Big', [said('a', 'human', 'x'.repeat(256_001))]);
  expect(readClaude([tooLong, rootless])).toMatchObject({ chats: [{ title: 'Rootless' }], older: 1, skipped: 0 });
  const loop = claude('l', 'Loop', [said('a', 'human', '1', { parent_message_uuid: 'b' }), said('b', 'assistant', '2', { parent_message_uuid: 'a' }),
    said('c', 'assistant', '3', { parent_message_uuid: 'a' })]);
  expect(readClaude([loop, claude('e', 'Empty', []), old])).toMatchObject({ chats: [{}], skipped: 2 });
});

it('keeps the newest chats when an export holds more text than fits', () => {
  const filler = 'words '.repeat(33_333);
  const file = Array.from({ length: 60 }, (_, i) => claude('chat' + i, 'Day ' + i, [said('a', 'human', filler + ' note' + i + ' end')],
    { updated_at: new Date(Date.UTC(2025, 3, 1 + i)).toISOString() }));
  const { chats, older } = readClaude(file);
  expect([chats.length, older]).toEqual([49, 11]);
  expect(chats.map(chat => chat.title)).toEqual(Array.from({ length: 49 }, (_, i) => 'Day ' + (59 - i)));
  expect(chatSearch(chats, 'note47').map(match => match.title)).toEqual(['Day 47']);
});
