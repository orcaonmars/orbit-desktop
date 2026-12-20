import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FleetLeadConversation, type LeadConversationLabels, type LeadConversationView } from '../src/ui/fleet-lead-conversation';

const en: LeadConversationLabels = {
  locale: 'en-US', heading: 'Fleet lead', loading: 'Loading the lead conversation', unavailable: 'Lead conversation unavailable',
  stale: 'Last known status:', timeline: 'Timeline', noUpdates: 'No decisions yet', timelineUnavailable: 'Timeline unavailable', workerDetails: 'Worker details',
  noWorkers: 'No worker details yet', worker: 'Worker', attempt: 'Attempt',
  phases: { draft: 'Plan in progress', approved: 'Approved plan', 'waiting-review': 'Waiting for review',
    'budget-paused': 'Paused at the budget limit', stopped: 'Stopped', 'ready-for-pc-review': 'Ready for PC review' },
  decisions: { 'plan-approved': 'Plan approved', 'attempt-reserved': 'Budget reserved for attempt', 'retry-reserved': 'Budget reserved for retry',
    'worker-finished': 'Worker finished', 'budget-paused': 'Budget reached', stopped: 'Lead stopped' },
  workers: { waiting: 'Waiting', unconfirmed: 'Progress unconfirmed', failed: 'Failed', reviewed: 'Reviewed' },
};
const zh: LeadConversationLabels = {
  locale: 'zh-CN', heading: '任务领队', loading: '正在加载领队对话', unavailable: '暂时无法查看领队对话',
  stale: '上次状态：', timeline: '进度记录', noUpdates: '还没有进度记录', timelineUnavailable: '暂时无法查看进度记录', workerDetails: '任务详情',
  noWorkers: '还没有任务详情', worker: '任务', attempt: '尝试次数',
  phases: { draft: '正在拟定计划', approved: '计划已获批准', 'waiting-review': '等待审核',
    'budget-paused': '已达到预算上限，任务暂停', stopped: '已停止', 'ready-for-pc-review': '等待在电脑上审核' },
  decisions: { 'plan-approved': '计划已批准', 'attempt-reserved': '已为本次尝试预留额度', 'retry-reserved': '已为重试预留额度',
    'worker-finished': '任务已完成', 'budget-paused': '已达到预算上限', stopped: '领队已停止' },
  workers: { waiting: '等待中', unconfirmed: '进度待确认', failed: '失败', reviewed: '已审核' },
};

const now = Date.UTC(2026, 11, 20, 8, 30);
const ready = {
  state: 'ready', phase: 'approved', decisions: [
    { seq: 2, at: now + 50, decision: 'attempt-reserved', worker: 1 },
    { seq: 1, at: now, decision: 'plan-approved' },
  ],
  workers: [{ number: 2, state: 'waiting', attempt: 0 }, { number: 1, state: 'unconfirmed', attempt: 1 }],
} as const satisfies LeadConversationView;
const render = (view: LeadConversationView = ready, labels: LeadConversationLabels = en) =>
  renderToStaticMarkup(<FleetLeadConversation view={view} labels={labels}/>);

