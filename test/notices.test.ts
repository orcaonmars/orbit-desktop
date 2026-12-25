import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FleetApproval, FleetTask } from '../src/fleet-types';
import { FleetNotices, Notices, question, threadNotice, type Notice } from '../src/main/notices';
import type { NoticeSound, NoticeTarget, OwnerNotice, Thread } from '../src/shared';
import { noteEdit } from '../src/main/fleet/steps';
import { setNativeLanguage } from '../src/main/native-text';

const task = (id: string, status: FleetTask['status'], extra: Partial<FleetTask> = {}): FleetTask => ({
  id, title: 'Task ' + id, goal: '', provider: 'any', model: 'm', autonomy: 'review', maxTurns: 40, status, health: 'healthy', healthNote: '',
  checkpoint: '', turns: [], interventions: 0, stalls: 0, consecutiveErrors: 0, pendingNudge: '', createdAt: 1, updatedAt: 1, lastActivity: 1, ...extra,
});
const approval = (id: string): FleetApproval => ({ id, kind: 'write_file', summary: 'Write notes.md', detail: '', params: {}, requestedAt: 1 });

function setup() {
  const tasks = new Map<string, FleetTask>(), sent: Notice[] = [], answered: NoticeTarget[] = [];
  const notices = new FleetNotices(id => tasks.get(id), notice => sent.push(notice), target => answered.push(target));
  const set = (next: FleetTask) => { tasks.set(next.id, next); notices.observe([...tasks.values()]); };
  return { notices, sent, answered, set };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); setNativeLanguage('en'); });

describe('calls about Fleet tasks', () => {
  it('come once for each thing a task waits for, after six seconds', () => {
    const { sent, answered, set } = setup(), target = { task: 'a' };
    set(task('a', 'running'));
    set(task('a', 'needs-attention', { approval: approval('1') }));
    set(task('a', 'needs-attention', { approval: approval('1') }));
    vi.advanceTimersByTime(5_999);
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(60_000);
    expect(sent).toEqual([{ kind: 'needs-you', target, title: 'Task a', body: 'Write notes.md' }]);
    set(task('a', 'running'));
    expect(answered).toEqual([target]);
    set(task('a', 'needs-attention', { question: 'Which file?', questionRevision: 'r' }));
    vi.advanceTimersByTime(6_000);
    expect(sent[1]).toEqual({ kind: 'needs-you', target, title: 'Task a', body: 'Which file?' });
    set(task('a', 'needs-attention', { approval: { ...approval('2'), kind: 'run_command', params: { command: 'git push' } } }));
    vi.advanceTimersByTime(6_000);
    expect(sent[2].body).toEqual(['Run `{0}`?', 'git push']);
  });

  it('stay away for a step that was answered at once, for tasks from before the start, and after closing', () => {
    const { notices, sent, set } = setup();
    set(task('a', 'needs-attention', { approval: approval('1') }));
    set(task('a', 'running'));
    vi.advanceTimersByTime(10_000);
    notices.load([task('old', 'needs-attention', { question: 'Which?', questionRevision: 'r' })]);
    set(task('old', 'needs-attention', { question: 'Which?', questionRevision: 'r' }));
    vi.advanceTimersByTime(10_000);
    set(task('c', 'needs-attention', { approval: approval('2') }));
    notices.close();
    vi.advanceTimersByTime(10_000);
    expect(sent).toEqual([]);
  });

  it('tell the end of a run of 20 seconds or more, waiting included', () => {
    const { notices, sent, set } = setup();
    const end = (id: string, ms: number, extra: Partial<FleetTask> = {}) => { set(task(id, 'running')); vi.advanceTimersByTime(ms); notices.done(task(id, 'done', extra)); };
    end('short', 19_999);
    expect(sent).toEqual([]);
    const edited = task('a', 'done');
    for (const path of ['a.md', 'b.md', 'a.md']) noteEdit(edited, { path, before: null, after: '' });
    end('a', 20_000, { edited: edited.edited });
    end('b', 20_000, { agent: { id: 'gemini', name: 'Gemini CLI', changed: { count: 1, paths: [] } } });
    end('c', 20_000, { turns: [{ text: '**All** links work.\nSTATUS: DONE' } as FleetTask['turns'][number]] });
    expect(sent.map(notice => notice.body)).toEqual([['{0} files changed', '2'], ['1 file changed'], expect.stringMatching(/^\s*All\s+links work\.\s*$/)]);
    set(task('d', 'running'));
    vi.advanceTimersByTime(20_000);
    set(task('d', 'needs-attention', { error: 'The model stopped responding.' }));
    vi.advanceTimersByTime(6_000);
    expect(sent[3]).toEqual({ kind: 'failed', target: { task: 'd' }, title: 'Task d', body: 'The model stopped responding.' });
  });
});

