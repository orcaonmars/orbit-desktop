import { describe, expect, it } from 'vitest';
import { decodeHistory, defaultData } from '../src/main/history-codec';

const turn = (id: string, text = 'Hi', role = 'user') => ({ id, role, text });
const chat = (id: string, extra: Record<string, unknown> = {}) => ({
  id, title: `Chat ${id}`, mode: 'chat', updated: 1, messages: [turn(`${id}-a`)], ...extra,
});
const decode = (value: unknown) => decodeHistory(JSON.stringify(value));

describe('decodeHistory edge cases', () => {
  it('treats an empty object as a clean first run with no notice', () => {
    const result = decode({});
    expect(result.data).toMatchObject({ ...defaultData(), continuity: result.data.continuity });
    expect(result.problem).toBeUndefined();
    expect(result.hadSavedData).toBe(false);
  });

  it('keeps the first of two chats with the same id and counts the second as skipped', () => {
    const result = decode({ threads: [chat('same', { title: 'First' }), chat('same', { title: 'Second' })] });
    expect(result.data.threads.map(thread => thread.title)).toEqual(['First']);
    expect(result.problem).toEqual({ skippedChats: 1, settingsReset: false });
  });

  it('drops temporary chats silently', () => {
    const result = decode({ threads: [chat('keep'), chat('temp', { temporary: true })] });
    expect(result.data.threads.map(thread => thread.id)).toEqual(['keep']);
    expect(result.problem).toBeUndefined();
  });

  it('skips a chat whose messages repeat an id', () => {
    const result = decode({ threads: [chat('dup', { messages: [turn('x'), turn('x', 'again')] })] });
    expect(result.data.threads).toEqual([]);
    expect(result.problem?.skippedChats).toBe(1);
    expect(result.hadSavedData).toBe(false);
  });

  it('skips chats with an unknown mode, a blank id or a non-finite updated time', () => {
    const bad = [chat('m', { mode: 'build' }), chat('   '), { ...chat('u'), updated: 'yesterday' }];
    const result = decode({ threads: [chat('ok'), ...bad] });
    expect(result.data.threads.map(thread => thread.id)).toEqual(['ok']);
    expect(result.problem?.skippedChats).toBe(3);
  });

  it('marks a reply that was still streaming as cancelled', () => {
    const streaming = { ...turn('b', 'Half a repl', 'assistant'), status: 'streaming' };
    const result = decode({ threads: [chat('s', { messages: [turn('a'), streaming] })] });
    const [thread] = result.data.threads;
    expect(thread.messages.at(-1)).toMatchObject({ id: 'b', status: 'cancelled', text: 'Half a repl' });
  });

  it('interrupts running steps and answers their open tool call once', () => {
    const steps = [
      { id: 'one', name: 'run_command', status: 'running', params: { command: 'npm test' }, callId: 'call-1' },
      { id: 'two', name: 'read_file', status: 'pending', params: { path: 'a.txt', line: 3 } },
      { id: 'three', name: 'read_file', status: 'done', params: {}, output: 'kept' },
    ];
    const result = decode({ threads: [chat('w', { mode: 'act', steps })] });
    const [thread] = result.data.threads;
    expect(thread.steps?.map(step => step.status)).toEqual(['interrupted', 'interrupted', 'done']);
    expect(thread.steps?.[2].output).toBe('kept');
    const tools = thread.messages.filter(message => message.role === 'tool');
    expect(tools).toHaveLength(1);
    expect(tools[0]).toMatchObject({ toolId: 'call-1', status: 'done' });
    expect(tools[0].text).toMatch(/Interrupted when Pagoda closed/);
  });

  it('does not add a second tool answer when the call was already answered', () => {
    const answered = { id: 't', role: 'tool', toolId: 'call-9', text: 'done already' };
    const steps = [{ id: 's', name: 'run_command', status: 'running', params: {}, callId: 'call-9' }];
    const result = decode({ threads: [chat('a', { messages: [turn('q'), answered], steps })] });
    const tools = result.data.threads[0].messages.filter(message => message.role === 'tool');
    expect(tools.map(tool => tool.id)).toEqual(['t']);
  });

  it('rejects a tree whose nodes form a detached cycle', () => {
    const nodes = {
      a: { ...turn('a'), parentId: null },
      b: { ...turn('b'), parentId: 'c' },
      c: { ...turn('c'), parentId: 'b' },
    };
    const children = { '': ['a'], b: ['c'], c: ['b'] };
    const active = { '': 'a', b: 'c', c: 'b' };
    const result = decode({ threads: [chat('cyc', { nodes, children, active })] });
    expect(result.data.threads).toEqual([]);
    expect(result.problem?.skippedChats).toBe(1);
  });

  it('follows the active branch of a saved tree', () => {
    const nodes = {
      q: { ...turn('q'), parentId: null },
      r1: { ...turn('r1', 'first', 'assistant'), parentId: 'q' },
      r2: { ...turn('r2', 'second', 'assistant'), parentId: 'q' },
    };
    const children = { '': ['q'], q: ['r1', 'r2'] };
    const result = decode({ threads: [chat('tree', { nodes, children, active: { '': 'q', q: 'r2' } })] });
    expect(result.data.threads[0].messages.map(message => message.text)).toEqual(['Hi', 'second']);
  });

  it('keeps unicode titles and message text byte for byte', () => {
    const title = '春节 \u{1F680} café שלום';
    const text = 'é \u{1F468}‍\u{1F469}‍\u{1F467} \u0000 end';
    const result = decode({ threads: [chat('u', { title, messages: [turn('m', text)] })] });
    expect(result.data.threads[0].title).toBe(title);
    expect(result.data.threads[0].messages[0].text).toBe(text);
  });

  it('falls back to default theme, accent and font for unknown names', () => {
    const result = decode({ theme: 'neon', accent: 'toString', readingFont: 42 });
    expect(result.data.theme).toBe('dark');
    expect(result.data.accent).toBe('signal');
    expect(result.data.readingFont).toBe('sans');
  });

  it.each([219, 421, 300.5, '300'])('drops an out-of-range sidebar width %s', width => {
    const result = decode({ sidebarWidth: width });
    expect(result.data.sidebarWidth).toBeUndefined();
    expect(result.problem?.settingsReset).toBe(true);
  });

  it.each([220, 420])('keeps a sidebar width at the edge %s', width => {
    const result = decode({ sidebarWidth: width });
    expect(result.data.sidebarWidth).toBe(width);
    expect(result.problem).toBeUndefined();
  });

  it('drops an unsupported zoom and a non-numeric canvas width', () => {
    const result = decode({ zoom: 3, canvasWidth: 'wide' });
    expect(result.data.zoom).toBeUndefined();
    expect(result.data.canvasWidth).toBeUndefined();
    expect(result.problem?.settingsReset).toBe(true);
  });

  it('resets non-boolean flags to their defaults', () => {
    const result = decode({ firstRun: 'no', sidebarCollapsed: 1, useMemory: null, approveReads: 'yes', spellcheck: 'on' });
    expect(result.data.firstRun).toBe(true);
    expect(result.data.sidebarCollapsed).toBe(false);
    expect(result.data.useMemory).toBe(false);
    expect(result.data.approveReads).toBe(false);
    expect(result.data.spellcheck).toBe(false);
    expect(result.problem?.settingsReset).toBe(true);
  });

  it('keeps queued follow-ups only when they are a short list of text', () => {
    const chat = (queued: unknown) => decode({ ...defaultData(), firstRun: false, threads: [{ id: 'q', title: 'Q', mode: 'chat', updated: 1, messages: [], queued }] }).data.threads[0];
    expect(chat(['Then run the tests', 'And summarize']).queued).toEqual(['Then run the tests', 'And summarize']);
    expect(chat([]).queued).toBeUndefined();
    expect(chat(['ok', 7]).queued).toBeUndefined();
    expect(chat(['  ']).queued).toBeUndefined();
    expect(chat(Array.from({ length: 11 }, (_, i) => 'item ' + i)).queued).toBeUndefined();
    expect(chat('not a list').queued).toBeUndefined();
  });

  it('never restores transient notices', () => {
    const result = decode({ quickAskNotice: 'old', historyNotice: 'old' });
    expect(result.data).not.toHaveProperty('quickAskNotice');
    expect(result.data).not.toHaveProperty('historyNotice');
  });

  it('filters reserved connection ids and unknown providers', () => {
    const base = { name: 'Local', url: 'http://127.0.0.1:1234', model: 'm' };
    const result = decode({ connections: [
      { ...base, id: 'ok', kind: 'lmstudio' },
      { ...base, id: 'PHONE-IDENTITY', kind: 'lmstudio' },
      { ...base, id: 'fleet-abc', kind: 'ollama' },
      { ...base, id: 'other', kind: 'mystery' },
    ] });
    expect(result.data.connections.map(connection => connection.id)).toEqual(['ok']);
    expect(result.problem?.settingsReset).toBe(true);
    expect(result.hadSavedData).toBe(true);
  });

  it('counts memory alone as saved data', () => {
    const result = decode({ memory: [{ id: 'm1', text: 'Likes tea', created: 5 }, { id: 'm2', text: 'x', created: Infinity }] });
    expect(result.data.memory?.map(item => item.id)).toEqual(['m1']);
    expect(result.hadSavedData).toBe(true);
  });

  it('keeps known attachment kinds and skips unknown ones', () => {
    const attachment = { id: 'f', kind: 'text', name: 'a.txt', mime: 'text/plain', size: -1 };
    const ok = decode({ threads: [chat('f', { messages: [{ ...turn('m'), attachments: [attachment] }] })] });
    expect(ok.data.threads).toHaveLength(1);
    const bad = decode({ threads: [chat('f', { messages: [{ ...turn('m'), attachments: [{ ...attachment, kind: 'video' }] }] })] });
    expect(bad.data.threads).toHaveLength(0);
  });
});
