import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fleetLimits, type FleetKey, type FleetSchedule, type FleetSnapshot, type FleetTask } from '../src/fleet-types';
import { Fleet, fleetTaskStatus, formatBudget, planHandoffState } from '../src/ui/fleet';
import type { PlanAssistantHandoff } from '../src/ui/fleet-plan';
import * as zh from '../src/ui/locales/zh-CN';
import { chooseLanguage, languageChoice } from '../src/ui/locale';

// The fleet loads its data in effects, which never run in a server render. To show real data, each
// useState call in Fleet is given a starting value by its position. The first test checks that the
// order below still matches the source.
const seeds = vi.hoisted(() => ({ values: new Map<number, unknown>(), next: 0 }));
vi.mock('react', async importOriginal => {
  const actual = await importOriginal<typeof import('react')>();
  const useState = (initial: unknown) => {
    const index = seeds.next++;
    return actual.useState(seeds.values.has(index) ? seeds.values.get(index) : initial);
  };
  return { ...actual, default: { ...actual, useState }, useState };
});

const stateOrder = ['section', 'answers', 'snapshot', 'notice', 'busy', 'title', 'goal',
  'model', 'taskProvider', 'maxTurns', 'budgetHours', 'spendCap', 'open', 'now', 'folder', 'server', 'autonomy', 'autoAccepted', 'separate', 'browse', 'readPage', 'discarding', 'repeat', 'time', 'day', 'loadError', 'confirmation', 'announcement', 'details', 'assistantHandoff', 'agentId', 'agentBill', 'agents', 'opened'] as const;
type StateName = (typeof stateOrder)[number];

const noop = () => {};
const count = (html: string, needle: string) => html.split(needle).length - 1;

function render(state: Partial<Record<StateName, unknown>>, browsePages?: boolean) {
  seeds.values.clear();
  seeds.next = 0;
  for (const [name, value] of Object.entries(state)) seeds.values.set(stateOrder.indexOf(name as StateName), value);
  try { return renderToStaticMarkup(<Fleet close={noop} openSettings={noop} browsePages={browsePages}/>); }
  finally { seeds.values.clear(); seeds.next = 0; }
}

beforeEach(() => vi.stubGlobal('navigator', { language: 'en-GB' }));
afterEach(() => { seeds.values.clear(); seeds.next = 0; });

const key = (id: string, state: FleetKey['state'], extra: Partial<FleetKey> = {}): FleetKey => ({
  id, provider: 'openai', label: 'Key ' + id, mask: '…' + id.padStart(4, '0'), enabled: state !== 'disabled',
  requests: 12, tokens: 15_400, rateLimits: 0, failures: 0, state, ...extra,
});

const task = (id: string, status: FleetTask['status'], extra: Partial<FleetTask> = {}): FleetTask => ({
  id, title: 'Task ' + id, goal: 'Do the thing', provider: 'any', model: 'model-x', autonomy: 'review', maxTurns: 40,
  status, health: 'healthy', healthNote: '', checkpoint: '', turns: [], interventions: 0, stalls: 0, consecutiveErrors: 0,
  pendingNudge: '', createdAt: 1, updatedAt: 1, lastActivity: 1, ...extra,
});

const snapshot = (extra: Partial<FleetSnapshot> = {}): FleetSnapshot => ({
  now: 0, concurrency: 4, keys: [], tasks: [],
  totals: { keys: 3, ready: 2, cooling: 1, requests: 1_250, tokens: 2_500_000, rateLimits: 7, running: 1, queued: 2 }, ...extra,
});

function article(html: string, title: string) {
  const at = html.indexOf('<strong>' + title + '</strong>');
  const start = html.lastIndexOf('<article', at);
  return html.slice(start, html.indexOf('</article>', at));
}

describe('read-only handoff from an opted-in PC plan', () => {
  const handoff: PlanAssistantHandoff = { runId: 'returned-run-id', displayRevision: 'checked-preview-only',
    expectedTotal: 2, requestedAt: 20_000, confirmedAt: 20_100 };
  const run = { id: handoff.runId, goal: 'Same named plan', state: 'running' as const, total: 2, completed: 0 };
  const state = (goalRun: FleetSnapshot['goalRun'], tasks: FleetTask[] = []) => snapshot({ now: 20_200, goalRun, tasks });
  const decision = (id: string) => task('ask', 'needs-attention', {
    group: { id, number: 1, total: 2, scope: 'notes', source: '/example', commit: 'b'.repeat(40) },
    question: 'A private prompt', questionRevision: 'fixture-question',
  });

  it('has no default handoff and never recovers scope from the names or current run alone', () => {
    expect(render({ snapshot: state(run) })).not.toContain('data-plan-assistant-handoff');
    expect(render({ snapshot: state(run), section: 'plan', assistantHandoff: handoff })).not.toContain('data-plan-assistant-handoff');
    expect(planHandoffState(handoff, undefined, 20_150, false)).toBe('pending');
    expect(planHandoffState(handoff, snapshot({ now: 19_999, goalRun: run }), 20_210, false)).toBe('pending');
    expect(planHandoffState(handoff, undefined, 24_600, false)).toBe('unavailable');
    expect(planHandoffState(handoff, state({ ...run, id: 'different-plan' }), 20_210, false)).toBe('unavailable');
    expect(planHandoffState(handoff, state(undefined), 20_210, false)).toBe('unavailable');
    expect(planHandoffState(handoff, state(run), 20_210, false, true)).toBe('unavailable');
  });

  it('only uses fresh exact host statuses and sends people to the existing review or reports', () => {
    expect(planHandoffState(handoff, state(run, [decision('different-plan')]), 20_210, false)).toBe('running');
    expect(planHandoffState(handoff, state(run, [decision(run.id)]), 20_210, false)).toBe('needsReview');
    expect(planHandoffState(handoff, state({ ...run, state: 'complete', completed: 2 }), 20_210, false)).toBe('complete');
    expect(planHandoffState(handoff, state({ ...run, state: 'complete' }), 20_210, false)).toBe('unavailable');
    expect(planHandoffState(handoff, state({ ...run, state: 'stopped' }), 20_210, false)).toBe('stopped');
    expect(planHandoffState(handoff, state({ ...run, state: 'failed' }), 20_210, false)).toBe('failed');
    expect(planHandoffState(handoff, state({ state: 'interrupted' }), 20_210, false)).toBe('unavailable');
    expect(planHandoffState(handoff, state({ ...run, total: 3 }), 20_210, false)).toBe('unavailable');
    expect(planHandoffState(handoff, state(run), 20_210, true)).toBe('unavailable');
    expect(planHandoffState(handoff, state(run), 24_699, false)).toBe('running');
    expect(planHandoffState(handoff, state(run), 24_700, false)).toBe('unavailable');
    expect(planHandoffState(handoff, snapshot({ now: Infinity, goalRun: run }), 20_210, false)).toBe('unavailable');
    expect(planHandoffState(handoff, state(run), 20_199, false)).toBe('unavailable');
    expect(zh.default['This plan needs your input. See the review queue in Tasks.']).toBe('这份计划需要你处理。请查看任务列表中的待处理事项。');
  });
});

