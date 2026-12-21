import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { advanceLeadCoordinator, createLeadCoordinator, proposeLeadAttempt, recordLeadReceipt,
  type LeadCoordinator } from '../src/main/fleet/lead-coordinator';
import { projectLeadTimeline } from '../src/main/fleet/lead-projection';
import { createLeadRun, reduceLeadRun } from '../src/main/fleet/lead-reducer';

const job = { job: 'synthetic-phone-job', revision: 1 };
const first = { ...job, task: 1, attempt: 1, attemptId: 'synthetic-phone-attempt-one' };
const second = { ...job, task: 2, attempt: 1, attemptId: 'synthetic-phone-attempt-two' };
const plan = { goal: 'synthetic goal', folder: '/synthetic/project', parallel: 2, turns: 8, minutes: 15,
  tasks: [{ name: 'One', scope: 'src', after: [] }, { name: 'Two', scope: 'test', after: [] }] };
const caps = [{ id: 'synthetic-first', capMicros: 50 }, { id: 'synthetic-second', capMicros: 50 }];

function reserve(state: LeadCoordinator, intent: typeof first, now: number) {
  const result = proposeLeadAttempt(state, { ...intent, now, quoteMicros: 8 });
  if (result.status !== 'reserved') throw new Error('fixture reservation was not admitted');
  return result.state;
}

describe('Fleet lead phone projection v1 fixture', () => {
  it('emits the exact redacted snapshots used by the Android decoder tests', () => {
    const draft = createLeadRun({ ...job, plan, now: 1000, deadline: 2000 })!;
    const approved = createLeadCoordinator(reduceLeadRun(draft, { ...job, now: 1001, type: 'approve-plan' }), 100, caps)!;
    const started = reserve(approved, first, 1002);
    const failed = recordLeadReceipt(started, { ...first, processedAt: 1003, actualMicros: 4, ok: false });
    const pending = advanceLeadCoordinator(failed, { ...job, now: 1004, type: 'retry', task: 1, attempt: 1 });
    const retried = reserve(pending, { ...first, attempt: 2, attemptId: 'synthetic-retry' }, 1006);
    let accepted = reserve(started, second, 1003);
    for (const [index, intent] of [first, second].entries()) {
      accepted = recordLeadReceipt(accepted, { ...intent, processedAt: 1010 + index * 2, actualMicros: 3, ok: true });
      accepted = advanceLeadCoordinator(accepted, { ...job, now: 1011 + index * 2, type: 'review',
        task: intent.task, attempt: intent.attempt, accepted: true });
    }
    const unresolved = recordLeadReceipt(started, { ...first, processedAt: 1003, actualMicros: null, ok: true });
    const vectors = {
      'unavailable': projectLeadTimeline(unresolved),
      'approved': projectLeadTimeline(approved),
      'retry': projectLeadTimeline(retried),
      'final-review': projectLeadTimeline(accepted),
      'stopped': projectLeadTimeline(advanceLeadCoordinator(started, { ...job, now: 1006, type: 'stop' })),
    };
    const canonical = JSON.stringify({ version: 1, vectors }, null, 2) + '\n';
    const fixture = readFileSync(new URL('./fixtures/fleet-lead-phone-timeline-v1.json', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    expect(canonical).toBe(fixture);
  });
});
