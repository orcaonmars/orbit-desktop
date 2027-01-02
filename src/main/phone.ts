import { randomUUID } from 'node:crypto';
import { importCodeMessage, type CodeKind } from '../friendly-error';
import type { Persona, Prompt, Thread, Message, PhoneHealth } from '../shared';

export const promptPrefix = 'orbit-prompts:v1:';
export const chatPrefix = 'orbit-chat:v1:';
export const personaPrefix = 'orbit-persona:v1:';
export const legacyPersonaPrefix = 'hydrogen-persona:v1:';
const icons = new Set(['idea', 'quiz', 'math', 'calendar', 'code', 'bug', 'review', 'edit', 'email', 'shorten', 'campaign', 'translate', 'language', 'spellcheck', 'habit', 'checklist', 'decide', 'name', 'gift', 'rocket']);

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('The shared data is damaged.');
  return value as Record<string, unknown>;
}
const clean = (value: string) => value.replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '');
function field(value: unknown, maximum: number, required = false, trim = true) {
  if (value === undefined && !required) return '';
  if (typeof value !== 'string') throw new Error('A shared field is missing or invalid.');
  const text = trim ? clean(value).trim() : clean(value);
  if (text.length > maximum || (required && !text.trim())) throw new Error('A shared field exceeds its size limit or is blank.');
  return text;
}
const prefixKinds: [string, CodeKind][] = [['orbit-prompts:', 'prompt pack'], ['orbit-persona:', 'assistant'],
  ['hydrogen-persona:', 'assistant'], ['orbit-chat:', 'chat backup']];