describe('fleet state seeding', () => {
  it('matches the order of state in the fleet source', () => {
    const source = readFileSync(resolve(__dirname, '..', 'src', 'ui', 'fleet.tsx'), 'utf8').replace(/\r\n/g, '\n');
    const body = source.slice(source.indexOf('export function Fleet('));
    expect([...body.matchAll(/const \[(\w+), \w+\] = useState/g)].map(match => match[1])).toEqual([...stateOrder]);
  });
});

describe('saved Fleet history', () => {
  it('shows the normal empty state only when no warning was reported', () => {
    expect(render({ snapshot: snapshot() })).toContain('No tasks yet');
    const unavailable = render({ snapshot: snapshot({ historyWarning: { kind: 'unavailable' } }) });
    expect(unavailable).toContain('<p class="fleet-note" role="status">Pagoda couldn’t read saved tasks.</p>');
    expect(unavailable).not.toContain('No tasks yet');
    const skipped = render({ snapshot: snapshot({ historyWarning: { kind: 'skipped', count: 1 } }) });
    expect(skipped).toContain('Pagoda couldn’t read one saved task.');
    expect(skipped).not.toContain('No tasks yet');
  });

  it('shows a counts-only warning alongside readable history', () => {
    const html = render({ snapshot: snapshot({ historyWarning: { kind: 'skipped', count: 2 }, tasks: [task('sample', 'done')] }) });
    expect(html).toContain('Pagoda couldn’t read 2 saved tasks.');
    expect(html).toContain('Task sample');
  });
});

describe('fleet web pages', () => {
  it('offers web pages for a new task only while they are on in Settings', () => {
    expect(render({ snapshot: snapshot(), section: 'create' })).not.toContain('name="browse"');
    const html = render({ snapshot: snapshot(), section: 'create', browse: 'ask' }, true);
    expect(html).toContain('<legend>Web pages</legend>');
    expect(count(html, 'name="browse"')).toBe(4);
    expect(html).toContain('Open pages, ask me first');
    const daily = render({ snapshot: snapshot(), section: 'create', repeat: 'daily', browse: 'read' }, true);
    expect(count(daily, 'name="browse"')).toBe(2);
    expect(daily).toContain('Each run waits for a new review on this PC.');
    expect(daily).toContain('Choose a specific built-in provider');
    expect(daily).not.toContain('Open pages without asking');
    expect(daily).not.toContain('Open pages, ask me first');
    const withFolder = render({ snapshot: snapshot(), section: 'create', repeat: 'daily', folder: 'work' }, true);
    expect(withFolder).not.toContain('name="browse"');
  });

  it('shows the page, selected recipient and one-use choices on the desktop only', () => {
    const readPage = 'https://example.com/news';
    const row = task('a', 'needs-attention', { readPage, approval: { id: 'decision', kind: 'browse_page',
      summary: 'Read one public page', detail: readPage + '\nShare public text with ollama / sample.', params: {}, requestedAt: 1 } });
    const html = render({ snapshot: snapshot({ tasks: [row] }), section: 'tasks' }, true);
    expect(html).toContain('Read and share once');
    expect(html).toContain('Decline and stop');
    expect(html).toContain(readPage);
    expect(html).toContain('ollama / sample');
  });
});

describe('current manual Fleet plan progress', () => {
  const goalRun = { id: 'current-plan', state: 'running' as const, goal: 'Sample plan', completed: 0, total: 3 };
  const group = (number: number, id = goalRun.id, total = goalRun.total) =>
    ({ id, number, total, scope: 'notes', source: '/example', commit: 'a'.repeat(40) });
  const finished = task('finished', 'done', { group: group(1) });
  const awaiting = task('awaiting', 'needs-attention', { group: group(2),
    approval: { id: 'review', kind: 'write_file', summary: 'Review this copy edit', detail: 'Sample text', params: {}, requestedAt: 1 },
  });

  it('updates from verified rows before a wave finishes without hiding the next review', () => {
    const working = { ...finished, status: 'running' as const };
    const first = render({ snapshot: snapshot({ goalRun, tasks: [working, awaiting] }) });
    expect(first).toContain('<p role="status">Plan · 0 of 3 tasks finished</p>');
    const progressed = render({ snapshot: snapshot({ goalRun, tasks: [finished, awaiting] }) });
    expect(progressed).toContain('<p role="status">Plan · 1 of 3 tasks finished</p>');
    expect(progressed).toContain('Review this copy edit');
    expect(progressed).toContain('<span>Edit once</span>');
    expect(progressed).not.toContain('Combine into a goal branch');
  });

  it('does not count other plans, duplicate numbers, failed or invalid rows as more success', () => {
    const tasks = [finished, { ...finished, id: 'duplicate' }, task('old', 'done', { group: group(2, 'old-plan') }),
      task('ordinary', 'done'), task('failed', 'needs-attention', { group: group(3), error: 'Synthetic failure' }),
      task('wrong-total', 'done', { group: group(2, goalRun.id, 4) }),
      task('invalid-number', 'done', { group: group(4) })];
    const html = render({ snapshot: snapshot({ goalRun, tasks }) });
    expect(html).toContain('<p role="status">Plan · 1 of 3 tasks finished</p>');
  });

  it('does not present cached, conflicting, or missing confirmed rows as current progress', () => {
    const snapshotWithProgress = snapshot({ goalRun, tasks: [finished, awaiting] });
    const stale = render({ snapshot: snapshotWithProgress, loadError: 'Could not refresh' });
    expect(stale).toContain('<p role="status">Plan progress unavailable.</p>');
    expect(stale).not.toMatch(/Plan · \d+ of \d+ tasks finished/);
    const conflicting = snapshot({ goalRun, tasks: [finished, { ...finished, id: 'conflict', status: 'paused' }] });
    expect(render({ snapshot: conflicting })).toContain('<p role="status">Plan progress unavailable.</p>');
    const missing = snapshot({ goalRun: { ...goalRun, completed: 1 }, tasks: [awaiting] });
    expect(render({ snapshot: missing })).toContain('<p role="status">Plan progress unavailable.</p>');
    expect(render({ snapshot: snapshot() })).not.toMatch(/Plan ·|Plan progress unavailable/);
  });

  it('makes progress unavailable when one task ID claims two valid plan numbers', () => {
    const data = snapshot({ goalRun, tasks: [finished, { ...finished, group: group(3) }, awaiting] });
    const html = render({ snapshot: data });
    expect(html).toContain('<p role="status">Plan progress unavailable.</p>');
    expect(html).not.toMatch(/Plan · \d+ of \d+ tasks finished/);
    expect(html).toContain('Review this copy edit');
    expect(html).toContain('<span>Edit once</span>');
  });

  it.each([
    [{ approval: { ...awaiting.approval!, id: 'additional-review' } }, 'Permission for Task finished'],
    [{ question: 'Which sample should be used?', questionRevision: 'question-revision' }, 'Which sample should be used?'],
    [{ error: 'Synthetic conflicting error' }, 'Synthetic conflicting error'],
  ] as const)('does not count a done row with a contradictory pending issue (%j)', (extra, detail) => {
    const contradictory = { ...finished, ...extra };
    const html = render({ snapshot: snapshot({ goalRun, tasks: [contradictory, awaiting] }) });
    expect(html).toContain('<p role="status">Plan progress unavailable.</p>');
    expect(html).not.toMatch(/Plan · \d+ of \d+ tasks finished/);
    expect(html).toContain(detail);
    expect(html).toContain('Review this copy edit');
    expect(html).toContain('<span>Edit once</span>');
  });

  it('renders the same verified and unavailable statuses in Simplified Chinese', async () => {
    const previous = languageChoice();
    vi.stubGlobal('localStorage', { setItem: vi.fn() });
    try {
      await chooseLanguage('zh-CN');
      const data = snapshot({ goalRun, tasks: [finished, awaiting] });
      const current = render({ snapshot: data });
      expect(current).toContain('<p role="status">计划：已完成 1/3 项任务</p>');
      expect(current).not.toContain('tasks finished');
      expect(render({ snapshot: data, loadError: 'Could not refresh' })).toContain('暂时无法查看计划进度。');
    } finally {
      await chooseLanguage(previous);
      vi.unstubAllGlobals();
    }
  });
});

