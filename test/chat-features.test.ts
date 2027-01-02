import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, vi } from 'vitest';
import { chatFileName, chatMarkdown, chatJson } from '../src/chat-export';
import { defaultData, Storage } from '../src/main/storage';
import { defaultReplyStyle, systemPrompt } from '../src/main/system-prompt';
import { decodeChatBackup, encodeChatCode } from '../src/main/phone';
import { chatSearch } from '../src/ui/chat-search';
import type { Attachment, Thread } from '../src/shared';

vi.mock('electron', () => ({ safeStorage: undefined }));

const file: Attachment = { id: 'fixture', name: 'notes.pdf', kind: 'pdf', mime: 'application/pdf', size: 32, pages: 2 };
const chat: Thread = { id: 'chat', title: 'Field notes', mode: 'chat', updated: 42, messages: [
  { id: 'prompt', role: 'user', text: 'Find the otters.', attachments: [file] },
  { id: 'answer', role: 'assistant', text: 'A reply with code.\n' + String.fromCharCode(96).repeat(3) + 'text\nExample.\n'
    + String.fromCharCode(96).repeat(3), thinking: 'Private reasoning' },
] };

it('assembles system prompt sections in order and excludes memory from temporary chat', () => {
  const options = { persona: 'Persona instructions', personal: { name: 'Sam', about: 'About Sam', reply: 'Use short answers' },
    useMemory: true, memory: [{ id: 'memory', text: 'Remembered detail', created: 1 }],
    instructions: 'Project instructions', files: [{ file, text: 'Extracted content' }], thread: 'Chat instructions' };
  const result = systemPrompt(options);
  expect(result.split('\n\n')).toEqual([defaultReplyStyle, 'Persona instructions', 'About Sam', 'Use short answers',
    'Memory:\n- Remembered detail', 'Project instructions', '<file name="notes.pdf" pages="2">\nExtracted content\n</file>',
    'Chat instructions']);
  expect(systemPrompt({ ...options, temporary: true })).not.toContain('Remembered detail');
  expect(systemPrompt({ ...options, useMemory: false })).not.toContain('Remembered detail');
});

it('writes no temporary chats, prompt or attachment names to the profile', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orbit-storage-fixture-'));
  try {
    const storage = new Storage(directory);
    await storage.write({ ...defaultData(), threads: [chat, { ...chat, id: 'temp', title: 'Secret fixture',
      temporary: true, messages: [{ ...chat.messages[0], text: 'Temporary message' }] }] });
    const source = await readFile(join(directory, 'orbit-v1.json'), 'utf8');
    expect(source).not.toContain('Secret fixture');
    expect(source).not.toContain('Temporary message');
    expect((await storage.load()).threads.map(thread => thread.id)).toEqual(['chat']);
  } finally { await rm(directory, { force: true, recursive: true }); }
});

it('exports the title, active roles, attachment names and code fences without reasoning', () => {
  const markdown = chatMarkdown(chat);
  expect(markdown).toContain('# Field notes\n\n## You\n\nFiles:\n- notes.pdf');
  expect(markdown).toContain('## Pagoda\n\nA reply with code.');
  expect(markdown).toContain(String.fromCharCode(96).repeat(3) + 'text\nExample.');
  expect(markdown).not.toContain('Private reasoning');
  expect(chatFileName('Field notes / draft')).toBe('Field notes draft.md');
  expect(chatFileName('CON')).toBe('orbit-chat.md');
  const code = encodeChatCode(chat);
  expect(code).toMatch(/^orbit-chat:v1:/);
  expect(decodeChatBackup(code)[0].messages[0].text).toBe('Find the otters.\n\n[file: notes.pdf]');
  expect(() => encodeChatCode({ ...chat, temporary: true })).toThrow();
});

it('exports a portable JSON chat without thinking, workspace tool messages or attachment bytes', () => {
  const payload = JSON.parse(chatJson({ ...chat, messages: [...chat.messages,
    { id: 'secret-tool', role: 'tool', text: 'PRIVATE-WORKSPACE-OUTPUT' }] }));
  expect(payload.format).toBe('orbit-chat-export');
  expect(chatFileName('Field notes', 'json')).toBe('Field notes.json');
  expect(chatFileName('Readme.md', 'json')).toBe('Readme.md.json');
  expect(chatFileName('CON', 'json')).toBe('orbit-chat.json');
  expect(payload.messages).toHaveLength(2);
  expect(payload.messages[0].attachments).toEqual([{
    name: 'notes.pdf', kind: 'pdf', size: 32, mime: 'application/pdf',
  }]);
  expect(JSON.stringify(payload)).not.toContain('Private reasoning');
  expect(JSON.stringify(payload)).not.toContain('PRIVATE-WORKSPACE-OUTPUT');
  expect(payload.note).toContain('not included');
  expect(() => chatJson({ ...chat, temporary: true })).toThrow('Temporary chats');
});

it('searches chat titles and visible message snippets with explicit archive scope', () => {
  const archived = { ...chat, id: 'archive', archived: true };
  const temporary = { ...chat, id: 'temp', temporary: true };
  expect(chatSearch([chat, archived, temporary], 'otters')).toEqual([{
    id: 'chat', title: 'Field notes', messageId: 'prompt', snippet: { before: 'Find the ', match: 'otters', after: '.' },
  }]);
  expect(chatSearch([chat, archived], 'archived: otters').map(match => match.id)).toEqual(['archive']);
  expect(chatSearch([chat], 'field notes').map(match => match.id)).toEqual(['chat']);
  expect(chatSearch([chat], 'private reasoning')).toEqual([]);
});
