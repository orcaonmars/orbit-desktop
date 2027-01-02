import { describe, expect, it, vi } from 'vitest';
import { steerLimits, type FleetTask } from '../src/fleet-types';
import { fleetView, PhoneHost, type FleetBridge, type HostDeps } from '../src/main/bridge/host';
import { fleetAnswerLimit, fleetQuestionLimit, parseRequest, ProtocolError, steerTextLimit } from '../src/main/bridge/protocol';

const raw = (value: unknown) => Buffer.from(JSON.stringify(value));

function task(overrides: Partial<FleetTask> = {}): FleetTask {
  return {
    id: 'task-1', title: 'Audit billing', goal: 'Audit the billing service', provider: 'any', model: 'model-a', autonomy: 'review',
    maxTurns: 200, status: 'running', health: 'healthy', healthNote: '', checkpoint: '', turns: [{ index: 1, at: 500, status: 'done' } as never],
    interventions: 0, stalls: 0, consecutiveErrors: 0, pendingNudge: '', createdAt: 100, ...overrides,
  } as unknown as FleetTask;
}

function hostWith(fleet?: FleetBridge) {
  return new PhoneHost({ fleet } as unknown as HostDeps);
}

describe('fleet requests from the phone', () => {
  it('parses a fleet start with defaults for provider and title', () => {
    expect(parseRequest(raw({ id: 4, type: 'fleet.start', goal: 'Check the invoices', model: 'model-a' })))
      .toEqual({ id: 4, type: 'fleet.start', goal: 'Check the invoices', model: 'model-a', provider: 'any' });
  });

  it('accepts just a proposed public page, never forwarding authorization or browser state', () => {
    const start = { id: 7, type: 'fleet.start', goal: 'Check the bulletin', model: 'sample', provider: 'ollama', readPage: 'https://example.com/news' };
    expect(parseRequest(raw({ ...start, approved: true, profile: 'demo', permission: 'allow' }))).toEqual(start);
    for (const bad of [{ provider: 'any' }, { readPage: 'http://localhost' }, { readPage: null }, { readPage: 1 },
      { workspace: 'work' }, { folder: 'project' }, { browse: 'allow' }, { autonomy: 'auto' }]) {
      expect(() => parseRequest(raw({ ...start, ...bad }))).toThrow(ProtocolError);
    }
  });

  it('keeps one-page review separate from explicitly shared folders', () => {
    const mixed = { id: 5, type: 'fleet.startShared', goal: 'Read', provider: 'ollama', model: 'local',
      folder: 'project', folderName: 'Project', readPage: 'https://example.com/news' };
    expect(() => parseRequest(raw(mixed))).toThrow(ProtocolError);
  });

  it('refuses a blank goal, a missing model and an unknown control action', () => {
    expect(() => parseRequest(raw({ id: 1, type: 'fleet.start', goal: '  ', model: 'm' }))).toThrow(ProtocolError);
    expect(() => parseRequest(raw({ id: 1, type: 'fleet.start', goal: 'x' }))).toThrow(ProtocolError);
    expect(() => parseRequest(raw({ id: 1, type: 'fleet.control', task: 'task-1', action: 'delete' }))).toThrow('Choose pause, resume or stop.');
  });

  it('parses guidance for a fleet task, with the same length limit as the desktop', () => {
    expect(parseRequest(raw({ id: 5, type: 'fleet.steer', task: 'task-1', text: 'Keep the API as it is.' })))
      .toEqual({ id: 5, type: 'fleet.steer', task: 'task-1', text: 'Keep the API as it is.' });
    expect(steerTextLimit).toBe(steerLimits.length);
    expect(() => parseRequest(raw({ id: 5, type: 'fleet.steer', task: 'task-1', text: '   ' }))).toThrow('guidance');
    expect(() => parseRequest(raw({ id: 5, type: 'fleet.steer', task: 'task-1', text: 'x'.repeat(steerTextLimit + 1) }))).toThrow('guidance');
    expect(() => parseRequest(raw({ id: 5, type: 'fleet.steer', task: '../x', text: 'Go on' }))).toThrow('task');
  });

  it('parses an answer to a fleet question, up to the length the fleet keeps', () => {
    expect(parseRequest(raw({ id: 6, type: 'fleet.answer', task: 'task-1', text: 'Use the staging database.' })))
      .toEqual({ id: 6, type: 'fleet.answer', task: 'task-1', text: 'Use the staging database.' });
    expect(() => parseRequest(raw({ id: 6, type: 'fleet.answer', task: 'task-1', text: ' ' }))).toThrow('answer');
    expect(() => parseRequest(raw({ id: 6, type: 'fleet.answer', task: 'task-1', text: 'x'.repeat(fleetAnswerLimit + 1) }))).toThrow('answer');
  });

  it('keeps the question revision as an opaque id and rejects malformed values', () => {
    const request = { id: 6, type: 'fleet.answer', task: 'task-1', text: 'Staging.', questionRevision: 'question-9' };
    expect(parseRequest(raw(request))).toEqual(request);
    for (const value of [0, '', 'abc def', null, 'q'.repeat(129)]) {
      expect(() => parseRequest(raw({ ...request, questionRevision: value }))).toThrow('question revision');
    }
  });

  it('parses pause, resume and stop for a fleet task', () => {
    expect(parseRequest(raw({ id: 2, type: 'fleet.control', task: 'task-1', action: 'pause' }))).toMatchObject({ type: 'fleet.control', action: 'pause' });
    expect(parseRequest(raw({ id: 3, type: 'fleet.list' }))).toEqual({ id: 3, type: 'fleet.list' });
  });
});