describe('current manual Fleet plan reviews', () => {
  const running = { id: 'active-plan', state: 'running' as const, completed: 0, total: 3 };
  const group = (number: number, id = running.id) =>
    ({ id, number, total: running.total, scope: 'notes', source: '/example', commit: 'b'.repeat(40) });
  const review = { id: 'review', kind: 'write_file' as const, summary: 'Review the sample', detail: 'Sample only', params: {}, requestedAt: 1 };
  const approving = task('active-review', 'needs-attention', { group: group(1), approval: review });
  const asking = task('active-question', 'needs-attention', { group: group(2), question: 'Which sample?', questionRevision: 'question-1' });
  const extract = (html: string) => html.match(/<details data-plan-reviews=""[^>]*>[\s\S]*?<\/details>/)?.[0] ?? '';
  const queue = (tasks: FleetTask[], goalRun: FleetSnapshot['goalRun'] = running, loadError = '') =>
    extract(render({ snapshot: snapshot({ goalRun, tasks }), loadError }));

  it('starts closed and only points to pending questions and approvals belonging to the current plan', () => {
    const old = task('old-review', 'needs-attention', { group: group(3, 'old-plan'), approval: review });
    const unrelated = task('ordinary-review', 'needs-attention', { approval: review });
    const html = render({ snapshot: snapshot({ goalRun: running, tasks: [asking, old, unrelated, approving] }) });
    const reviews = extract(html);
    expect(reviews).toContain('What needs me in this plan?');
    expect(reviews).not.toMatch(/<details[^>]*\bopen/);
    expect(reviews).toContain('Task 1 · Needs you');
    expect(reviews).toContain('Task 2 · Has a question for you');
    expect(reviews).toContain('Go to task 1');
    expect(reviews).toContain('Go to task 2');
    expect(reviews.indexOf('Go to task 1')).toBeLessThan(reviews.indexOf('Go to task 2'));
    expect(reviews).not.toMatch(/Go to task 3|Which sample\?|Sample only|<kbd/);
    expect(html).toContain('Permission for Task old-review');
  });

  it('distinguishes fresh empty, pending data unavailable, terminal and replaced plans', () => {
    const empty = 'Nothing in this plan needs you right now.';
    const unavailable = 'Plan reviews unavailable.';
    expect(extract(render({}))).toBe('');
    expect(queue([approving], { ...running, state: 'stopped' })).toBe('');
    expect(queue([approving], { ...running, id: 'replacement' })).toContain(empty);
    expect(queue([approving], { ...running, id: 'replacement' })).not.toContain('Go to task');
    expect(queue([])).toContain(empty);
    const snapshotWithoutRows = { ...snapshot({ goalRun: running }), tasks: undefined };
    const missing = render({ snapshot: snapshotWithoutRows });
    expect(extract(missing)).toContain(unavailable);
    expect(extract(missing)).not.toMatch(/Go to task|No approvals/);
    expect(missing).toContain('Plan progress unavailable.');
    expect(queue([approving], running, 'Could not refresh')).toContain(unavailable);
    expect(queue([approving], running, 'Could not refresh')).not.toMatch(/Go to task|No approvals/);
    expect(queue([approving], { ...running, completed: 1 })).toContain(unavailable);
    expect(queue([approving, { ...asking, group: group(1) }])).toContain(unavailable);
    expect(queue([approving, { ...approving, group: group(3, 'old-plan') }])).toContain(unavailable);
    expect(queue([{ ...asking, questionRevision: undefined }])).toContain(unavailable);
  });

  it('localizes the queue, pending labels, links and empty state in Simplified Chinese', async () => {
    const previous = languageChoice();
    vi.stubGlobal('localStorage', { setItem: vi.fn() });
    try {
      await chooseLanguage('zh-CN');
      const html = queue([approving, asking]);
      expect(html).toContain('这个计划中有哪些任务需要我处理？');
      expect(html).toContain('等你处理');
      expect(html).toContain('有问题等你回答');
      expect(html).toContain('前往任务 2');
      expect(queue([])).toContain('这个计划目前没有需要你处理的事项。');
      expect(queue([approving], running, 'Could not refresh')).toContain('暂时无法查看计划中待处理的事项。');
    } finally {
      await chooseLanguage(previous);
      vi.unstubAllGlobals();
    }
  });
});