function unpack(text: string, prefix: string, limit: number, kind: CodeKind) {
  const start = text.indexOf(prefix);
  if (start < 0) {
    const family = prefix.replace(/v\d+:$/, '');
    if (new RegExp(family.replace(/[-:]/g, '\\$&') + 'v\\d+:').test(text)) throw new Error(importCodeMessage(kind, 'newer'));
    const found = prefixKinds.find(([marker, other]) => other !== kind && text.includes(marker))?.[1];
    if (found) throw new Error(importCodeMessage(kind, 'wrong-kind', found));
    throw new Error(importCodeMessage(kind, 'missing'));
  }
  const token = text.slice(start + prefix.length).split(/\s/, 1)[0];
  if (!token) throw new Error(importCodeMessage(kind, 'empty'));
  if (token.length > limit) throw new Error(importCodeMessage(kind, 'too-large'));
  if (!/^[A-Za-z0-9_-]+={0,2}$/.test(token)) throw new Error(importCodeMessage(kind, 'damaged'));
  try {
    const bytes = Buffer.from(token, 'base64url');
    if (bytes.toString('base64url') !== token.replace(/=+$/, '')) throw new Error();
    return object(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
  } catch { throw new Error(importCodeMessage(kind, 'damaged')); }
}
function pack(prefix: string, object: object) { return prefix + Buffer.from(JSON.stringify(object), 'utf8').toString('base64url'); }
function titleFrom(text: string) { return text.split('\n').map(value => value.trim()).find(Boolean)?.slice(0, 40).trim() ?? ''; }

export function validatePrompt(value: unknown): Prompt {
  const input = object(value);
  const text = field(input.text, 4000, true);
  return { title: field(input.title, 60) || titleFrom(text), text };
}
export function decodePrompts(text: string) {
  const data = unpack(text, promptPrefix, 120_000, 'prompt pack');
  if (!Array.isArray(data.prompts) || data.prompts.length < 1 || data.prompts.length > 20) throw new Error('A prompt pack must contain 1 to 20 prompts.');
  const unique = new Map<string, Prompt>();
  for (const input of data.prompts) {
    if (typeof object(input).title !== 'string') throw new Error('The prompt title is missing.');
    const prompt = validatePrompt(input);
    unique.set(JSON.stringify(prompt), prompt);
  }
  return [...unique.values()];
}
export function encodePrompts(prompts: Prompt[]) {
  return pack(promptPrefix, { prompts: prompts.slice(0, 20).map(validatePrompt) });
}

export function validatePersona(value: unknown): Persona {
  const data = object(value);
  const starterData = data.starters ?? [];
  if (!Array.isArray(starterData) || starterData.length > 4) throw new Error('An assistant can have at most four starters.');
  const starters = starterData.map(input => {
    const item = object(input);
    const icon = typeof item.icon === 'string' ? item.icon.trim() : 'idea';
    return { title: field(item.title, 16, true), hint: field(item.hint, 40),
      prompt: field(item.prompt, 300, true, false), icon: icons.has(icon) ? icon : 'idea' };
  });
  if (new Set(starters.map(item => item.title.toLowerCase())).size !== starters.length) throw new Error('Starter titles must be unique.');
  return { name: field(data.name, 40, true), tagline: field(data.tagline, 60),
    greeting: field(data.greeting, 200), instructions: field(data.instructions, 4000, true), starters };
}
export function decodePersona(text: string) {
  return validatePersona(unpack(text, text.includes(personaPrefix) || !text.includes(legacyPersonaPrefix) ? personaPrefix : legacyPersonaPrefix, 16_000, 'assistant'));
}
export function encodePersona(value: Persona) {
  const persona = validatePersona(value);
  return pack(personaPrefix, {
    name: persona.name, ...(persona.tagline ? { tagline: persona.tagline } : {}), ...(persona.greeting ? { greeting: persona.greeting } : {}),
    instructions: persona.instructions,
    ...(persona.starters.length ? { starters: persona.starters.map(starter => ({
      title: starter.title, ...(starter.hint ? { hint: starter.hint } : {}), prompt: starter.prompt,
      ...(starter.icon !== 'idea' ? { icon: starter.icon } : {}),
    })) } : {}),
  });
}

export function encodeChatCode(thread: Thread) {
  if (thread.temporary) throw new Error('This temporary chat will not be shared.');
  const value = pack(chatPrefix, { format: 'hydrogen-chat-backup', version: 1, conversations: [{
    id: thread.id, title: thread.title, updatedAtEpochMs: thread.updated,
    messages: thread.messages.map(message => ({ role: message.role, content: [
      message.text, ...(message.attachments ?? []).map(file => '[file: ' + file.name + ']'),
    ].filter(Boolean).join('\n\n'),
    status: message.status === 'cancelled' ? 'CANCELLED' : message.status === 'error' ? 'FAILED' : 'DONE' })),
  }] });
  if (value.length > 20_000_000) throw new Error('This chat is too long to copy as a share code.');
  return value;
}

function otherCode(text: string) {
  const found = prefixKinds.find(([marker, other]) => other !== 'chat backup' && text.includes(marker))?.[1];
  return found ? importCodeMessage('chat backup', 'wrong-kind', found) : undefined;
}

export function decodeChatBackup(text: string) {
  if (!text.trim()) throw new Error(importCodeMessage('chat backup', 'empty'));
  if (text.length > 20_000_000) throw new Error(importCodeMessage('chat backup', 'too-large'));
  let data: Record<string, unknown>;
  try {
    data = text.trimStart().startsWith(chatPrefix) ? unpack(text, chatPrefix, 20_000_000, 'chat backup')
      : object(JSON.parse(text.replace(/^\uFEFF/, '')));
  } catch (error) {
    if (text.trimStart().startsWith(chatPrefix) && error instanceof Error) throw error;
    throw new Error(otherCode(text) ?? 'This is not a valid Pagoda chat backup. Choose the backup file again, or copy the whole chat code.');
  }
  if (data.format === 'hydrogen-chat-backup' && typeof data.version === 'number' && data.version > 1) throw new Error(importCodeMessage('chat backup', 'newer'));
  if (data.format !== 'hydrogen-chat-backup' || (data.version !== undefined && data.version !== 1) || !Array.isArray(data.conversations)) {
    throw new Error('This is not a supported Pagoda chat backup. Choose a backup that Pagoda or the Pagoda phone app made.');
  }
  const chats = new Map<string, Thread>();
  for (const raw of data.conversations) {
    const chat = object(raw);
    const id = field(chat.id, 128);
    if (!id || chats.has(id)) continue;
    if (!Array.isArray(chat.messages)) throw new Error(importCodeMessage('chat backup', 'damaged'));
    const messages: Message[] = [];
    for (const rawMessage of chat.messages) {
      const message = object(rawMessage);
      if (message.status === 'STAGED') continue;
      const role = typeof message.role === 'string' ? message.role.toLowerCase() : '';
      const mapped = role === 'assistant' ? 'assistant' : role === 'user' ? 'user' : 'tool';
      const status = ['STREAMING', 'DISPATCHED', 'CANCELLED'].includes(String(message.status)) ? 'cancelled'
        : message.status === 'FAILED' ? 'error' : 'done';
      if (typeof message.content !== 'string') throw new Error(importCodeMessage('chat backup', 'damaged'));
      messages.push({ id: randomUUID(), role: mapped, text: clean(message.content), status,
        ...(mapped === 'tool' || message.comparison === true ? { displayOnly: true } : {}) });
    }
    const title = typeof chat.title === 'string' ? clean(chat.title).trim().slice(0, 100) : '';
    chats.set(id, { id, title: title || 'Imported chat', mode: 'chat', messages,
      ...(typeof chat.createdAtEpochMs === 'number' && Number.isFinite(chat.createdAtEpochMs) && chat.createdAtEpochMs > 0
        ? { created: chat.createdAtEpochMs } : {}),
      updated: typeof chat.updatedAtEpochMs === 'number' && Number.isFinite(chat.updatedAtEpochMs) ? chat.updatedAtEpochMs : 0,
      systemPrompt: typeof chat.systemPrompt === 'string' ? clean(chat.systemPrompt).slice(0, 4000) : '',
    });
  }
  return [...chats.values()].sort((a,b) => b.updated - a.updated);
}

export function mergeChats(existing: Thread[], imported: Thread[]) {
  const ids = new Set(existing.map(thread => thread.id));
  const fresh = imported.filter(thread => !ids.has(thread.id));
  return { threads: [...existing, ...fresh].sort((a, b) => b.updated - a.updated), added: fresh.length, skipped: imported.length - fresh.length };
}

export async function phoneHealth(request: typeof fetch = fetch): Promise<PhoneHealth> {
  try {
    const response = await request('http://127.0.0.1:18812/health', { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(1500) });
    if (!response.ok || !response.body) return { status: 'unreachable' };
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) { text += decoder.decode(); break; }
        text += decoder.decode(part.value, { stream: true });
        if (text.length > 8192) return { status: 'unreachable' };
      }
      const state = object(JSON.parse(text));
      if (typeof state.status !== 'string') return { status: 'unreachable' };
      return { status: state.status === 'paired' ? 'paired' : 'running', ...(typeof state.version === 'string' ? { version: state.version.slice(0, 40) } : {}) };
    } finally { await reader.cancel().catch(() => undefined); }
  } catch { return { status: 'unreachable' }; }
}