describe('fleet views for the phone', () => {
  it('shows only the fields a phone needs', () => {
    expect(Object.keys(fleetView(task())).sort()).toEqual(['goal', 'health', 'healthNote', 'id', 'maxTurns', 'model', 'provider', 'status', 'title', 'turns', 'updated'].sort());
    expect(fleetView(task())).toMatchObject({ id: 'task-1', turns: 1, updated: 500 });
    expect(fleetView(task({ budgetMs: 7_800_000, budgetUsedMs: 600_000 })).budget).toBe('2 h left');
    expect(fleetView(task({ budgetMs: 60_000, budgetUsedMs: 60_000 })).budget).toBe('Time budget used');
  });

  it('cannot list or control tasks in unshared folders', () => {
    const host = new PhoneHost({ allows: (folder: string) => folder === 'shared',
      fleet: { tasks: () => [task({workspace: 'private'}), task({id: 'two', workspace: 'shared'}),
        task({ id: 'copy', workspace: 'data/worktrees/c', worktree: { root: 'data/worktrees/c', branch: 'orbit/c-123456', source: 'shared' } }),
        task({ id: 'hidden-copy', workspace: 'data/worktrees/d', worktree: { root: 'data/worktrees/d', branch: 'orbit/d-123456', source: 'private' } })] } } as unknown as HostDeps);
    // A task in a separate copy is shared by the folder it was copied from.
    expect(host.fleetTasks().map(item => item.id)).toEqual(['two', 'copy']);
    expect(() => host.controlFleet('task-1', 'resume')).toThrow('not shared');
    expect(() => host.steerFleet('task-1', 'Go on')).toThrow('not shared');
  });

  it('shares grouped work by its chosen project only, with no new phone controls or checkout paths', () => {
    let allowed = true;
    const steer = vi.fn();
    const group = { id: 'plan', number: 1, total: 2, source: 'receipts', scope: 'docs', commit: 'base' };
    const host = new PhoneHost({ allows: (folder: string) => allowed && folder === group.source,
      fleet: { tasks: () => [task({ group, workspace: 'isolated-copy' })], steer } } as unknown as HostDeps);
    const [view] = host.fleetTasks();
    expect(view).not.toHaveProperty('group');
    expect(view).not.toHaveProperty('workspace');
    // Its place in the plan, without the project path, folder or commit.
    expect(view.plan).toEqual({ id: 'plan', number: 1, total: 2 });
    expect(JSON.stringify(view)).not.toMatch(/receipts|docs|base|isolated-copy/);
    host.steerFleet('task-1', 'Explain the total');
    expect(steer).toHaveBeenCalledWith('task-1', 'Explain the total');
    allowed = false;
    expect(host.fleetTasks()).toEqual([]);
    expect(() => host.steerFleet('task-1', 'Keep going')).toThrow('not shared');
    expect(steer).toHaveBeenCalledTimes(1);
  });

  it('sends guidance to a shared task and passes on why the fleet refused it', () => {
    const sent: string[] = [];
    const fleet = { tasks: () => [task()], start: async () => task(), control: () => undefined, answer: () => undefined,
      steer: (id: string, text: string) => {
        if (text === 'late') throw new Error('This task has ended. Start a new task instead.');
        sent.push(id + ':' + text);
      } } satisfies FleetBridge;
    const host = hostWith(fleet);
    host.steerFleet('task-1', 'Keep the API as it is.');
    expect(sent).toEqual(['task-1:Keep the API as it is.']);
    let refused: unknown;
    try { host.steerFleet('task-1', 'late'); } catch (error) { refused = error; }
    expect(refused).toBeInstanceOf(ProtocolError);
    expect(refused).toMatchObject({ code: 'denied', message: 'This task has ended. Start a new task instead.' });
    expect(() => hostWith().steerFleet('task-1', 'x')).toThrow('not running on this PC');
  });

  it('shows the question only while the task waits on it', () => {
    expect(fleetView(task({ status: 'needs-attention', question: 'Which database?' })).question).toBe('Which database?');
    expect(fleetView(task({ status: 'running', question: 'Which database?' })).question).toBeUndefined();
    expect(fleetView(task({ status: 'needs-attention' }))).not.toHaveProperty('question');
    expect(fleetView(task({ status: 'needs-attention', question: 'q'.repeat(3000) })).question).toHaveLength(fleetQuestionLimit);
  });

  it('answers a shared task and passes on why the fleet refused', () => {
    const sent: string[] = [];
    const fleet = { tasks: () => [task({ status: 'needs-attention', question: 'Which database?', questionRevision: 'rev1' })], start: async () => task(), control: () => undefined, steer: () => undefined,
      answer: (id: string, text: string, revision: string) => {
        expect(revision).toBe('rev1');
        if (text === 'twice') throw new Error('Choose a waiting question and enter your answer.');
        sent.push(id + ':' + text);
      } } satisfies FleetBridge;
    const host = hostWith(fleet);
    expect(() => host.answerFleet('task-1', 'Staging.')).toThrow('Update Pagoda');
    expect(() => host.answerFleet('task-1', 'Staging.', 'rev0')).toThrow('latest question');
    host.answerFleet('task-1', 'Staging.', 'rev1');
    expect(sent).toEqual(['task-1:Staging.']);
    expect(() => host.answerFleet('task-1', 'twice', 'rev1')).toThrow(expect.objectContaining({ code: 'denied', message: 'Choose a waiting question and enter your answer.' }));
    expect(() => host.answerFleet('other', 'Staging.')).toThrow('not shared');
  });

  it('does not offer an answer for partial previews or a pending desktop approval', () => {
    const waiting = task({ status: 'needs-attention', question: 'q'.repeat(1001), questionRevision: 'rev1' });
    const host = hostWith({ tasks: () => [waiting], answer: () => { throw new Error('Unexpected call'); } } as unknown as FleetBridge);
    expect(host.fleetTasks()[0]).not.toHaveProperty('questionRevision');
    expect(() => host.answerFleet(waiting.id, 'yes', 'rev1')).toThrow('latest question');
    waiting.approval = { id: 'review' } as FleetTask['approval'];
    waiting.question = 'Which folder?';
    expect(host.fleetTasks()[0]).not.toHaveProperty('question');
    expect(() => host.answerFleet(waiting.id, 'yes', 'rev1')).toThrow('latest question');
  });

  it('shortens long goals and notes', () => {
    const view = fleetView(task({ goal: 'g'.repeat(900), healthNote: 'n'.repeat(400) }));
    expect(view.goal).toHaveLength(500);
    expect(view.healthNote).toHaveLength(200);
  });

  it('lists, starts and controls fleet tasks through the fleet, and refuses when there is none', async () => {
    const calls: string[] = [];
    const fleet: FleetBridge = {
      tasks: () => [task()],
      start: async input => { calls.push('start:' + input.goal); return task({ id: 'task-2', goal: input.goal }); },
      control: (id, action) => { calls.push(action + ':' + id); },
      steer: () => undefined,
      answer: () => undefined,
    };
    const host = hostWith(fleet);
    expect(host.fleetTasks().map(item => item.id)).toEqual(['task-1']);
    expect((await host.startFleet({ goal: 'Check invoices', model: 'model-a', provider: 'any' })).id).toBe('task-2');
    host.controlFleet('task-1', 'pause');
    expect(calls).toEqual(['start:Check invoices', 'pause:task-1']);
    expect(() => hostWith().fleetTasks()).toThrow('not running on this PC');
  });
});