describe('fleet totals', () => {
  it('shows a confirmation calmly, not as an alert', () => {
    const html = render({ snapshot: snapshot(), confirmation: 'Added 2 keys.' });
    expect(html).toContain('<p class="fleet-confirmation" role="status">Added 2 keys.</p>');
    expect(html).not.toContain('role="alert"');
  });
  it('offers a key saved in Settings when the pool is empty', () => {
    const one = render({ snapshot: snapshot({ savedKeys: [{ connectionId: 'c1', provider: 'openrouter', name: 'OpenRouter', mask: '662e' }] }) });
    expect(one).toContain('The key you saved for OpenRouter in Settings can run tasks here too.');
    expect(one).toContain('>Use this key</button>');
    const two = render({ snapshot: snapshot({ savedKeys: [
      { connectionId: 'c1', provider: 'openrouter', name: 'OpenRouter', mask: '662e' },
      { connectionId: 'c2', provider: 'openai', name: 'OpenAI', mask: 'ab12' }] }) });
    expect(two).toContain('Keys you saved in Settings can run tasks here too.');
    expect(two).toContain('>Choose keys</button>');
    const pooled = render({ snapshot: snapshot({ keys: [key('k1', 'ready')], savedKeys: [{ connectionId: 'c1', provider: 'openrouter', name: 'OpenRouter', mask: '662e' }] }) });
    expect(pooled).not.toContain('fleet-offer');
    expect(render({ snapshot: snapshot() })).not.toContain('fleet-offer');
  });
  it('shows placeholders before the first snapshot', () => {
    const html = render({});
    expect(html).toContain('<span>Running</span><strong>…</strong>');
    expect(html).toContain('<span>Keys ready</span><strong>…</strong>');
    expect(html).toContain('<span>Queued</span><strong>…</strong>');
    expect(html).not.toContain('No tasks yet');
    expect(html).not.toContain('Choose New task to use');
    expect(html).not.toContain('class="fleet-track"');
  });

  it('shows a real capacity track without a decorative zero or excess arc', () => {
    const quarter = render({ snapshot: snapshot() });
    expect(quarter).toContain('stroke-dasharray="25 100"');
    expect(quarter).toContain('aria-controls="fleet-totals" aria-expanded="false">Details');
    const noCapacity = render({ snapshot: snapshot({ concurrency: 0 }) });
    expect(noCapacity).not.toMatch(/NaN|Infinity|pathLength="100"/);
    const full = render({ snapshot: snapshot({ totals: { ...snapshot().totals, running: 8 } }) });
    expect(full).toContain('stroke-dasharray="100 100"');
    expect(full).toContain('<strong>8 of 4</strong>');
  });

  it('does not treat a failed initial request as an empty list or a live count', () => {
    const html = render({ loadError: 'Could not connect.' });
    expect(html).toContain('<span>Queued</span><strong>Unknown</strong>');
    expect(html).not.toContain('No tasks yet');
    expect(html).toContain('>Try again</button>');
    expect(render({ snapshot: snapshot(), loadError: 'Retrying.' })).toContain('Showing the last update.');
  });

  it('puts task intent before optional controls and keeps limits readable when collapsed', () => {
    const html = render({ section: 'create', maxTurns: 8, repeat: 'daily', time: '17:30', budgetHours: '2' });
    expect(html).not.toContain('class="fleet-summary"');
    const disclosure = html.indexOf('<summary>Title, limits and schedule');
    expect(disclosure).toBeGreaterThan(html.indexOf('class="fleet-goal"'));
    expect(html.indexOf('Turn limit')).toBeGreaterThan(disclosure);
    expect(html).toContain('8 turns · 2 h · Every day at 17:30');
    expect(render({ section: 'create', budgetHours: '-1' })).toContain('Check the time budget');
  });

  it('keeps all six metrics, but not task controls, behind one Details button', () => {
    const sample = snapshot({ tasks: [task('a', 'running')] });
    for (const details of [false, true]) {
      const html = render({ snapshot: sample, details });
      expect(html).toContain(`aria-controls="fleet-totals" aria-expanded="${details}">Details`);
      const totals = html.slice(html.indexOf('id="fleet-totals"'), html.indexOf('class="fleet-task-list"'));
      expect(totals.includes('hidden=""')).toBe(!details);
      expect(count(totals, 'class="fleet-stat"')).toBe(6);
      expect(totals).not.toContain('Stop Task a');
      expect(html).toContain('aria-keyshortcuts="Control+X"><span>Stop</span><span class="visually-hidden"> Task a</span><kbd aria-hidden="true">Ctrl+X</kbd></button>');
    }
  });

  it('shows running, queued, key and usage totals in short numbers', () => {
    const html = render({ snapshot: snapshot() });
    expect(html).toContain('<span>Running</span><strong>1 of 4</strong>');
    expect(html).toContain('<span>Queued</span><strong>2</strong>');
    expect(html).toContain('<span>Keys ready</span><strong>2 of 3</strong>');
    expect(html).toContain('<span>Requests</span><strong>1.3K</strong>');
    expect(html).toContain('<span>Tokens</span><strong>2.5M</strong>');
    expect(html).toContain('<span>Rate limits</span><strong>7</strong>');
    expect(html).not.toContain('Loading tasks…');
  });

  it('is a list of five tabs, with New task as the one main button', () => {
    const html = render({ snapshot: snapshot(), section: 'plan' });
    expect([...html.matchAll(/role="tab" id="fleet-tab-(\w+)"[^>]*>([^<]*)</g)].map(match => [match[1], match[2]])).toEqual([
      ['tasks', 'Tasks'], ['lead', 'Lead'], ['plan', 'Plan'], ['schedules', 'Schedules'], ['pulls', 'Pull requests']]);
    expect(html).toContain('data-fleet="plan" aria-selected="true" aria-controls="fleet-panel" tabindex="0"');
    expect(count(html, 'aria-selected="true"')).toBe(1);
    expect(count(html, 'tabindex="0"')).toBe(1);
    expect(html).toContain('id="fleet-panel" role="tabpanel" aria-labelledby="fleet-tab-plan"');
    expect(html).toContain('<button class="primary">New task</button>');
    // The form is not one of the tabs, so none is selected and the button that opened it is gone.
    const form = render({ snapshot: snapshot(), section: 'create' });
    expect(form).not.toContain('aria-selected="true"');
    expect(form).not.toContain('role="tabpanel"');
    expect(form).not.toContain('>New task</button>');
    expect(form).toContain('data-fleet="tasks" aria-selected="false" tabindex="0"');
  });

  it('shows a load failure and a notice as alerts', () => {
    const html = render({ loadError: 'Pagoda could not read the fleet.', notice: 'Added 2 keys.' });
    expect(html).toContain('Pagoda could not read the fleet.');
    expect(html).toContain('Added 2 keys.');
    expect(count(html, 'role="alert"')).toBe(2);
    expect(html).not.toContain('Loading tasks…');
  });
});

