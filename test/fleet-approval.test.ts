import { describe, expect, it } from 'vitest';
import { Fleet, type TurnRequest } from '../src/main/fleet/fleet';
import { KeyPool, fingerprintOf } from '../src/main/fleet/keys';
import type { FleetApproval } from '../src/fleet-types';

const longReply = 'Traced the retry policy through the billing service and recorded the findings. Next, review the refund path.';

function setup(onFinished?: () => void) {
  const clock = { now: 1_000_000 };
  const pool = new KeyPool(() => clock.now);
  pool.add({ provider: 'openai', secretFingerprint: fingerprintOf('key-0'), mask: '••••0', label: 'K0' });
  let respond: (request: TurnRequest) => Promise<{ text: string; tokens: number; toolResult?: string; approval?: FleetApproval }> =
    async () => ({ text: longReply + '\nSTATUS: CONTINUE', tokens: 10 });
  const fleet = new Fleet({
    pool, onFinished,
    clock: () => clock.now,
    runTurn: request => respond(request),
  });
  return { fleet, respondWith(fn: typeof respond) { respond = fn; } };
}

const approval: FleetApproval = {
  id: '00000000-0000-4000-8000-000000000001',
  kind: 'edit_file',
  summary: 'Edit notes.md',
  detail: 'new line',
  params: { path: 'notes.md', find: 'old', replace: 'new' },
  requestedAt: 1,
};

