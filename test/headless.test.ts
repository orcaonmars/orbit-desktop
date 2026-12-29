import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FleetSnapshot, FleetTask } from '../src/fleet-types';
import { headlessHelp, headlessOutcome, headlessResult, parseHeadlessArgs, runHeadless, type HeadlessFleet } from '../src/main/headless';

const task = (extra: Partial<FleetTask> = {}): FleetTask => ({
  id: 't1', title: 'Summarize', goal: 'Summarize', provider: 'any', model: 'm', autonomy: 'review', maxTurns: 40,
  status: 'running', health: 'healthy', healthNote: '', checkpoint: '', turns: [], interventions: 0, stalls: 0,
  consecutiveErrors: 0, pendingNudge: '', createdAt: 1, updatedAt: 1, lastActivity: 1, ...extra,
});
const turn = (text: string, status: 'done' | 'failed' = 'done') => ({ index: 1, at: 1, keyLabel: 'K', nudge: '', status, text, tokens: 1 });

describe('command line', () => {
  it('points to the Fleet keys section of Settings', () => {
    expect(headlessHelp).toContain('Settings > Fleet keys');
  });

  it('opens normally without --task', () => {
    expect(parseHeadlessArgs(['orbit.exe', '--user-data-dir=x'])).toBeUndefined();
  });

  it('reads the goal and options in either form', () => {
    expect(parseHeadlessArgs(['electron', '.', '--task', 'Write notes', '--model=gpt-5-mini', '--folder', 'work', '--auto', '--turns', '12', '--hours=0.5', '--output', 'out.md'], '/base'))
      .toEqual({ goal: 'Write notes', model: 'gpt-5-mini', auto: true, folder: resolve('/base', 'work'), turns: 12, hours: 0.5, output: resolve('/base', 'out.md') });
    expect(parseHeadlessArgs(['orbit', '--task=Check', '--model', 'm', '--provider', 'OpenRouter'])).toEqual({ goal: 'Check', model: 'm', auto: false, provider: 'openrouter' });
  });

  it('explains what is missing', () => {
    expect(parseHeadlessArgs(['orbit', '--task'])).toMatchObject({ error: expect.stringContaining('--task needs a value') });
    expect(parseHeadlessArgs(['orbit', '--task', 'x'])).toMatchObject({ error: expect.stringContaining('Choose a model with --model') });
    expect(parseHeadlessArgs(['orbit', '--task', 'x', '--model', 'm', '--turns', 'many'])).toEqual({ error: '--turns needs a positive number.' });
    expect(parseHeadlessArgs(['orbit', '--task', 'x', '--model', 'm', '--auto'])).toEqual({ error: '--auto needs a --folder to work in.' });
    expect(parseHeadlessArgs(['orbit', '--task', 'x', '--model', '--auto'])).toMatchObject({ error: expect.stringContaining('--model needs a value') });
  });
});

describe('outcomes', () => {
  it('ends on done, waiting and failure, and keeps going otherwise', () => {
    expect(headlessOutcome(task({ status: 'done' }))).toEqual({ code: 0, note: '' });
    expect(headlessOutcome(task({ status: 'needs-attention', approval: { id: 'a', kind: 'run_command', summary: 'Run npm test', detail: '', params: {}, requestedAt: 1 } })))
      .toMatchObject({ code: 2, note: expect.stringContaining('Run npm test') });
    const command = headlessOutcome(task({ status: 'needs-attention', approval: { id: 'c', kind: 'run_command', summary: 'Review a PowerShell command', detail: 'node --test', params: {}, requestedAt: 1 } }));
    expect(command?.code).toBe(2);
    expect(command?.note).toContain('needs your approval: node --test.');
    expect(command?.note).toContain('asks before every command, even with --auto');
    expect(command?.note).not.toContain('Run it with --auto');
    expect(headlessOutcome(task({ status: 'needs-attention', question: 'Which file?' }))).toEqual({ code: 2, note: 'The task asked: Which file?' });
    expect(headlessOutcome(task({ status: 'paused', healthNote: 'Time budget used.' }))).toEqual({ code: 2, note: 'Time budget used.' });
    expect(headlessOutcome(task({ status: 'needs-attention', error: 'The provider refused the key.' }))).toEqual({ code: 1, note: 'The provider refused the key.' });
    expect(headlessOutcome(task({ status: 'queued' }))).toBeUndefined();
    expect(headlessOutcome(task({ status: 'waiting-key' }))).toBeUndefined();
  });

  it('answers with the last finished turn', () => {
    expect(headlessResult(task({ turns: [turn('First'), turn('Final answer'), turn('Broke', 'failed')] }))).toBe('Final answer');
    expect(headlessResult(task({ checkpoint: 'Done: notes written.' }))).toBe('Done: notes written.');
    expect(headlessResult(task({ turns: [turn('Three bullets.\n\nCHECKPOINT: wrote them\nSTATUS: DONE')] }))).toBe('Three bullets.');
    expect(headlessResult(task({ checkpoint: 'Notes', turns: [turn('**STATUS:** DONE')] }))).toBe('Notes');
  });
});