describe('fleet tasks', () => {
  it('explains an empty list once loaded', () => {
    const html = render({ snapshot: snapshot() });
    expect(html).toContain('Start a task to run work in a copy of your project.');
  });

  it('sorts tasks into what needs you, what to review, what is working and what is finished', () => {
    const rows = [
      task('done', 'done'), task('first', 'running'), task('waiting', 'waiting-key'), task('paused', 'paused'),
      task('question', 'needs-attention', { question: 'Which day?', questionRevision: 'r1' }),
      task('second', 'running'), task('review', 'needs-attention', { approval: { id: 'p', kind: 'browse_page',
        summary: 'Read one page', detail: 'One public page', params: {}, requestedAt: 1 } }),
      task('retry', 'needs-attention'), task('queued', 'queued'), task('stop', 'stopped'),
    ];
    const received = [...rows];
    const html = render({ snapshot: snapshot({ tasks: rows }) });
    expect([...html.matchAll(/<h3 id="fleet-group-(\w+)">([^<]+) <span>(\d+)<\/span>/g)].map(match => match.slice(1))).toEqual([
      ['needs', 'Needs you', '3'], ['working', 'Working', '5'], ['finished', 'Finished', '2']]);
    expect([...html.matchAll(/<strong>Task (\w+)<\/strong>/g)].map(match => match[1])).toEqual([
      'question', 'review', 'retry', 'first', 'waiting', 'paused', 'second', 'queued', 'done', 'stop',
    ]);
    expect(rows).toEqual(received);
    expect(count(html, 'role="progressbar"')).toBe(5);
    expect(article(html, 'Task question')).toContain('<b>Question</b>');
    expect(article(html, 'Task review')).toContain('<b>Permission</b>');
    expect(article(html, 'Task retry')).toContain('<b>Needs you</b>');
    expect(article(html, 'Task waiting')).toContain('<b>Waiting for a key</b>');
    expect(article(html, 'Task stop')).toContain('<b>Stopped</b>');
    expect(article(html, 'Task question')).toContain('Which day?');
    expect(article(html, 'Task review')).toContain('<span>Don’t allow</span>');
  });

  it('names distinct queue, start and stop states for screen readers as well as sighted readers', () => {
    const html = render({ snapshot: snapshot({ tasks: [
      task('next', 'queued'), task('key', 'waiting-key'), task('run', 'running'), task('halt', 'stopped'),
    ] }) });
    for (const [id, status] of Object.entries({ next: 'Queued', key: 'Waiting for a key', run: 'Working', halt: 'Stopped' })) {
      const row = article(html, 'Task ' + id);
      expect(row).toContain(`id="fleet-task-${id}-status">${status}</span>`);
      expect(row).toContain(`<b>${status}</b>`);
    }
  });

  it('tracks actual turns rather than completion, even for early finishes and extra turns', () => {
    const turn = { index: 1, at: 1, keyLabel: 'Local', nudge: '', status: 'done' as const, text: '', tokens: 1 };
    const html = render({ snapshot: snapshot({ tasks: [
      task('zero', 'running'), task('early', 'running', { turns: [turn], maxTurns: 4 }),
      task('extra', 'running', { turns: [turn, { ...turn, index: 2 }], maxTurns: 1 }),
    ] }) });
    const zero = article(html, 'Task zero');
    expect(zero).toContain('aria-valuenow="0"');
    expect(zero).not.toContain('class="fleet-arc-tip"');
    const early = article(html, 'Task early');
    expect(early).toContain('aria-label="Turn budget used for Task early"');
    expect(early).toContain('aria-valuemin="0" aria-valuemax="4" aria-valuenow="1" aria-valuetext="1 of 4 turns"');
    expect(early).toContain('stroke-dashoffset="75"');
    // A finished task has no ring. Its details still say how many turns it took.
    const finished = article(render({ snapshot: snapshot({ tasks: [task('over', 'done', { turns: [turn], maxTurns: 4 })] }), open: 'over' }), 'Task over');
    expect(finished).not.toContain('progressbar');
    expect(finished).toContain('id="fleet-budget-over">1 of 4 turns</p>');
    expect(html).not.toContain('fleet-arc-pulse');
    const extra = article(html, 'Task extra');
    expect(extra).toContain('aria-valuemax="1" aria-valuenow="1" aria-valuetext="2 turns · limit 1"');
    expect(extra).toContain('stroke-dashoffset="0"');
    expect(article(render({ snapshot: snapshot({ tasks: [task('a', 'running')] }), loadError: 'Offline' }), 'Task a'))
      .toContain('aria-valuetext="Last update: 0 of 40 turns"');
  });

  it.each([0, -1, Infinity, NaN, 1.5, undefined])('leaves a missing or invalid limit (%s) indeterminate', maxTurns => {
    const html = render({ snapshot: snapshot({ tasks: [task('a', 'running', { maxTurns })] }) });
    const row = article(html, 'Task a');
    expect(row).toContain('role="progressbar"');
    expect(row).toContain('aria-valuetext="0 turns · limit unknown"');
    expect(row).not.toMatch(/aria-value(?:now|min|max)|NaN|Infinity|undefined|fleet-arc-value|fleet-arc-tip/);
  });

  it('offers the right controls for each status', () => {
    const statuses: FleetTask['status'][] = ['queued', 'waiting-key', 'running', 'paused', 'needs-attention', 'done', 'stopped'];
    const html = render({ snapshot: snapshot({ tasks: statuses.map(status => task(status, status)) }) });
    expect(html).toContain('Tasks that need you are listed first.');
    // One next step stays in the row. Everything else is in its menu.
    const row = (status: string) => article(html, 'Task ' + status).match(/<span class="fleet-row-actions">(.*?)<details class="message-menu fleet-menu">.*?<div class="flyout">(.*?)<\/div>/)!;
    const names = (part: string) => [...part.matchAll(/<button [^>]*>(?:<span>)?([^<]+)(?:<\/span><span class="visually-hidden"> Task [\w-]+<\/span><kbd [^>]*>[^<]+<\/kbd>)?<\/button>/g)].map(match => match[1]);
    const buttons = (status: string) => [names(row(status)[1]), names(row(status)[2])];
    for (const status of ['queued', 'waiting-key', 'running']) expect(buttons(status)).toEqual([[], ['Pause', 'Stop', 'Remove']]);
    expect(buttons('paused')).toEqual([['Resume'], ['Stop', 'Remove']]);
    expect(buttons('needs-attention')).toEqual([['Resume'], ['Stop', 'Remove']]);
    expect(buttons('done')).toEqual([[], ['Remove']]);
    expect(buttons('stopped')).toEqual([['Resume'], ['Remove']]);
  });

  it('tones and labels each task by its watch state', () => {
    const html = render({ snapshot: snapshot({ tasks: [
      task('a', 'running'), task('b', 'done'), task('c', 'needs-attention'), task('d', 'paused'), task('f', 'needs-attention', { error: 'The model stopped responding.' }),
      task('e', 'running', { turns: [{ index: 1, at: 1, keyLabel: 'Key 1', nudge: '', status: 'stalled', text: '', tokens: 0 }] }),
    ] }) });
    expect(html).toContain('<article role="listitem" class="fleet-task live" aria-labelledby="fleet-task-a-title fleet-task-a-status">');
    expect(article(html, 'Task a')).toContain('<b>Working</b>');
    expect(html).toContain('<article role="listitem" class="fleet-task done"');
    expect(article(html, 'Task b')).toContain('<b>Done</b>');
    expect(html).toContain('<article role="listitem" class="fleet-task review"');
    expect(article(html, 'Task c')).toContain('<b>Needs you</b>');
    expect(article(html, 'Task d')).toContain('<b>Paused</b>');
    expect(html).toContain('<article role="listitem" class="fleet-task failed"');
    expect(article(html, 'Task f')).toContain('<b>Failed</b>');
    expect(article(html, 'Task e')).toContain('<b>Working</b>');
    expect(article(html, 'Task e')).toContain('A step returned nothing, so Pagoda restarted the task.');
  });

  it('keeps the row short and opens the rest from its title', () => {
    const one = snapshot({ tasks: [task('a', 'running', { workspace: 'C:\\work', checkpoint: 'Halfway' })] });
    const closed = article(render({ snapshot: one }), 'Task a'), shown = article(render({ snapshot: one, open: 'a' }), 'Task a');
    expect(closed).toContain('aria-level="4" id="fleet-task-a-title" tabindex="-1"><button type="button" class="fleet-open" aria-expanded="false"><strong>Task a</strong></button>');
    expect(closed).toContain('<p class="fleet-line">Do the thing</p>');
    for (const part of ['C:\\work', 'Halfway', 'Add guidance', 'No turns yet.']) { expect(closed).not.toContain(part); expect(shown).toContain(part); }
    expect(shown).toContain('aria-expanded="true" aria-controls="fleet-task-a-details"');
  });

  it('uses a singular turn limit and offers Resume only when more turns are possible', () => {
    const turn = { index: 1, at: 1, keyLabel: 'Local', nudge: '', status: 'done' as const, text: 'A step', tokens: 1 };
    const html = render({ snapshot: snapshot({ tasks: [
      task('a', 'needs-attention', { maxTurns: 1, turns: [turn] }),
      task('b', 'needs-attention', { maxTurns: fleetLimits.maxTurns, turns: Array.from({ length: fleetLimits.maxTurns }, (_, i) => ({ ...turn, index: i + 1 })) }),
    ] }), open: 'a' });
    expect(article(html, 'Task a')).toContain('>1 of 1 turn</p>');
    expect(article(html, 'Task a')).toContain('>Resume</button>');
    expect(article(html, 'Task b')).not.toContain('>Resume</button>');
  });

  it('keeps the set limit in view after a follow-up runs past it', () => {
    const turn = { index: 1, at: 1, keyLabel: 'Local', nudge: '', status: 'done' as const, text: 'A step', tokens: 1 };
    const html = render({ snapshot: snapshot({ tasks: [task('a', 'needs-attention', { maxTurns: 1, turns: [turn, { ...turn, index: 2 }] })] }), open: 'a' });
    expect(article(html, 'Task a')).toContain('2 turns · limit 1');
    expect(article(html, 'Task a')).not.toContain('2 of 1');
  });

  it('shows health, turns, budget and model on the detail line', () => {
    const html = render({ snapshot: snapshot({ tasks: [task('a', 'running', {
      health: 'looping', healthNote: 'It keeps repeating the same step.', budgetMs: 90 * 60_000, budgetUsedMs: 10 * 60_000, maxTurns: 30,
    })] }), open: 'a' });
    const row = article(html, 'Task a');
    expect(row).toContain('id="fleet-budget-a">Repeating itself · 0 of 30 turns · 1 h 20 min left</p>');
    expect(row).toContain('<p class="fleet-line">It keeps repeating the same step.</p>');
    expect(row).toContain('</i>model-x</span>');
    expect(row).toContain('<article role="listitem" class="fleet-task live"');
    expect(row).not.toContain('>Pause</button>');
    expect(formatBudget({ budgetMs: 60_000, budgetUsedMs: 60_000 })).toBe('Time budget used');
  });

  it('shows a question to answer with sending off until there is an answer', () => {
    const html = render({ snapshot: snapshot({ tasks: [task('a', 'needs-attention', { question: 'Which folder should I use?' })] }) });
    const row = article(html, 'Task a');
    expect(row).toContain('<label>Which folder should I use?<textarea id="fleet-question-a" maxLength="4000"></textarea></label>');
    expect(row).toContain('<button class="primary" disabled="">Send answer</button>');
    expect(row).not.toContain('>Resume</button>');
    const answered = article(render({ snapshot: snapshot({ tasks: [task('a', 'needs-attention', { question: 'Which folder?', questionRevision: 'first' })] }), answers: { 'question:a:first': 'docs' } }), 'Task a');
    expect(answered).toContain('<button class="primary">Send answer</button>');
    const next = article(render({ snapshot: snapshot({ tasks: [task('a', 'needs-attention',
      { question: 'Which folder?', questionRevision: 'second' })] }), answers: { 'question:a:first': 'old answer' } }), 'Task a');
    expect(next).not.toContain('old answer');
    expect(next).toContain('<button class="primary" disabled="">Send answer</button>');
  });

  it('shows a change waiting for approval with a yes and a no', () => {
    const html = render({ snapshot: snapshot({ tasks: [task('a', 'needs-attention', { workspace: 'C:\\work\\site', approval: {
      id: 'ap1', kind: 'run_command', summary: 'Run a command', detail: 'npm test', params: {}, requestedAt: 1,
    } })] }) });
    const row = article(html, 'Task a');
    expect(row).toContain('<pre class="scroll">npm test</pre>');
    expect(row).toContain('<span>Run once</span>');
    expect(row).toContain('<span>Don’t run</span>');
    expect(row).toContain('Pagoda asks before each change.');
    const auto = article(render({ snapshot: snapshot({ tasks: [task('a', 'running', { workspace: 'C:\\work\\site', autonomy: 'auto' })] }), open: 'a' }), 'Task a');
    expect(auto).toContain('Changes apply automatically.');
  });

  it('shows an error, a shortened checkpoint and the turns when open', () => {
    const turns = [
      { index: 1, at: 1, keyLabel: 'Key 1', nudge: '', status: 'done' as const, text: 'First   pass\n\ndone', tokens: 10 },
      { index: 2, at: 2, keyLabel: 'Key 2', nudge: '', status: 'stalled' as const, text: '', tokens: 0 },
      { index: 3, at: 3, keyLabel: 'Key 1', nudge: '', status: 'failed' as const, text: 'Broke', tokens: 0 },
    ];
    const html = render({ snapshot: snapshot({ tasks: [task('a', 'paused', { error: 'The provider refused the key.', checkpoint: 'x'.repeat(300), turns })] }), open: 'a' });
    const row = article(html, 'Task a');
    expect(row).toContain('The provider refused the key.');
    expect(row).toContain('<strong>Checkpoint</strong> ' + 'x'.repeat(260) + '…</p>');
    const metas = [...row.matchAll(/<span class="fleet-turn-meta">([^<]*)<\/span>/g)].map(match => match[1]);
    expect(metas).toEqual(['Turn 3 · Key 1 · Failed', 'Turn 2 · Key 2 · No reply, retried', 'Turn 1 · Key 1 · Finished']);
    expect(row).toContain('<p>First pass done</p>');
  });

  it('says when an open task has no turns', () => {
    expect(render({ snapshot: snapshot({ tasks: [task('a', 'queued')] }), open: 'a' })).toContain('<li class="fleet-turn-empty">No turns yet.</li>');
  });

  it('turns every task control off while busy', () => {
    const row = article(render({ snapshot: snapshot({ tasks: [task('a', 'running')] }), busy: true, open: 'a' }), 'Task a');
    expect(row).toContain('<button class="secondary" disabled="">Send guidance</button>');
    expect(count(row, 'disabled=""')).toBe(4);
  });
});