describe('calls about chats', () => {
  const chat = (last: object, extra: object = {}) => ({ id: 't', title: 'Tide notes', steps: [], messages: [{ id: 'q', role: 'user', text: 'Hi', status: 'done' }, { id: 'r', role: 'assistant', text: 'See **[the guide](https://example.com)**.', status: 'done', ...last }], ...extra }) as unknown as Thread;
  it('come for long replies only, and never after Stop or while a step waits', () => {
    expect(threadNotice(chat({}), 19_999)).toBeUndefined();
    expect(threadNotice(chat({ status: 'cancelled' }), 60_000)).toBeUndefined();
    expect(threadNotice(chat({}, { steps: [{ id: 's', name: 'run_command', params: {}, status: 'pending' }] }), 60_000)).toBeUndefined();
    expect(threadNotice(chat({}), 20_000)).toMatchObject({ kind: 'done', target: { thread: 't' }, title: 'Tide notes', body: expect.stringMatching(/^See\s+the guide\s*\.$/) });
    expect(threadNotice(chat({ status: 'error', error: 'No key.' }), 20_000)).toMatchObject({ kind: 'failed', body: 'No key.' });
  });
  it('count the files of the last request', () => {
    const edit = (path: string, turn: string) => ({ id: path, name: 'edit_file', params: { path }, status: 'approved', checkpoint: true, turn, changes: [{ path, before: 'a', after: 'b' }] });
    expect(threadNotice(chat({}, { steps: [edit('old.md', 'before'), edit('a.md', 'q')] }), 20_000)?.body).toEqual(['1 file changed']);
  });
  it('ask the question itself', () => {
    expect(question({ name: 'run_command', params: { command: 'git  push' } })).toEqual(['Run `{0}`?', 'git push']);
    expect(question({ name: 'edit_file', params: { path: 'a.md' } })).toEqual(['Change {0}?', 'a.md']);
  });
});

describe('notifications', () => {
  function desk() {
    const now = { focused: false, sound: 'never' as NoticeSound };
    const toasts: { title: string; body: string; silent: boolean; closed: boolean; click: () => void }[] = [], inside: (OwnerNotice | undefined)[] = [], opened: NoticeTarget[] = [], beep = vi.fn();
    const notices = new Notices({ focused: () => now.focused, sound: () => now.sound, beep, open: target => opened.push(target), inside: (_target, notice) => inside.push(notice),
      system(text, click) { const toast = { ...text, closed: false, click }; toasts.push(toast); return { close() { toast.closed = true; } }; } });
    return { now, toasts, inside, opened, beep, notices };
  }
  const notice = (kind: Notice['kind'], target: NoticeTarget = { thread: 't' }): Notice => ({ kind, target, title: 'Tide notes', body: ['Run `{0}`?', 'git push'] });

  it('name the state and the task, then the action, in both languages', () => {
    const { toasts, notices } = desk();
    notices.show(notice('needs-you'));
    setNativeLanguage('zh-CN');
    notices.show({ ...notice('done', { task: 'a' }), title: 'x'.repeat(90), body: 'y '.repeat(300) });
    expect(toasts[0]).toMatchObject({ title: 'Needs you: Tide notes', body: 'Run `git push`?', silent: true });
    expect(toasts[1].title).toMatch(/^已完成：x{59}…$/);
    expect(toasts[1].body.length).toBeLessThanOrEqual(200);
  });

  it('replace the older one of the same work, open it on a click, and go away once it is seen', () => {
    const { now, toasts, opened, notices } = desk();
    notices.show(notice('done'));
    notices.show(notice('needs-you'));
    notices.show(notice('done', { task: 'a' }));
    expect(toasts.map(toast => toast.closed)).toEqual([true, false, false]);
    toasts[2].click();
    expect(opened).toEqual([{ task: 'a' }]);
    notices.viewing('t');
    expect(toasts[1].closed).toBe(false);
    now.focused = true;
    notices.seen();
    expect(toasts[1].closed).toBe(true);
  });

  it('stay away from what is on screen, and show inside the window for the rest', () => {
    const { now, toasts, inside, notices } = desk();
    now.focused = true;
    notices.viewing('t');
    notices.show(notice('done'));
    expect(inside).toEqual([]);
    notices.show(notice('done', { task: 'a' }));
    expect(inside).toEqual([expect.objectContaining({ title: 'Done: Tide notes' })]);
    notices.viewing('fleet');
    expect(inside[1]).toBeUndefined();
    notices.show(notice('done', { task: 'b' }));
    expect(inside).toHaveLength(2);
    expect(toasts).toEqual([]);
  });

  it('go away when the question is answered elsewhere, but a result stays', () => {
    const { toasts, notices } = desk();
    notices.show(notice('needs-you'));
    notices.show(notice('done', { task: 'a' }));
    notices.answered({ thread: 't' });
    notices.answered({ task: 'a' });
    expect(toasts.map(toast => toast.closed)).toEqual([true, false]);
  });

  it('make a sound only when asked to', () => {
    const { now, toasts, beep, notices } = desk();
    for (const sound of ['never', 'background', 'always'] as const) { now.sound = sound; now.focused = false; notices.show(notice('done')); now.focused = true; notices.show(notice('done')); }
    expect(toasts.map(toast => toast.silent)).toEqual([true, false, false]);
    expect(beep).toHaveBeenCalledTimes(1);
  });
});