describe('Unwired Fleet lead conversation', () => {
  it('renders one current status and decisions ordered by sequence', () => {
    const html = render();
    expect(html).toContain('<h2>Fleet lead</h2>');
    expect(html.match(/role="status"/g)).toHaveLength(1);
    expect(html).toContain('aria-live="polite">Approved plan');
    expect(html).toContain('<ol aria-label="Timeline">');
    expect(html).toContain('Budget reserved for attempt');
    expect(html.indexOf('Plan approved')).toBeLessThan(html.indexOf('Budget reserved for attempt'));
    expect(html).not.toMatch(/Worker started|Worker retried|Work in progress|\bWorking\b/);
    expect(html).toContain('<time dateTime="2026-12-20T08:30:00.000Z">');
    expect(html).not.toContain('role="log"');
  });

  it('has a named native disclosure with no controls that can act', () => {
    const html = render();
    expect(html).toContain('<details><summary><svg aria-hidden="true"');
    expect(html).toContain('Worker details</span></summary>');
    expect(html).toContain('<ul class="todo-list" aria-label="Worker details">');
    expect(html).not.toMatch(/<details\b[^>]*\bopen|<summary[^>]+(?:tabindex|role)=|<(?:button|input|textarea|a|form)(?:\s|>)/i);
    expect(html.indexOf('Worker 1 · Progress unconfirmed')).toBeLessThan(html.indexOf('Worker 2 · Waiting'));
  });

  it('uses the caller’s Simplified Chinese labels for every state and disclosure', () => {
    const html = render({ ...ready, state: 'stale', phase: 'budget-paused' }, zh);
    expect(html).toContain('任务领队');
    expect(html).toContain('上次状态：已达到预算上限，任务暂停');
    expect(html).toContain('计划已批准');
    expect(html).toContain('任务详情');
    expect(html).toContain('已为本次尝试预留额度');
    expect(html).toContain('进度待确认');
    expect(html).toContain('尝试次数 1');
    expect(html).not.toMatch(/Fleet lead|Timeline|Worker details|Working|任务已开始|任务已重试|正在执行|执行中/);
  });

  it('distinguishes loading, unavailable and ready-but-empty without claiming zero workers', () => {
    for (const [state, label] of [['loading', en.loading], ['unavailable', en.unavailable]] as const) {
      const html = render({ state });
      expect(html).toContain(label);
      expect(html).not.toMatch(/<ol|<details|No worker|0 workers/);
    }
    const html = render({ ...ready, decisions: [], workers: [] });
    expect(html).toContain(en.noUpdates);
    expect(html).toContain(en.noWorkers);
    expect(html).not.toContain('unavailable');
  });

  it('never interpolates raw details or malformed labels from a data snapshot', () => {
    const hidden = 'do-not-render-fixture';
    const unsafe = {
      ...ready,
      decisions: [
        { ...ready.decisions[0], path: hidden, output: hidden },
        { seq: 3, at: now, decision: hidden, prompt: hidden },
        { seq: 4, at: Number.POSITIVE_INFINITY, decision: 'stopped' },
      ],
      workers: [{ ...ready.workers[1], model: hidden }, { number: hidden, state: 'failed', attempt: 1 }],
      conversation: hidden,
    } as unknown as LeadConversationView;
    const html = render(unsafe);
    expect(html).toContain('Budget reserved for attempt');
    expect(html).toContain('Worker 1 · Progress unconfirmed');
    expect(html).not.toContain(hidden);
    expect(html).not.toContain('Lead stopped');
    expect(html).not.toContain('Failed');
  });

  it.each([false, true])('keeps the newest 64 unique decisions regardless of order (reversed: %s)', reversed => {
    const decisions = Array.from({ length: 80 }, (_, i) => ({
      seq: i + 1, at: now + i,
      decision: (i === 79 ? 'stopped' : i < 16 ? 'attempt-reserved' : 'retry-reserved') as
        'stopped' | 'attempt-reserved' | 'retry-reserved',
    }));
    const html = render({ ...ready, decisions: reversed ? decisions.reverse() : decisions });
    expect(html.match(/<time /g)).toHaveLength(64);
    expect(html).not.toContain('Budget reserved for attempt');
    expect(html).toContain('Budget reserved for retry');
    expect(html.indexOf('Budget reserved for retry')).toBeLessThan(html.indexOf('Lead stopped'));
    expect(html).toContain('Lead stopped');
  });

  it('coalesces exact duplicates and discards invalid decisions before sorting', () => {
    const decisions = [ready.decisions[0], { ...ready.decisions[0] }, ready.decisions[1],
      { ...ready.decisions[1], seq: -1, decision: 'stopped' as const }];
    const html = render({ ...ready, decisions });
    expect(html.match(/<time /g)).toHaveLength(2);
    expect(html.match(/Budget reserved for attempt/g)).toHaveLength(1);
    expect(html.indexOf('Plan approved')).toBeLessThan(html.indexOf('Budget reserved for attempt'));
    expect(html).not.toContain('Lead stopped');
  });

  it('does not guess a chronology when sequence entries conflict', () => {
    const html = render({ ...ready, decisions: [ready.decisions[0],
      { ...ready.decisions[0], decision: 'stopped' }] });
    expect(html).toContain('Approved plan');
    expect(html).toContain(en.timelineUnavailable);
    expect(html).not.toMatch(/<time |Lead stopped|No decisions yet/);
  });

  it('does not show an arbitrary slice of an oversized snapshot', () => {
    const decisions = Array.from({ length: 257 }, (_, i) => ({ ...ready.decisions[0], seq: i + 1 }));
    const html = render({ ...ready, decisions });
    expect(html).toContain(en.timelineUnavailable);
    expect(html).not.toContain('<time ');
  });
});