describe('fleet steering', () => {
  it('offers guidance on working tasks and lists what is waiting', () => {
    const html = render({ section: 'tasks', snapshot: snapshot({ tasks: [
      task('a', 'running', { title: 'Alpha', guidance: ['Keep the API'] }),
      task('b', 'done', { title: 'Beta' }),
      task('c', 'needs-attention', { title: 'Gamma', question: 'Which format?' }),
    ] }), open: 'a' });
    expect(count(html, '<summary>Add guidance</summary>')).toBe(1);
    expect(html).toContain('aria-label="Guidance for Alpha"');
    expect(html).toContain('<button class="secondary" disabled="">Send guidance</button>');
    expect(html).toContain('<div class="fleet-guidance" role="status"><strong>Waiting for the next step</strong><ul><li>Keep the API</li></ul></div>');
    const drafted = render({ section: 'tasks', answers: { 'steer:a': 'Use tabs' }, snapshot: snapshot({ tasks: [task('a', 'running', { title: 'Alpha' })] }), open: 'a' });
    expect(drafted).toContain('<button class="secondary">Send guidance</button>');
  });
});

describe('fleet new task', () => {
  it('keeps start off until there is a goal and a model', () => {
    expect(render({ section: 'create' })).toContain('<button class="primary" disabled="">Start task</button>');
    expect(render({ section: 'create', goal: 'Summarize', model: 'model-x' })).toContain('<button class="primary">Start task</button>');
  });

  it('offers local servers without keys and only lists configured remote providers', () => {
    const local = render({ section: 'create', snapshot: snapshot(), taskProvider: 'lmstudio' });
    expect(local).toContain('<option value="lmstudio" selected="">LM Studio</option>');
    expect(local).toContain('<option value="ollama">Ollama</option>');
    expect(local).not.toContain('<option value="google">');
    expect(local).toContain('No API key is needed.');
    const plan = render({ section: 'create', snapshot: snapshot(), taskProvider: 'codex' });
    expect(plan).toContain('Sign in to ChatGPT in Settings.');
    expect(plan).toContain('<option value="codex" selected="">ChatGPT (Codex)</option>');
    const html = render({ section: 'create', snapshot: snapshot({ keys: [key('1', 'ready'), key('2', 'ready'), key('3', 'ready', { provider: 'google' })] }) });
    expect(html).toContain('<option value="any" selected="">Any provider with a key</option><option value="openai">OpenAI</option><option value="google">Google Gemini</option><option value="codex">ChatGPT (Codex)</option><optgroup label="Local servers">');
  });

  it('asks how to handle changes once a folder is chosen and requires the warning for automatic mode', () => {
    const none = render({ section: 'create' });
    expect(none).toContain('No folder chosen');
    expect(none).not.toContain('fleet-autonomy');
    const review = render({ section: 'create', folder: 'C:\\work', goal: 'g', model: 'm' });
    expect(review).toContain('When Fleet wants to change files or run a command');
    expect(review).toContain('>Clear</button>');
    expect(review).not.toContain('class="fleet-warning"');
    expect(review).toContain('<button class="primary">Start task</button>');
    const auto = render({ section: 'create', folder: 'C:\\work', goal: 'g', model: 'm', autonomy: 'auto' });
    expect(auto).toContain('<div class="fleet-warning" role="alert">');
    expect(auto).toContain('<button class="primary" disabled="">Start task</button>');
    const accepted = render({ section: 'create', folder: 'C:\\work', goal: 'g', model: 'm', autonomy: 'auto', autoAccepted: true });
    expect(accepted).toContain('<button class="primary">Start task</button>');
    expect(review).toContain('<strong>Work in a separate copy</strong>');
    expect(render({ section: 'create', goal: 'g', model: 'm' })).not.toContain('Work in a separate copy');
    expect(render({ section: 'create', folder: 'C:\\work', autonomy: 'auto', separate: true })).toContain('change files in its copy of this folder');
  });

  it('shows a separate copy with its branch and asks before discarding it', () => {
    const worktree = { root: 'C:\\data\\worktrees\\abc', branch: 'orbit/tidy-abc123', source: 'C:\\work\\site' };
    const running = article(render({ snapshot: snapshot({ tasks: [task('a', 'running', { workspace: 'C:\\data\\worktrees\\abc', worktree })] }), open: 'a' }), 'Task a');
    expect(running).toContain('Separate copy of <code title="C:\\work\\site">C:\\work\\site</code> on branch <code>orbit/tidy-abc123</code>');
    expect(running).not.toContain('Keep as branch');
    const stopped = article(render({ snapshot: snapshot({ tasks: [task('a', 'stopped', { workspace: 'C:\\data\\worktrees\\abc', worktree })] }), open: 'a' }), 'Task a');
    expect(stopped).toContain('>Keep as branch</button>');
    expect(stopped).toContain('>Discard copy</button>');
    const confirming = article(render({ snapshot: snapshot({ tasks: [task('a', 'done', { workspace: 'C:\\data\\worktrees\\abc', worktree })] }), discarding: 'a', open: 'a' }), 'Task a');
    expect(confirming).toContain('role="alert">Discard the copy and branch orbit/tidy-abc123? Its work is deleted.</span>');
    expect(confirming).toContain('class="primary destructive"');
  });
});