describe('a headless run', () => {
  let data: string;
  beforeEach(async () => { data = await mkdtemp(join(tmpdir(), 'orbit-headless-')); });
  afterEach(async () => { await rm(data, { recursive: true, force: true }); });

  function fakeFleet(states: Partial<FleetTask>[], created: Record<string, unknown>[], directories: string[]) {
    return (directory: string): HeadlessFleet => {
      directories.push(directory);
      let step = 0;
      const snapshot = (): FleetSnapshot => ({ now: 0, concurrency: 1, totals: { keys: 1, ready: 1, cooling: 0, requests: 0, tokens: 0, rateLimits: 0, running: 0, queued: 0 },
        keys: [{ id: 'k', provider: 'openai', label: 'K', mask: '1234', enabled: true, requests: 0, tokens: 0, rateLimits: 0, failures: 0, state: 'ready' }],
        tasks: [task(states[Math.min(step++, states.length - 1)])] });
      return { start: async () => undefined, dispose: async () => undefined, snapshot, createTask: async input => { created.push(input); return task(); }, useSavedKey: async () => undefined };
    };
  }

  it('prints and saves the result, works on a copy of the key pool, and cleans up', async () => {
    await mkdir(join(data, 'fleet'));
    await writeFile(join(data, 'fleet', 'pool.json'), '{"concurrency":8,"keys":[]}');
    const out: string[] = [], err: string[] = [], created: Record<string, unknown>[] = [], directories: string[] = [];
    const code = await runHeadless({ goal: 'Summarize', model: 'm', auto: true, folder: 'C:\\work', output: join(data, 'result.md') }, {
      userData: data, pollMs: 1, write: text => out.push(text), error: text => err.push(text),
      makeFleet: fakeFleet([{ status: 'running' }, { status: 'done', turns: [turn('All done.')] }], created, directories),
    });
    expect(code).toBe(0);
    expect(out.join('')).toBe('All done.\n');
    expect(await readFile(join(data, 'result.md'), 'utf8')).toBe('All done.\n');
    expect(created[0]).toEqual({ goal: 'Summarize', model: 'm', provider: 'any', workspace: 'C:\\work', autonomy: 'auto', confirmedWorkspace: 'C:\\work' });
    expect(directories[0]).not.toBe(data);
    await expect(readFile(join(directories[0], 'fleet', 'pool.json'), 'utf8')).rejects.toThrow();
  });

  it('stops with code 2 when the task waits for approval', async () => {
    await mkdir(join(data, 'fleet'));
    await writeFile(join(data, 'fleet', 'pool.json'), '{}');
    const err: string[] = [];
    const code = await runHeadless({ goal: 'Edit', model: 'm', auto: false, folder: 'C:\\work' }, {
      userData: data, pollMs: 1, write: () => undefined, error: text => err.push(text),
      makeFleet: fakeFleet([{ status: 'needs-attention', approval: { id: 'a', kind: 'write_file', summary: 'Write notes.md', detail: '', params: {}, requestedAt: 1 } }], [], []),
    });
    expect(code).toBe(2);
    expect(err.join('')).toContain('waiting for approval: Write notes.md');
  });

  function settingsFleet(saved: { connectionId: string; provider: 'openai' | 'openrouter' }[], linked: string[], created: Record<string, unknown>[]) {
    return (): HeadlessFleet => {
      const keys: FleetSnapshot['keys'] = [];
      const snapshot = (): FleetSnapshot => ({ now: 0, concurrency: 1, totals: { keys: keys.length, ready: keys.length, cooling: 0, requests: 0, tokens: 0, rateLimits: 0, running: 0, queued: 0 },
        keys: [...keys], savedKeys: saved.filter(item => !linked.includes(item.connectionId)).map(item => ({ ...item, name: item.connectionId, mask: '1234' })),
        tasks: [task({ status: 'done', turns: [turn('Linked.')] })] });
      return { start: async () => undefined, dispose: async () => undefined, snapshot,
        createTask: async input => { created.push(input); return task(); },
        useSavedKey: async id => {
          linked.push(id);
          const item = saved.find(entry => entry.connectionId === id)!;
          keys.push({ id, provider: item.provider, label: id + ' (Settings)', mask: '1234', enabled: true, requests: 0, tokens: 0, rateLimits: 0, failures: 0, state: 'ready' });
        } };
    };
  }

  it('runs on the keys saved in Settings when the fleet has none', async () => {
    const linked: string[] = [], created: Record<string, unknown>[] = [], out: string[] = [];
    const code = await runHeadless({ goal: 'x', model: 'm', auto: false, provider: 'openrouter' }, { userData: data, pollMs: 1, write: text => out.push(text), error: () => undefined,
      makeFleet: settingsFleet([{ connectionId: 'a', provider: 'openai' }, { connectionId: 'b', provider: 'openrouter' }], linked, created) });
    expect(code).toBe(0);
    expect(linked).toEqual(['b']);
    expect(created[0]).toMatchObject({ provider: 'openrouter' });
    expect(out.join('')).toBe('Linked.\n');
  });

  it('runs on LM Studio or Ollama without a key', async () => {
    for (const provider of ['ollama', 'lmstudio']) {
      const linked: string[] = [], created: Record<string, unknown>[] = [], out: string[] = [];
      const code = await runHeadless({ goal: 'x', model: 'm', auto: false, provider }, { userData: data, pollMs: 1, write: text => out.push(text), error: () => undefined,
        makeFleet: settingsFleet([], linked, created) });
      expect(code).toBe(0);
      expect(linked).toEqual([]);
      expect(created[0]).toMatchObject({ provider });
    }
  });

  it('asks for a key when neither the fleet nor Settings has one', async () => {
    const err: string[] = [];
    const code = await runHeadless({ goal: 'x', model: 'm', auto: false, provider: 'openrouter' }, { userData: data, write: () => undefined, error: text => err.push(text),
      makeFleet: settingsFleet([{ connectionId: 'a', provider: 'openai' }], [], []) });
    expect(code).toBe(1);
    expect(err.join('')).toContain('No openrouter key is ready');
  });
});
