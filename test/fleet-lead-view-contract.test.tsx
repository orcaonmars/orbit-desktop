import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { advanceLeadCoordinator, createLeadCoordinator, proposeLeadAttempt, recordLeadReceipt,
  type LeadCoordinator } from '../src/main/fleet/lead-coordinator';
import { projectLeadTimeline } from '../src/main/fleet/lead-projection';
import { createLeadRun, reduceLeadRun } from '../src/main/fleet/lead-reducer';
import { FleetLeadConversation, type LeadConversationLabels } from '../src/ui/fleet-lead-conversation';

const en: LeadConversationLabels = {
  locale: 'en-US', heading: 'Fleet lead', loading: 'Loading conversation', unavailable: 'Lead conversation unavailable',
  stale: 'Last known status:', timeline: 'Timeline', noUpdates: 'No decisions yet', timelineUnavailable: 'Timeline unavailable',
  workerDetails: 'Worker details', noWorkers: 'No worker details yet', worker: 'Worker', attempt: 'Attempt',
  phases: { draft: 'Drafting a plan', approved: 'Approved plan', 'waiting-review': 'Waiting for review',
    'budget-paused': 'Paused at the budget limit', stopped: 'Stopped', 'ready-for-pc-review': 'Ready for PC review' },
  decisions: { 'plan-approved': 'Plan approved', 'attempt-reserved': 'Budget reserved for attempt', 'retry-reserved': 'Budget reserved for retry',
    'worker-finished': 'Worker finished', 'budget-paused': 'Budget reached', stopped: 'Lead stopped' },
  workers: { waiting: 'Waiting', unconfirmed: 'Progress unconfirmed', failed: 'Failed', reviewed: 'Reviewed' },
};

const zh: LeadConversationLabels = {
  locale: 'zh-CN', heading: '任务领队', loading: '正在加载领队对话', unavailable: '暂时无法查看领队对话',
  stale: '上次状态：', timeline: '进度记录', noUpdates: '还没有进度记录', timelineUnavailable: '暂时无法查看进度记录',
  workerDetails: '任务详情', noWorkers: '还没有任务详情', worker: '任务', attempt: '尝试次数',
  phases: { draft: '正在拟定计划', approved: '计划已获批准', 'waiting-review': '等待审核',
    'budget-paused': '已达到预算上限，任务暂停', stopped: '已停止', 'ready-for-pc-review': '等待在电脑上审核' },
  decisions: { 'plan-approved': '计划已批准', 'attempt-reserved': '已为本次尝试预留额度', 'retry-reserved': '已为重试预留额度',
    'worker-finished': '任务已完成', 'budget-paused': '已达到预算上限', stopped: '领队已停止' },
  workers: { waiting: '等待中', unconfirmed: '进度待确认', failed: '失败', reviewed: '已审核' },
};

const ctx = { job: 'private-marker-job', revision: 1 };
const first = { ...ctx, task: 1, attempt: 1, attemptId: 'private-marker-first' };
const retry = { ...first, attempt: 2, attemptId: 'private-marker-retry' };
const plan = { goal: 'private-marker-goal', folder: '/private-marker-folder', parallel: 2, turns: 8, minutes: 10, tasks: [
  { name: 'private-marker-task', scope: 'src/private-marker', after: [] },
  { name: 'private-marker-check', scope: 'test/private-marker', after: [] },
] };

function startState(revisions = 0) {
  let run = createLeadRun({ job: ctx.job, plan, now: 1000, deadline: 2000 })!;
  for (let i = 0; i < revisions; i++) {
    run = reduceLeadRun(run, { ...ctx, revision: run.revision, now: run.now + 1, type: 'revise', plan });
  }
  run = reduceLeadRun(run, { ...ctx, revision: run.revision, now: run.now + 1, type: 'approve-plan' });
  return createLeadCoordinator(run, 100, [{ id: 'private-marker-docs', capMicros: 60 }, {
    id: 'private-marker-tests', capMicros: 60,
  }])!;
}

