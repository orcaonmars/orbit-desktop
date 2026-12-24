import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FleetApproval, FleetTask } from '../src/fleet-types';
import { FleetNotices, noticeText, type FleetNotice } from '../src/main/fleet/notices';
import { noteEdit } from '../src/main/fleet/steps';
import { nativeText, setNativeLanguage } from '../src/main/native-text';

const task = (id: string, status: FleetTask['status'], extra: Partial<FleetTask> = {}): FleetTask => ({
  id, title: 'Task ' + id, goal: '', provider: 'any', model: 'm', autonomy: 'review', maxTurns: 40, status, health: 'healthy', healthNote: '',
  checkpoint: '', turns: [], interventions: 0, stalls: 0, consecutiveErrors: 0, pendingNudge: '', createdAt: 1, updatedAt: 1, lastActivity: 1, ...extra,
});
const approval = (id: string): FleetApproval => ({ id, kind: 'write_file', summary: 'Write notes.md', detail: '', params: {}, requestedAt: 1 });

function setup() {
  const tasks = new Map<string, FleetTask>(), sent: FleetNotice[] = [];
  const notices = new FleetNotices(id => tasks.get(id), notice => sent.push(notice));
  const set = (next: FleetTask) => { tasks.set(next.id, next); notices.observe([...tasks.values()]); };
  return { notices, sent, set };
}

describe('fleet notifications', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); setNativeLanguage('en'); });

  it('calls once for each thing a task waits for', () => {
    const { sent, set } = setup();
    set(task('a', 'running'));
    set(task('a', 'needs-attention', { approval: approval('1') }));
    set(task('a', 'needs-attention', { approval: approval('1') }));
    vi.advanceTimersByTime(5000);
    expect(sent).toEqual([{ kind: 'needs-you', title: 'Task a', action: 'Write notes.md' }]);
    set(task('a', 'running'));
    set(task('a', 'needs-attention', { question: 'Which file?', questionRevision: 'r' }));
    vi.advanceTimersByTime(5000);
    expect(sent[1]).toEqual({ kind: 'needs-you', title: 'Task a', action: 'Which file?' });
    set(task('b', 'needs-attention', { error: 'The model stopped responding.' }));
    vi.advanceTimersByTime(5000);
    expect(sent[2]).toEqual({ kind: 'failed', title: 'Task b', action: 'The model stopped responding.' });
    expect(sent).toHaveLength(3);
  });

  it('stays quiet for a step that was answered at once, for tasks from before the start, and after closing', () => {
    const { notices, sent, set } = setup();
    set(task('a', 'needs-attention', { approval: approval('1') }));
    set(task('a', 'running'));
    vi.advanceTimersByTime(5000);
    notices.load([task('old', 'needs-attention', { question: 'Which?', questionRevision: 'r' })]);
    set(task('old', 'needs-attention', { question: 'Which?', questionRevision: 'r' }));
    vi.advanceTimersByTime(5000);
    set(task('c', 'needs-attention', { approval: approval('2') }));
    notices.close();
    vi.advanceTimersByTime(5000);
    expect(sent).toEqual([]);
  });

  it('counts each changed file once, and takes an agent’s count from its copy', () => {
    const { notices, sent } = setup();
    const edited = task('a', 'done');
    for (const path of ['a.md', 'b.md', 'a.md']) noteEdit(edited, { path, before: null, after: '' });
    notices.done(edited);
    notices.done(task('b', 'done', { agent: { id: 'gemini', name: 'Gemini CLI', changed: { count: 7, paths: [] } } }));
    notices.done(task('c', 'done'));
    expect(sent.map(notice => nativeText(...noticeText(notice)))).toEqual(['Done · Task a · 2 files changed', 'Done · Task b · 7 files changed', 'Done · Task c']);
  });

  it('reads as state, task and action, in both languages and on one short line', () => {
    expect(nativeText(...noticeText({ kind: 'done', title: 'Tidy {1} notes', files: 1 }))).toBe('Done · Tidy {1} notes · 1 file changed');
    const ask: FleetNotice = { kind: 'needs-you', title: 'Tidy notes', action: 'Which\n\nfile? ' + 'x'.repeat(300) };
    expect(nativeText(...noticeText(ask))).toMatch(/^Needs you · Tidy notes · Which file\? x+…$/);
    expect(nativeText(...noticeText(ask)).length).toBeLessThan(160);
    setNativeLanguage('zh-CN');
    expect(nativeText(...noticeText({ kind: 'done', title: '笔记', files: 3 }))).toBe('已完成 · 笔记 · 更改了 3 个文件');
    expect(nativeText(...noticeText({ kind: 'failed', title: '笔记', action: 'No key.' }))).toBe('失败 · 笔记 · No key.');
  });
});