describe('fleet approvals and tool results', () => {
  it('waits for the owner when a turn asks for a change, then continues with the result', async () => {
    const env = setup();
    env.respondWith(async () => ({ text: longReply, tokens: 5, approval }));
    const task = env.fleet.create({ goal: 'Update the notes in the workspace folder', provider: 'openai', model: 'm', workspace: 'C:/notes', autonomy: 'review' });
    env.fleet.tick();
    await env.fleet.drain();

    expect(task.status).toBe('needs-attention');
    expect(task.healthNote).toBe('Waiting for your approval.');
    expect(env.fleet.approvalOf(task.id)?.summary).toBe('Edit notes.md');

    env.fleet.runApprovedStep(task.id, async () => 'Updated notes.md.');
    expect(task.approval).toBeUndefined();
    expect(task.status).toBe('running');
    await env.fleet.drain();
    expect(task.status).toBe('queued');
    expect(task.pendingNudge).toContain('Updated notes.md.');
  });

  it('shows only the approval request when a change lands at the turn limit', async () => {
    const env = setup();
    env.respondWith(async () => ({ text: longReply, tokens: 5, approval }));
    const task = env.fleet.create({ goal: 'Update the notes in the workspace folder', provider: 'openai', model: 'm', workspace: 'C:/notes', autonomy: 'review', maxTurns: 1 });
    env.fleet.tick();
    await env.fleet.drain();

    expect(task.approval).toEqual(approval);
    expect(task.error).toBeUndefined();
    env.fleet.runApprovedStep(task.id, async () => 'Updated notes.md.');
    await env.fleet.drain();
    expect(task.status).toBe('queued');
    expect(task.pendingNudge).toContain('Updated notes.md.');
    expect(task.maxTurns).toBe(1);

    env.respondWith(async () => ({ text: longReply, tokens: 5 }));
    env.fleet.tick();
    await env.fleet.drain();
    expect(task.turns).toHaveLength(2);
    expect(task.maxTurns).toBe(1);
    expect(task.status).toBe('needs-attention');
    expect(task.error).toBe('Reached the limit of 1 turn. Resume to continue.');
  });

  it('keeps an approval pending when a peer occupies the only slot', async () => {
    const { fleet } = setup();
    fleet.setConcurrency(1);
    const one = fleet.create({ goal: 'First', provider: 'ollama', model: 'm' });
    const two = fleet.create({ goal: 'Second', provider: 'ollama', model: 'm' });
    one.approval = approval;
    two.approval = { ...approval, id: 'second' };
    one.status = two.status = 'needs-attention';
    const calls: string[] = [];
    const execute = async () => { calls.push('first'); return 'saved'; };
    fleet.runApprovedStep(one.id, execute);
    expect(() => fleet.runApprovedStep(two.id, execute)).toThrow('slots are busy');
    expect(two.approval?.id).toBe('second');
    expect(fleet.snapshot().totals.running).toBe(1);
    await fleet.drainTask(one.id);
    expect(calls).toEqual(['first']);
    fleet.runApprovedStep(two.id, async () => 'reviewed again');
    await fleet.drain();
    expect(two.pendingNudge).toContain('reviewed again');
  });

  it('refuses to begin a step when nothing is waiting', () => {
    const env = setup();
    const task = env.fleet.create({ goal: 'Audit the billing service for retry bugs', provider: 'openai', model: 'm' });
    expect(() => env.fleet.runApprovedStep(task.id, async () => '')).toThrow('Nothing is waiting');
  });

  it.each(['stop', 'remove', 'dispose'] as const)('cancels an approved command on %s without requeueing', async action => {
    const { fleet } = setup();
    const task = fleet.create({ goal: 'Check notes', provider: 'openai', model: 'm' });
    task.approval = approval;
    const entered = new Promise<AbortSignal>(ready => {
      fleet.runApprovedStep(task.id, signal => new Promise(resolve => {
        ready(signal);
        signal.addEventListener('abort', () => resolve('late result'));
      }));
    });
    const active = await entered;
    expect(active.aborted).toBe(false);
    expect(() => fleet.resume(task.id)).toThrow();
    await fleet[action](task.id);
    await fleet.drain();
    expect(active?.aborted).toBe(true);
    expect(fleet.task(task.id)?.status).toBe(action === 'remove' ? undefined : action === 'dispose' ? 'paused' : 'stopped');
  });

  it('does not begin an approved step when its checkpoint cannot be saved', async () => {
    const fleet = new Fleet({ pool: new KeyPool(), runTurn: async () => ({ text: 'Done', tokens: 1 }),
      persist: async task => { if (task.effectInFlight) throw new Error('No space'); } });
    const task = fleet.create({ goal: 'Review', provider: 'ollama', model: 'm' });
    task.approval = approval;
    let ran = false;
    fleet.runApprovedStep(task.id, async () => { ran = true; return 'done'; });
    await fleet.drain();
    expect(ran).toBe(false);
    expect(task).toMatchObject({ status: 'needs-attention', healthNote: expect.stringContaining('did not run') });
    expect(task.approval).toBeUndefined();
    expect(fleet.snapshot().totals.running).toBe(0);
  });

  it('waits for review when an approved operation exits before confirming its result', async () => {
    const { fleet } = setup();
    const task = fleet.create({ goal: 'Review', provider: 'ollama', model: 'm', autonomy: 'auto' });
    task.approval = approval;
    let calls = 0;
    fleet.runApprovedStep(task.id, async () => { calls++; throw new Error('No receipt'); });
    await fleet.drain();
    fleet.tick();
    expect(calls).toBe(1);
    expect(task).toMatchObject({ status: 'needs-attention', autonomy: 'review' });
    expect(task.approval).toBeUndefined();
    expect(task.healthNote).toContain('interrupted');
    expect(task.pendingNudge).not.toContain('No receipt');
  });

  it('never retries a stalled action automatically and restores review for the next step', async () => {
    let now = 1;
    let entered!: () => void;
    const ready = new Promise<void>(resolve => { entered = resolve; });
    const fleet = new Fleet({ pool: new KeyPool(), clock: () => now, stallMs: 10, effectStallMs: 50,
      runTurn: async ({ beforeEffect, signal }) => {
        await beforeEffect();
        entered();
        return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
      } });
    const task = fleet.create({ goal: 'Review', provider: 'ollama', model: 'm', autonomy: 'auto', browse: 'allow' });
    fleet.tick();
    await ready;
    now += 100;
    fleet.tick();
    await fleet.drain();
    now += 600_000;
    fleet.tick();
    expect(task).toMatchObject({ status: 'needs-attention', autonomy: 'review', browse: 'ask' });
    expect(task.healthNote).toContain('interrupted');
    expect(task.retryAt).toBeUndefined();
  });

  it.each(['approved', 'automatic'] as const)('lets a quiet %s command run for its full ten minutes', async kind => {
    let now = 1;
    let entered!: () => void;
    let finish!: () => void;
    let stopped = false;
    const ready = new Promise<void>(resolve => { entered = resolve; });
    const command = (signal: AbortSignal) => new Promise<void>((resolve, reject) => {
      finish = resolve;
      signal.addEventListener('abort', () => { stopped = true; reject(signal.reason); });
      entered();
    });
    const fleet = new Fleet({ pool: new KeyPool(), clock: () => now, runTurn: async ({ beforeEffect, signal }) => {
      if (kind === 'approved') return { text: longReply, tokens: 5, approval };
      await beforeEffect();
      await command(signal);
      return { text: longReply, tokens: 5, toolResult: 'Built.' };
    } });
    const task = fleet.create({ goal: 'Update the notes in the workspace folder', provider: 'ollama', model: 'm', autonomy: kind === 'automatic' ? 'auto' : 'review' });
    fleet.tick();
    if (kind === 'approved') {
      await fleet.drain();
      fleet.runApprovedStep(task.id, async signal => { await command(signal); return 'Built.'; });
    }
    await ready;
    for (let minute = 0; minute < 10; minute++) { now += 60_000; fleet.tick(); }
    expect(stopped).toBe(false);
    finish();
    await fleet.drain();
    expect(task.status).toBe('queued');
    expect(task.pendingNudge).toContain('Built.');
  });

  it('notifies once on completion and never when checking finished tasks', async () => {
    let notifications = 0;
    const env = setup(() => { notifications++; });
    env.respondWith(async () => ({ text: 'Review complete.\nSTATUS: DONE', tokens: 5 }));
    env.fleet.create({ goal: 'Review the notes', provider: 'openai', model: 'm' });
    env.fleet.tick();
    await env.fleet.drain();
    env.fleet.tick();
    expect(notifications).toBe(1);
  });

  it('holds questions until an answer arrives and sends it once', async () => {
    const env = setup();
    env.respondWith(async () => ({ text: longReply, tokens: 3, question: 'Which folder?' }));
    const task = env.fleet.create({ goal: 'Review the source files in the workspace folder', provider: 'openai', model: 'm' });
    env.fleet.tick();
    await env.fleet.drain();
    expect(task.question).toBe('Which folder?');
    expect(() => env.fleet.resume(task.id)).toThrow('pending');
    const revision = task.questionRevision;
    expect(revision).toBeTruthy();
    expect(() => env.fleet.answer(task.id, 'No revision')).toThrow('question changed');
    env.fleet.answer(task.id, 'Use the source folder', revision);
    expect(task.questionRevision).toBeUndefined();
    expect(task.pendingNudge).toContain('Use the source folder');
    expect(task.status).toBe('queued');
    expect(() => env.fleet.answer(task.id, 'Again', revision)).toThrow();
  });

  it('never finishes over a live question or approval, even at the turn limit', async () => {
    let notifications = 0;
    const env = setup(() => notifications++);
    const first = env.fleet.create({ goal: 'Review notes', provider: 'openai', model: 'm', maxTurns: 1 });
    env.respondWith(async () => ({ text: 'STATUS: DONE', tokens: 1, question: 'Which folder?' }));
    env.fleet.tick();
    await env.fleet.drain();
    expect(first).toMatchObject({ status: 'needs-attention', question: 'Which folder?' });
    const old = first.questionRevision;
    env.fleet.answer(first.id, 'Source', old);
    env.fleet.tick();
    await env.fleet.drain();
    // Same time, task, wording and completion marker, but a new request.
    expect(first.questionRevision).toBeTruthy();
    expect(first.questionRevision).not.toEqual(old);
    expect(() => env.fleet.answer(first.id, 'Late', old)).toThrow('question changed');
    expect(first.status).toBe('needs-attention');
    const current = first.questionRevision;
    env.fleet.answer(first.id, 'Docs', current);
    env.respondWith(async () => ({ text: 'STATUS: DONE', tokens: 1, approval }));
    env.fleet.tick();
    await env.fleet.drain();
    expect(first).toMatchObject({ status: 'needs-attention', approval });
    expect(() => env.fleet.answer(first.id, 'Yes', current)).toThrow();
    expect(first.approval).toEqual(approval);
    expect(notifications).toBe(0);
  });

  it('passes a tool result on to the next turn', async () => {
    const env = setup();
    env.respondWith(async () => ({ text: longReply, tokens: 5, toolResult: 'src/index.ts: 12 lines' }));
    const task = env.fleet.create({ goal: 'Review the source files in the workspace folder', provider: 'openai', model: 'm', workspace: 'C:/code' });
    env.fleet.tick();
    await env.fleet.drain();
    expect(task.pendingNudge).toContain('src/index.ts: 12 lines');
    expect(task.status).not.toBe('done');
  });

  it('does not reopen a task that has finished', () => {
    const env = setup();
    const task = env.fleet.create({ goal: 'Finish the audit of the billing service', provider: 'openai', model: 'm' });
    task.status = 'done';
    env.fleet.continueWith(task.id, 'late result');
    expect(task.status).toBe('done');
  });

  it('defaults a workspace task to asking before changes', () => {
    const env = setup();
    const task = env.fleet.create({ goal: 'Update the notes in the workspace folder', provider: 'openai', model: 'm', workspace: 'C:/notes' });
    expect(task.autonomy).toBe('review');
    expect(task.workspace).toBe('C:/notes');
  });
});

