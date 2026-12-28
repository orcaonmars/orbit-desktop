import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ safeStorage: {} }));
import { Fleet, type TurnResult } from '../src/main/fleet/fleet';
import { KeyPool } from '../src/main/fleet/keys';
import { idleSteps, markStep, stuckSteps } from '../src/main/fleet/monitor';
import { runStep } from '../src/main/fleet/steps';
import { Workspace } from '../src/main/workspace';

const read = (path: string, result = 'text of ' + path) => markStep('read_file', { path }, result);
const run = (command: string, output: string, state = 'failed') => markStep('run_command', { command }, 'Command ' + state + '.\n' + output);

describe('stuck steps', () => {
  it('spots a step that ran three times with the same result, whatever order its settings came in', () => {
    expect(stuckSteps([read('a'), read('a')])).toBeUndefined();
    expect(stuckSteps([read('a'), read('a'), read('a')])).toMatch(/three times/);
    const lines = [{ path: 'a', start: 1 }, { start: 1, path: 'a' }, { path: 'a', start: 1 }].map(params => markStep('read_file', params, 'x'));
    expect(stuckSteps(lines)).toMatch(/three times/);
  });

  it('spots two steps that alternate', () => {
    expect(stuckSteps([read('a'), read('b'), read('a')])).toBeUndefined();
    expect(stuckSteps([read('a'), read('b'), read('a'), read('b')])).toMatch(/alternating/);
  });

  it('spots a command that fails the same way again, even after other steps, and ignores how long it took', () => {
    expect(stuckSteps([run('npm test', '2 failed in 1.31s at 10:02:11'), read('a'), run('npm test', '2 failed in 1.4 s at 10:05:40')])).toMatch(/failed twice/);
  });

  it('raises no false alarm for work that moves on', () => {
    for (const steps of [
      [read('a', 'one'), read('a', 'two'), read('a', 'three')],
      [read('a'), read('b'), read('c'), read('a')],
      [read('a', '1'), read('b'), read('a', '2'), read('b')],
      [run('npm test', '3 failed in 1s'), run('npm test', '1 failed in 1s')],
      [run('npm test', 'All passed', 'completed'), read('a'), run('npm test', 'All passed', 'completed')],
      [run('npm test', 'broken'), run('npm run lint', 'broken')],
    ]) expect(stuckSteps(steps)).toBeUndefined();
  });
});

describe('a worker that only looks around', () => {
  const write = (path: string) => markStep('edit_file', { path, find: 'a', replace: 'b' }, 'Edited ' + path);
  const reads = (count: number) => Array.from({ length: count }, (_, index) => read('file ' + index));

  it('counts eight steps in a row without a change, and any change starts the count again', () => {
    expect(write('a').wrote).toBe(true);
    expect(read('a').wrote).toBeUndefined();
    expect(idleSteps(reads(7))).toBeUndefined();
    expect(idleSteps(reads(8))).toBe('The last 8 steps changed no file.');
    expect(idleSteps([...reads(8), write('a')])).toBeUndefined();
    expect(idleSteps([...reads(4), write('a'), ...reads(7)])).toBeUndefined();
  });

  const start = (group?: object) => {
    let turn = 0;
    const fleet = new Fleet({ pool: new KeyPool(), runTurn: async () => ({ text: '', tokens: 1, toolResult: 'text ' + ++turn, step: read('file ' + turn) }) });
    const task = fleet.create({ goal: 'Add the total', provider: 'lmstudio', model: 'm', maxTurns: 40 });
    if (group) task.group = { id: 'run', number: 1, total: 1, scope: 'src', source: '/project', commit: 'a'.repeat(40), ...group } as never;
    const step = async (count = 1) => { for (let index = 0; index < count; index++) { fleet.tick(); await fleet.drain(); } };
    return { task, step };
  };

  it('warns a lead worker after eight steps, and stops it after eight more', async () => {
    const { task, step } = start({ lead: true });
    await step(7);
    expect(task).toMatchObject({ status: 'queued', health: 'healthy' });
    await step();
    expect(task).toMatchObject({ status: 'queued', health: 'looping', healthNote: 'The last 8 steps changed no file.' });
    expect(task.pendingNudge).toContain('Make the change your part needs now');
    await step(7);
    expect(task.status).toBe('queued');
    await step();
    expect(task).toMatchObject({ status: 'needs-attention' });
    expect(task.error).toMatch(/changed no file.*after a warning/);
  });

  it('leaves scouts and the owner’s own tasks alone', async () => {
    for (const group of [{ lead: true, readOnly: true }, undefined]) {
      const { task, step } = start(group);
      await step(20);
      expect(task).toMatchObject({ status: 'queued', health: 'healthy' });
    }
  });
});

