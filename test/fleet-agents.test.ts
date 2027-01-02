import { existsSync } from 'node:fs';
import { readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { FleetApproval } from '../src/fleet-types';
import type { AgentHooks } from '../src/main/fleet/agent-run';
import { Fleet, type TurnRequest } from '../src/main/fleet/fleet';
import { KeyPool } from '../src/main/fleet/keys';
import { sanitizeTask } from '../src/main/fleet/store';
import * as providers from '../src/main/provider';
import { alive, base, data, ended, fleet, git, logged, restart, root, start, task, until, waits } from './fixtures/agent-harness';

vi.mock('electron', () => ({ safeStorage: {} }));

describe('one agent task from start to end', () => {
  it('runs in its own copy with a clean environment and reports the files that really changed', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'sk-test-not-a-key');
    vi.stubEnv('GEMINI_API_KEY', 'not-a-key');
    vi.stubEnv('CODEX_HOME', base);
    const model = vi.spyOn(providers, 'streamChat');
    const created = await start('plain');
    await ended('done');
    const copy = task().worktree!.root;
    expect(await logged('hello')).toEqual([expect.objectContaining({ protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } })]);
    expect(await logged('open')).toEqual([{ cwd: await realpath(copy), mcpServers: [] }]);
    expect(await logged('cwd')).toEqual([await realpath(copy)]);
    const names = (await logged('env'))[0] as string[];
    for (const name of ['OPENAI_API_KEY', 'GEMINI_API_KEY', 'CODEX_HOME']) expect(names).not.toContain(name);
    expect(task()).toMatchObject({ id: created.id, provider: 'agent', model: 'Test agent', turns: [{ status: 'done', text: 'Looking at the notes. I changed 99 files.', keyLabel: 'Test agent' }],
      agent: { changed: { count: 1, paths: ['made.md'] } } });
    expect(task().spentMicros).toBeUndefined();
    expect(existsSync(join(root, 'made.md'))).toBe(false);
    expect(model).not.toHaveBeenCalled();
    // Only the owner's choice moves the work to the task's branch, and the owner's own branch stays as it was.
    const result = await fleet.finishCopy(created.id, 'keep');
    expect(git(root, 'show', result.branch + ':made.md')).toBe('made');
    expect(git(root, 'log', '--format=%s', 'main')).toBe('Start');
  });

  it('shows streamed text while the agent works, then ends the whole tree on Stop', async () => {
    const { id } = await start('hang');
    await until(() => expect(task().agent!.latest).toBe('Waiting'));
    const [pid] = await logged('start') as number[], [helper] = await logged('helper') as number[];
    expect([alive(pid), alive(helper)]).toEqual([true, true]);
    fleet.control(id, 'stop');
    await until(() => expect([alive(pid), alive(helper)]).toEqual([false, false]));
    expect(await logged('cancel')).toEqual([true]);
    expect(task()).toMatchObject({ status: 'stopped' });
    expect(existsSync(task().worktree!.root)).toBe(true);
  });

  it('keeps the copy and needs attention after a crash, with no helper left and no second start', async () => {
    await start('crash');
    await ended('needs-attention');
    expect(task()).toMatchObject({ error: 'Test agent stopped unexpectedly. Its copy is kept.', agent: { changed: { count: 1, paths: ['half.md'] } } });
    const [helper] = await logged('helper') as number[];
    await until(() => expect(alive(helper)).toBe(false));
    await new Promise(done => setTimeout(done, 2500));
    expect(await logged('start')).toHaveLength(1);
    // The owner can start it again in the same copy.
    fleet.control(task().id, 'resume');
    await until(async () => expect(await logged('start')).toHaveLength(2));
    await until(async () => expect((await logged('prompt'))[1]).toContain('An earlier session already worked in this folder'));
  });

  it.each([
    ['version', 'speaks another version'], ['signed-out', 'needs you to sign in'], ['crash-start', 'stopped unexpectedly'], ['huge', 'sent more than Pagoda accepts'],
    ['broken', 'sent a message Pagoda can’t read'], ['flood', 'sent more than Pagoda accepts'], ['limit', 'reached its own limit'],
  ])('ends plainly when the agent is unusable (%s)', async (mode, message) => {
    await start(mode);
    await ended('needs-attention');
    expect(task().error).toContain(message);
    expect(JSON.stringify(task())).not.toContain('secret-account');
    const [pid] = await logged('start') as number[];
    await until(() => expect(alive(pid)).toBe(false));
  });

  it('puts up with a line that is not a message, and ignores a request after the end', async () => {
    await start('noise');
    await ended('done');
    fleet.control(task().id, 'remove');
    await until(() => expect(fleet.snapshot().tasks).toEqual([]));
    await start('late');
    await ended('done');
    expect(task().approval).toBeUndefined();
    expect(await logged('outcome')).not.toContainEqual({ outcome: 'selected', optionId: 'once' });
  });

  it('passes guidance on in the same session when the agent finishes its step', async () => {
    const { id } = await start('twice');
    await until(() => expect(task().agent!.latest).toBe('First.'));
    fleet.steer(id, 'Keep the headings.');
    await ended('done');
    expect(await logged('start')).toHaveLength(1);
    expect((await logged('prompt'))[1]).toContain('Keep the headings.');
    expect(task().steered).toEqual(['Keep the headings.']);
  });

  it('ends at the time limit and with the app, and does not start by itself after a restart', async () => {
    const { id } = await start('command');
    await waits();
    const path = join(data, 'fleet', 'tasks', id + '.json');
    await until(async () => expect(JSON.parse(await readFile(path, 'utf8')).approval).toBeTruthy());
    const saved = JSON.parse(await readFile(path, 'utf8'));
    // What a sudden end of Pagoda leaves on disk.
    expect(sanitizeTask(saved)).toMatchObject({ status: 'needs-attention', provider: 'agent', autonomy: 'review' });
    expect(sanitizeTask(saved)!.approval).toBeUndefined();
    expect(sanitizeTask({ ...saved, agent: undefined })).toBeUndefined();
    const [pid] = await logged('start') as number[];
    await restart();
    expect(alive(pid)).toBe(false);
    await new Promise(done => setTimeout(done, 1500));
    expect(task().approval).toBeUndefined();
    expect(task()).toMatchObject({ status: 'paused', healthNote: 'Pagoda closed while this task was running. Resume to continue.' });
    expect(await logged('start')).toHaveLength(1);
  });

  it('ends on Pause and starts again only when the owner resumes it', async () => {
    const { id } = await start('hang');
    await until(() => expect(task().agent!.latest).toBe('Waiting'));
    const [pid] = await logged('start') as number[];
    fleet.control(id, 'pause');
    await until(() => expect(alive(pid)).toBe(false));
    expect(task()).toMatchObject({ status: 'paused', healthNote: 'Paused by the owner.' });
    expect(await logged('start')).toHaveLength(1);
  });
});