describe('a task for an agent program', () => {
  const agents = [{ id: 'gemini', name: 'Gemini CLI', command: 'gemini --acp', found: true }, { id: 'opencode', name: 'OpenCode', command: 'opencode acp', found: false }];
  const form = (extra: object = {}) => render({ section: 'create', goal: 'g', agents, agentId: 'gemini', folder: 'C:\\Notes', ...extra });
  const start = (html: string) => /<button class="primary"[^>]*>Start task/.exec(html)![0];
  it('offers only agents that are here, names the command and leaves out what Pagoda cannot give them', () => {
    const html = form();
    expect(html).toContain('<option value="agent:gemini" selected="">Gemini CLI</option>');
    expect(html).toContain('<option value="agent:opencode" disabled="">OpenCode (not found)</option>');
    expect(html).toContain('<code>gemini --acp</code>');
    expect(html).toContain('Pagoda can’t limit what it does');
    expect(html).not.toContain('fleet-separate');
    expect(start(html)).not.toContain('disabled');
    expect(start(form({ folder: '' }))).toContain('disabled');
    // An agent that is gone is never swapped for a provider behind the owner's back: the form asks for a model again.
    expect(start(form({ agentId: 'opencode' }))).toContain('disabled');
  });
  it('asks for a separate yes under a spending cap', () => {
    expect(form()).not.toContain('doesn’t cover Gemini CLI');
    expect(form({ spendCap: '2' })).toContain('the spending cap doesn’t cover Gemini CLI. Its own account pays');
    expect(start(form({ spendCap: '2' }))).toContain('disabled');
    expect(start(form({ spendCap: '2', agentBill: true }))).not.toContain('disabled');
  });
  it('shows who pays, what it asked and what changed, as text', () => {
    const one = task('a', 'needs-attention', { provider: 'agent', model: 'Gemini CLI', spendCapMicros: 2_000_000, worktree: { root: 'r', branch: 'orbit/a', source: 's' },
      agent: { id: 'gemini', name: 'Gemini CLI', ownBill: true, latest: '<b>Reading</b>', changed: { count: 1, paths: ['a<i>.md'], link: 'out' }, notes: [{ at: 1, title: '<img>', answer: 'refused', reason: 'Blocked.' }] },
      approval: { id: 'p', kind: 'agent', summary: 'Gemini CLI wants to run a command', detail: 'npm test', params: {}, requestedAt: 1 } });
    const html = render({ snapshot: snapshot({ tasks: [one] }), open: 'a' });
    for (const part of ['Billed by the agent’s own account. The spending cap doesn’t cover it.', 'without asking', '&lt;b&gt;Reading&lt;/b&gt;', 'a&lt;i&gt;.md', 'Refused by Pagoda: <bdi>&lt;img&gt;</bdi> · Blocked.', 'It acts by itself after your yes', 'leads out of this task']) expect(html).toContain(part);
    for (const part of ['Pagoda asks before each change', 'Keep as branch', 'US$0.00 of']) expect(html).not.toContain(part);
  });
});