describe('a stuck task', () => {
  const start = (reply: (turn: number) => Partial<TurnResult>) => {
    let turn = 0;
    const fleet = new Fleet({ pool: new KeyPool(), runTurn: async () => ({ text: '', tokens: 1, ...reply(++turn) }) });
    const task = fleet.create({ goal: 'Tidy the notes', provider: 'lmstudio', model: 'm', maxTurns: 40 });
    const step = async (count = 1) => { for (let index = 0; index < count; index++) { fleet.tick(); await fleet.drain(); } };
    return { fleet, task, step };
  };
  const again = () => ({ toolResult: 'same text', step: read('a', 'same text') });

  it('gets one warning with the result, then waits for a decision, and starts fresh on Resume', async () => {
    const { fleet, task, step } = start(again);
    await step(2);
    expect(task).toMatchObject({ status: 'queued', health: 'healthy' });
    await step();
    expect(task).toMatchObject({ status: 'queued', health: 'looping' });
    expect(task.pendingNudge).toContain('same text');
    expect(task.pendingNudge).toContain('Do not repeat it.');
    await step(2);
    expect(task.status).toBe('queued');
    await step(3);
    expect(task).toMatchObject({ status: 'needs-attention', health: 'looping' });
    expect(task.turns).toHaveLength(6);
    expect(task.error).toMatch(/three times.*after a warning/);
    fleet.resume(task.id);
    await step(2);
    expect(task).toMatchObject({ status: 'queued', health: 'healthy' });
  });

  it('forgets an old warning once the task has moved on', async () => {
    const { task, step } = start(turn => turn <= 3 || turn > 20 ? again() : { toolResult: 'r' + turn, step: read('file ' + turn) });
    await step(23);
    expect(task).toMatchObject({ status: 'queued', health: 'looping' });
  });
});

describe('steps from real tools', () => {
  let folder: string;
  beforeEach(async () => { folder = await realpath(await mkdtemp(join(tmpdir(), 'orbit-stuck-'))); await writeFile(join(folder, 'a.md'), 'first\n'); });
  afterEach(() => rm(folder, { recursive: true, force: true, maxRetries: 3 }));

  it('marks a read by its call and result, and leaves questions and prose alone', async () => {
    const { id, directory } = await Workspace.open(folder);
    const take = (name: string, params: object) => runStep({ task: { id: 't', workspace: directory, workspaceId: id, autonomy: 'auto' } as never, text: '', signal: new AbortController().signal,
      userData: folder, calls: [{ id: 'c', name, arguments: JSON.stringify(params) }] } as never);
    const first = await take('read_file', { path: 'a.md' });
    expect(first.step).toEqual((await take('read_file', { path: 'a.md' })).step);
    expect(JSON.stringify(first.step)).not.toContain('first');
    await writeFile(join(folder, 'a.md'), 'second\n');
    const changed = await take('read_file', { path: 'a.md' });
    expect(changed.step!.call).toBe(first.step!.call);
    expect(changed.step!.result).not.toBe(first.step!.result);
    expect(await take('ask_user', { question: 'Which one?' })).toEqual({ question: 'Which one?' });
  });
});
