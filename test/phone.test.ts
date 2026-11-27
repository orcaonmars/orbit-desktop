import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { decodeChatBackup, decodePersona, decodePrompts, encodePersona, encodePrompts, mergeChats, phoneHealth } from '../src/main/phone';

const data = JSON.parse(readFileSync(new URL('./fixtures/phone-formats.json', import.meta.url), 'utf8'));
const packed = (prefix: string, value: object) => prefix + Buffer.from(JSON.stringify(value)).toString('base64url');
it('decodes and encodes the Kotlin prompt fixture byte for byte', () => {
  expect(decodePrompts('Try ' + data.promptCode + ' for your next chat')).toEqual([data.prompt]);
  expect(encodePrompts([data.prompt])).toBe(data.promptCode);
});
it('handles legacy persona prefixes and matches Kotlin Unicode bytes', () => {
  const value = decodePersona(data.personaCode);
  expect(value.starters[0].icon).toBe('idea');
  expect(decodePersona(data.legacyPersonaCode)).toEqual(value);
  expect(encodePersona(value)).toBe(data.personaCode);
});
it('rejects broken and oversized codes and retains one exact duplicate', () => {
  const prefix = 'orbit-prompts:v1:';
  const prompt = { title: 'One', text: 'Example' };
  expect(decodePrompts(packed(prefix, { prompts: [prompt, prompt] }))).toEqual([prompt]);
  for (const text of [prefix + '%%%%', packed(prefix, { prompts: [ { ...prompt, text: 'x'.repeat(4001) } ] }), packed(prefix, { prompts: Array(21).fill(prompt) })]) {
    expect(() => decodePrompts(text)).toThrow();
  }
  expect(() => decodePersona(data.personaCode.replace(':v1:', ':v9:'))).toThrow();
});
it('imports backups without attachments or live state and preserves existing ids', () => {
  const record = structuredClone(data.chatBackup);
  record.conversations[0].messages[1].status = 'STREAMING';
  record.conversations[0].messages[0].attachments[0].localUri = 'file:///untrusted-fixture';
  record.conversations[0].messages.push({ ...record.conversations[0].messages[1], status: 'STAGED' });
  const imported = decodeChatBackup(JSON.stringify(record));
  expect(imported[0].messages.map(item => [item.text, item.status])).toEqual([['text 1', 'done'], ['text 2', 'cancelled']]);
  expect(JSON.stringify(imported)).not.toContain('file://');
  const original = { ...imported[0], title: 'Existing title' };
  expect(mergeChats([original], imported)).toEqual({ threads: [original], added: 0, skipped: 1 });
});
it('refuses unrelated and newer backup objects', () => {
  expect(() => decodeChatBackup('{"format":"other","conversations":[]}')).toThrow();
  expect(() => decodeChatBackup(JSON.stringify({ ...data.chatBackup, version: 99 }))).toThrow();
});
it('limits Phone to the exact read-only status request', async () => {
  const mock: typeof fetch = async (input, options) => {
    expect(String(input)).toBe('http://127.0.0.1:18812/health');
    expect(options?.method).toBe('GET');
    expect(options?.redirect).toBe('error');
    return new Response(JSON.stringify({ status: 'paired', version: '0.4.0', ignored: 'fixture' }));
  };
  expect(await phoneHealth(mock)).toEqual({ status: 'paired', version: '0.4.0' });
});
it('shows unreachable for an invalid Companion response', async () => {
  expect(await phoneHealth(async () => new Response('invalid'))).toEqual({ status: 'unreachable' });
});