describe('fleet schedules', () => {
  const now = new Date(2026, 11, 14, 8, 0).getTime();
  const schedule = (extra: Partial<FleetSchedule> = {}): FleetSchedule => ({
    id: 's1', title: 'Morning check', repeat: 'daily', time: '09:00', enabled: true,
    task: { goal: 'Check', provider: 'any', model: 'model-x', budgetHours: 0.5, workspace: 'C:\\work', separate: true },
    nextRun: new Date(2026, 11, 14, 9, 0).getTime(), runs: [], createdAt: 0, ...extra,
  });

  it('explains an empty list', () => {
    expect(render({ section: 'schedules', snapshot: snapshot() })).toContain('No schedules yet. Choose New task, pick how often it repeats, then choose Save schedule.');
  });

  it('shows the repeat and the next run on the same clock', () => {
    vi.stubGlobal('navigator', { language: 'en-US' });
    try {
      const html = render({ section: 'schedules', now, snapshot: snapshot({ schedules: [schedule()] }) }).replace(/\u202f/g, ' ');
      expect(html).toContain('Every day at 9:00 AM · Next run Mon 9:00 AM');
    } finally { vi.unstubAllGlobals(); }
  });

  it('shows the repeat, next run, last run and history', () => {
    const html = render({ section: 'schedules', now, snapshot: snapshot({ schedules: [schedule({ runs: [
      { at: now - 86_400_000, result: 'started', taskId: 't1' },
      { at: now - 3_600_000, result: 'skipped', note: 'The previous run was still working.' },
    ] })] }) });
    expect(html).toContain('Every day at 09:00 · Next run Mon 09:00');
    expect(html).toContain('model-x · 0.5 h budget per run · Separate copy of C:\\work');
    expect(html).toContain('class="fleet-run skipped">Last run Mon 07:00: Skipped. The previous run was still working.</p>');
    expect(html).toContain('<summary>Run history (2)</summary>');
    expect(html).toContain('>Run now</button>');
    expect(html).toContain('>Turn off</button>');
    const off = render({ section: 'schedules', now, snapshot: snapshot({ schedules: [schedule({ enabled: false })] }) });
    expect(off).toContain('Every day at 09:00 · Off');
    expect(off).toContain('No runs yet.');
    expect(off).toContain('>Turn on</button>');
  });

  it('turns the start button into Save schedule and shows the time fields', () => {
    const once = render({ section: 'create', goal: 'g', model: 'm' });
    expect(once).toContain('<button class="primary">Start task</button>');
    expect(once).not.toContain('type="time"');
    const weekly = render({ section: 'create', goal: 'g', model: 'm', repeat: 'weekly', time: '17:30', day: 5 });
    expect(weekly).toContain('<button class="primary">Save schedule</button>');
    expect(weekly).toContain('<option value="5" selected="">Friday</option>');
    expect(weekly).toContain('type="time" required="" value="17:30"');
    expect(weekly).toContain('Schedules run while Pagoda is open.');
    expect(render({ section: 'create', goal: 'g', model: 'm', repeat: 'hourly' })).toContain('Minute past the hour');
  });

  it('names each state in one or two words', () => {
    const word = (status: FleetTask['status'], extra: Partial<FleetTask> = {}) => fleetTaskStatus(task('a', status, extra));
    expect(word('running')).toBe('Working');
    expect(word('needs-attention')).toBe('Needs you');
    expect(word('needs-attention', { error: 'The model stopped responding.' })).toBe('Failed');
    expect(word('done')).toBe('Done');
    expect([word('queued'), word('waiting-key'), word('paused'), word('stopped')]).toEqual(['Queued', 'Waiting for a key', 'Paused', 'Stopped']);
  });
});