import { sanitizeTask } from '../src/main/fleet/store';

describe('fleet approvals on disk', () => {
  const base = {
    id: '00000000-0000-4000-8000-000000000ab1', title: 'Notes', goal: 'Update the notes', provider: 'openai', model: 'm',
    workspace: 'C:/notes', autonomy: 'review', status: 'needs-attention', health: 'healthy', healthNote: '', checkpoint: '',
    turns: [], maxTurns: 10, interventions: 0, stalls: 0, consecutiveErrors: 0, pendingNudge: '', createdAt: 1, updatedAt: 1, lastActivity: 1,
  };

  it('keeps a valid approval and the workspace across a restart', () => {
    const task = sanitizeTask({ ...base, approval });
    expect(task?.approval?.summary).toBe('Edit notes.md');
    expect(task?.workspace).toBe('C:/notes');
    expect(task?.autonomy).toBe('review');
  });

  it('recovers the pending request instead of repeating a turn after restart', () => {
    const legacy = sanitizeTask({ ...base, question: 'What next?', status: 'running' })!;
    expect(legacy).toMatchObject({ status: 'needs-attention', question: 'What next?' });
    expect(legacy.questionRevision).toMatch(/^[a-f0-9-]{36}$/);
    const restored = sanitizeTask(JSON.parse(JSON.stringify(legacy)))!;
    expect(restored.questionRevision).toBe(legacy.questionRevision);
    const fleet = setup().fleet;
    fleet.load([restored]);
    fleet.tick();
    expect(restored.status).toBe('needs-attention');
    fleet.answer(restored.id, 'Summarize', legacy.questionRevision);
    expect(restored.status).toBe('queued');
    expect(sanitizeTask({ ...legacy, approval, status: 'queued' })).toMatchObject({ status: 'needs-attention', approval });
    expect(sanitizeTask({ ...legacy, approval })).not.toHaveProperty('questionRevision');
    expect(sanitizeTask({ ...legacy, status: 'stopped' })).not.toHaveProperty('questionRevision');
  });

  it('drops a malformed approval and treats unknown autonomy as review', () => {
    const task = sanitizeTask({ ...base, autonomy: 'yolo', approval: { ...approval, kind: 'delete_everything' } });
    expect(task?.approval).toBeUndefined();
    expect(task?.autonomy).toBe('review');
  });
});
