import { describe, expect, it } from 'vitest';
import type { Connection, Thread } from '../src/shared';
import { externalKey, forkChat, modelKey, optionsFor, permissionFor, selectedModel } from '../src/preferences';

const connection: Connection = { id: 'site', kind: 'openai', name: 'Site', url: 'https://example.invalid/v1', model: 'base-model' } as Connection;
const chat: Thread = { id: 'one', title: 'Notes', mode: 'chat', updated: 1, messages: [{ id: 'm', role: 'user', text: 'hi' }] };

describe('optionsFor', () => {
  it('returns empty options for values that are not objects', () => {
    for (const input of [undefined, null, 'text', 3, [], [{ plan: 'x' }]]) expect(optionsFor(input)).toEqual({});
  });

  it('trims model names and drops blank or oversized ones', () => {
    expect(optionsFor({ plan: '  small  ' }).plan).toBe('small');
    expect(optionsFor({ plan: '   ' }).plan).toBeUndefined();
    expect(optionsFor({ plan: 'x'.repeat(200) }).plan).toHaveLength(200);
    expect(optionsFor({ plan: 'x'.repeat(201) }).plan).toBeUndefined();
    expect(optionsFor({ fallback: 42 }).fallback).toBeUndefined();
  });

  it('accepts only known output styles', () => {
    expect(optionsFor({ output: 'concise' }).output).toBe('concise');
    expect(optionsFor({ output: 'detailed' }).output).toBe('detailed');
    expect(optionsFor({ output: 'verbose' }).output).toBeUndefined();
  });

  it('accepts only a lowercase SHA-256 digest as trusted', () => {
    expect(optionsFor({ trusted: 'a'.repeat(64) }).trusted).toBe('a'.repeat(64));
    expect(optionsFor({ trusted: 'A'.repeat(64) }).trusted).toBeUndefined();
    expect(optionsFor({ trusted: 'a'.repeat(63) }).trusted).toBeUndefined();
    expect(optionsFor({ trusted: 'g'.repeat(64) }).trusted).toBeUndefined();
  });

  it('filters and caps the disabled list', () => {
    expect(optionsFor({}).disabled).toEqual([]);
    expect(optionsFor({ disabled: 'tool' }).disabled).toEqual([]);
    expect(optionsFor({ disabled: ['a', 1, null, 'x'.repeat(129), 'x'.repeat(128)] }).disabled).toEqual(['a', 'x'.repeat(128)]);
    expect(optionsFor({ disabled: Array.from({ length: 150 }, (_, index) => 't' + index) }).disabled).toHaveLength(100);
  });

  it('keeps only valid effort and policy values, with short keys and at most 256 entries', () => {
    const options = optionsFor({
      effort: { a: 'low', b: 'extreme', ['k'.repeat(513)]: 'high', ['k'.repeat(512)]: 'medium' },
      policy: { read_file: 'deny', edit_file: 'sometimes' },
    });
    expect(options.effort).toEqual({ a: 'low', ['k'.repeat(512)]: 'medium' });
    expect(options.policy).toEqual({ read_file: 'deny' });
    const many = Object.fromEntries(Array.from({ length: 300 }, (_, index) => ['tool' + index, 'allow']));
    expect(Object.keys(optionsFor({ policy: many }).policy!)).toHaveLength(256);
    expect(optionsFor({ policy: null }).policy).toEqual({});
  });
});

describe('permissionFor', () => {
  it.each(['run_command', 'browser_action'])('keeps %s review mandatory with older saved options', name => {
    expect(permissionFor({ policy: { [name]: 'allow' } }, name)).toBe('ask');
    expect(permissionFor({ policy: { [name]: 'deny' } }, name)).toBe('deny');
  });
  it('asks by default, including delegation, and allows reads only when reading is on', () => {
    expect(permissionFor(undefined, 'edit_file')).toBe('ask');
    expect(permissionFor(undefined, 'delegate')).toBe('ask');
    expect(permissionFor(undefined, 'read_file')).toBe('ask');
    expect(permissionFor(undefined, 'search_files', true)).toBe('allow');
    expect(permissionFor({}, 'list_files', true)).toBe('allow');
  });

  it('does not read inherited properties as a policy', () => {
    const options = optionsFor({ policy: {} });
    expect(permissionFor(options, 'toString')).toBe('ask');
    expect(permissionFor(options, 'constructor')).toBe('ask');
  });

  it('allows only skills, visuals and reads without asking, and keeps the other defaults to asking', () => {
    expect(permissionFor(undefined, 'use_skill')).toBe('allow');
    expect(permissionFor(undefined, 'render_visualization')).toBe('allow');
    for (const tool of ['write_file', 'run_command', 'browser_action', 'restore', 'unknown_tool', 'use_skill_x']) expect(permissionFor(undefined, tool, true)).toBe('ask');
    expect(permissionFor({ policy: { write_file: 'allow' } }, 'write_file')).toBe('allow');
    expect(permissionFor({ policy: { use_skill: 'deny' } }, 'use_skill')).toBe('deny');
  });

  it('lets a saved policy override the defaults, including delegation', () => {
    expect(permissionFor({ policy: { delegate: 'deny' } }, 'delegate')).toBe('deny');
  });
});

describe('selectedModel', () => {
  it('uses the plan model only in plan mode and only when one is set', () => {
    expect(selectedModel({ ...chat, mode: 'plan', options: { plan: 'planner' } }, connection).model).toBe('planner');
    expect(selectedModel({ ...chat, mode: 'plan', options: {} }, connection).model).toBe('base-model');
    expect(selectedModel({ ...chat, options: { plan: 'planner' } }, connection).model).toBe('base-model');
  });

  it('turns web search on only when the chat saved exactly true', () => {
    expect(selectedModel({ ...chat, options: { webSearch: true } }, connection).webSearch).toBe(true);
    expect(selectedModel(chat, connection)).not.toHaveProperty('webSearch');
    for (const webSearch of [true, 'true', 1, false]) expect(optionsFor({ webSearch }).webSearch).toBe(webSearch === true ? true : undefined);
  });

  it('reads the effort saved for this connection and model', () => {
    const options = { effort: { [modelKey('site', 'base-model')]: 'low' as const } };
    expect(selectedModel({ ...chat, options }, connection).effort).toBe('low');
    expect(selectedModel(chat, connection).effort).toBeUndefined();
  });
});

describe('keys', () => {
  it('cannot be confused by separators inside names', () => {
    expect(modelKey('a:b', 'c')).not.toBe(modelKey('a', 'b:c'));
    expect(externalKey('s', 'n')).toBe('["s","n",null]');
    expect(externalKey('s', 'n', 'c')).toBe('["s","n","c"]');
  });
});

describe('forkChat', () => {
  it('copies a saved chat deeply with a new id and title', () => {
    const fork = forkChat({ ...chat, pinned: true, archived: true }, 'two', 99);
    expect(fork).toMatchObject({ id: 'two', title: 'Fork of Notes', updated: 99, pinned: false, archived: false });
    fork.messages[0].text = 'changed';
    expect(chat.messages[0].text).toBe('hi');
  });

  it('cuts a long title to 100 characters', () => {
    expect(forkChat({ ...chat, title: 'x'.repeat(200) }, 'two', 0).title).toHaveLength(100);
  });

  it('refuses temporary chats and tasks', () => {
    expect(() => forkChat({ ...chat, temporary: true }, 'two', 0)).toThrow('Choose a saved chat');
    expect(() => forkChat({ ...chat, mode: 'act' }, 'two', 0)).toThrow('Choose a saved chat');
  });
});