function admit(state: LeadCoordinator, attempt: typeof first, now: number) {
  const proposed = proposeLeadAttempt(state, { ...attempt, now, quoteMicros: 15 });
  if (proposed.status !== 'reserved') throw new Error('fixture did not reserve');
  return proposed.state;
}

const render = (state: LeadCoordinator, labels: LeadConversationLabels) =>
  renderToStaticMarkup(<FleetLeadConversation view={projectLeadTimeline(state)} labels={labels}/>);

describe.each([en, zh])('Lead state-to-view contract in $locale', labels => {
  it('reports reserved attempts, then keeps Stop after a late reconciled receipt', () => {
    let state = admit(startState(), first, 1002);
    const initial = render(state, labels);
    expect(initial).toContain(labels.phases.approved);
    expect(initial).toContain(labels.decisions['attempt-reserved']);
    expect(initial).toContain(labels.workers.unconfirmed);
    expect(initial).not.toMatch(/Worker started|Worker retried|Work in progress|\bWorking\b|任务已开始|任务已重试|正在执行|执行中/);
    state = recordLeadReceipt(state, { ...first, processedAt: 1003, actualMicros: 4, ok: false });
    expect(render(state, labels)).toContain(labels.workers.failed);
    state = advanceLeadCoordinator(state, { ...ctx, now: 1004, type: 'retry', task: 1, attempt: 1 });
    expect(render(state, labels)).not.toContain(labels.decisions['retry-reserved']);
    state = admit(state, retry, 1005);
    const pending = render(state, labels);
    expect(pending).toContain(labels.workerDetails);
    expect(pending).toContain(labels.workers.unconfirmed);
    const firstReservation = labels.decisions['attempt-reserved'];
    const retryReservation = labels.decisions['retry-reserved'];
    expect(pending).toContain(firstReservation);
    expect(pending).toContain(retryReservation);
    expect(pending.indexOf(firstReservation)).toBeLessThan(pending.indexOf(retryReservation));
    expect(pending).not.toMatch(/Worker started|Worker retried|Work in progress|\bWorking\b|任务已开始|任务已重试|正在执行|执行中/);
    state = advanceLeadCoordinator(state, { ...ctx, now: 1006, type: 'stop' });
    const stopped = render(state, labels);
    state = recordLeadReceipt(state, { ...retry, processedAt: 1007, actualMicros: 7, ok: true });
    expect(state.budget.attempts.get(retry.attemptId)).toMatchObject({ state: 'settled', actualMicros: 7 });
    expect(render(state, labels)).toBe(stopped);
    expect(stopped).toContain(labels.phases.stopped);
    expect(stopped).toContain(labels.decisions.stopped);
    expect(stopped).not.toContain(labels.decisions['worker-finished']);
    expect(stopped).not.toContain(labels.workers.unconfirmed);
    expect(stopped).not.toMatch(/private-marker|<(?:button|input|textarea|form)(?:\s|>)/i);
    expect(stopped.match(/role="status"/g)).toHaveLength(1);
  });

  it('shows unknown receipt state as unavailable, not a budget-limit claim or zero workers', () => {
    const state = recordLeadReceipt(admit(startState(), first, 1002), {
      ...first, processedAt: 1003, actualMicros: null, ok: true,
    });
    const html = render(state, labels);
    expect(html).toContain(labels.unavailable);
    expect(html).not.toContain(labels.phases['budget-paused']);
    expect(html).not.toContain(labels.noWorkers);
    expect(html).not.toMatch(/<details|<ol|private-marker/);
    expect(html.match(/role="status"/g)).toHaveLength(1);
  });

  it('renders current approval after bounded pre-approval plan churn', () => {
    const state = startState(75);
    expect(state.run.log).toHaveLength(64);
    expect(state.run.log[0].revision).toBeLessThan(state.run.revision);
    const html = render(state, labels);
    expect(html.match(/<time /g)).toHaveLength(1);
    expect(html).toContain(labels.decisions['plan-approved']);
    expect(html).toContain(new Date(state.run.now).toISOString());
    expect(html).not.toMatch(/private-marker/);
  });
});
