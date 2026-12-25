import { describe, expect, it } from 'vitest';
import { budgetUsedNote, spendCapNote, type FleetTask } from '../src/fleet-types';
import { needKind } from '../src/fleet-needs';
import { board, groupOf, steadyLine, summaryMs, workerColor, type Lines, type Places } from '../src/ui/fleet-board';

const task = (id: string, status: FleetTask['status'], extra: Partial<FleetTask> = {}): FleetTask => ({
  id, title: id, goal: 'g', provider: 'any', model: 'm', autonomy: 'review', maxTurns: 40, status, health: 'healthy', healthNote: '', checkpoint: '', turns: [],
  interventions: 0, stalls: 0, consecutiveErrors: 0, pendingNudge: '', createdAt: 1, updatedAt: 1, lastActivity: 1, ...extra,
});
const approval = (requestedAt: number) => ({ id: 'p' + requestedAt, kind: 'run_command' as const, summary: '', detail: '', params: {}, requestedAt });
const ids = (list: FleetTask[]) => list.map(item => item.id);

describe('the groups of the task list', () => {
  it('names why a task waits for its owner', () => {
    expect(needKind(task('a', 'needs-attention', { approval: approval(1) }))).toBe('approval');
    expect(needKind(task('a', 'needs-attention', { question: 'Which?' }))).toBe('question');
    expect(needKind(task('a', 'paused', { healthNote: spendCapNote }))).toBe('cap');
    expect(needKind(task('a', 'paused', { healthNote: budgetUsedNote }))).toBe('time');
    expect(needKind(task('a', 'needs-attention'))).toBe('look');
    for (const other of [task('a', 'paused'), task('a', 'running'), task('a', 'needs-attention', { error: 'Broke' })]) expect(needKind(other)).toBeUndefined();
  });

  it('keeps finished work up for review until it was seen, and a separate copy until it is kept or discarded', () => {
    const edited = task('a', 'done', { edited: ['a.ts'] }), copy = task('b', 'done', { worktree: { root: 'r', branch: 'b', source: 's' } });
    expect(groupOf(edited)).toBe('ready');
    expect(groupOf(edited, ['a'], 'a')).toBe('ready');
    expect(groupOf(edited, ['a'])).toBe('finished');
    expect(groupOf(copy, ['b'])).toBe('ready');
    expect(groupOf(task('c', 'done'))).toBe('finished');
    expect(groupOf(task('c', 'needs-attention', { error: 'Broke' }))).toBe('finished');
  });

  it('puts the longest wait first and the newest end first', () => {
    const groups = board([task('new', 'needs-attention', { approval: approval(90) }), task('old', 'needs-attention', { question: 'q', updatedAt: 20 }),
      task('early', 'done', { updatedAt: 5 }), task('late', 'stopped', { updatedAt: 50 })], new Map());
    expect(ids(groups.needs)).toEqual(['old', 'new']);
    expect(ids(groups.finished)).toEqual(['late', 'early']);
  });

  it('never moves a row for progress, only for a new state', () => {
    const places: Places = new Map();
    const working = (a: Partial<FleetTask>, b: Partial<FleetTask>) => ids(board([task('a', 'running', a), task('b', 'running', b)], places).working);
    expect(working({ lastActivity: 10 }, { lastActivity: 20 })).toEqual(['b', 'a']);
    expect(working({ lastActivity: 99 }, { lastActivity: 20 })).toEqual(['b', 'a']);
    expect(working({ lastActivity: 120, status: 'queued' }, { lastActivity: 110 })).toEqual(['b', 'a']);
    board([task('a', 'needs-attention', { question: 'q' }), task('b', 'running')], places);
    expect(working({ lastActivity: 130 }, { lastActivity: 140 })).toEqual(['a', 'b']);
    board([], places);
    expect(places.size).toBe(0);
  });
});

describe('a task row', () => {
  it('changes its line at most every 15 seconds, and at once with a new state', () => {
    const lines: Lines = new Map();
    expect(steadyLine(lines, 'a', 'working', 'One', 0)).toBe('One');
    expect(steadyLine(lines, 'a', 'working', 'Two', summaryMs - 1)).toBe('One');
    expect(steadyLine(lines, 'a', 'working', 'Three', summaryMs)).toBe('Three');
    expect(steadyLine(lines, 'a', 'finished', 'Four', summaryMs + 1)).toBe('Four');
  });

  it('gives a worker the same color every time', () => {
    expect(workerColor('fx-task-1')).toBe(workerColor('fx-task-1'));
    expect(new Set(Array.from({ length: 60 }, (_, index) => workerColor('task-' + index))).size).toBe(6);
  });
});