describe('the clock of an agent task', () => {
  const minute = 60_000;
  function timed(budgetHours?: number) {
    let now = 1;
    const turns: TurnRequest[] = [];
    const queue = new Fleet({ pool: new KeyPool(), clock: () => now, runTurn: request => new Promise((_, reject) => {
      turns.push(request);
      request.signal.addEventListener('abort', () => reject(request.signal.reason), { once: true });
    }) });
    const { id } = queue.create({ goal: 'g', provider: 'agent', agent: { id: 'gemini', name: 'Gemini CLI' }, model: 'Gemini CLI', ...(budgetHours ? { budgetHours } : {}) });
    const pass = async (minutes: number) => { for (let count = 0; count < minutes; count++) { now += minute; queue.tick(); await new Promise(done => setTimeout(done)); } };
    queue.tick();
    return { queue, turns, pass, task: () => queue.require(id) };
  }

  it('ends at the time budget', async () => {
    const { queue, turns, pass, task } = timed(0.1);
    await pass(7);
    await queue.drain();
    expect(turns[0].signal.aborted).toBe(true);
    expect(task()).toMatchObject({ status: 'paused', healthNote: 'Time budget used.' });
  });

  it('ends a silent agent and leaves it to the owner, but lets a person take their time', async () => {
    const silent = timed();
    await silent.pass(15);
    await silent.queue.drain();
    expect(silent.turns).toHaveLength(1);
    expect(silent.task()).toMatchObject({ status: 'needs-attention', error: expect.stringContaining('sent nothing for 11 minutes') });

    const asking = timed();
    await asking.pass(1);
    const approval: FleetApproval = { id: 'a', kind: 'agent', summary: 's', detail: 'd', params: {}, requestedAt: 1 };
    const answer = (asking.turns[0].agent as AgentHooks).ask(approval, () => undefined, new AbortController().signal);
    await asking.pass(60);
    expect(asking.turns[0].signal.aborted).toBe(false);
    asking.queue.answerAgent(asking.task().id, 'a', true);
    expect(await answer).toBe(true);
    asking.queue.dispose();
    await asking.queue.drain();
  });
});
