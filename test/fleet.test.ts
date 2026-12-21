import { describe, expect, it } from 'vitest';
import { Fleet, type TurnRequest, type TurnResult } from '../src/main/fleet/fleet';
import { KeyPool, fingerprintOf } from '../src/main/fleet/keys';
import { sanitizeTask } from '../src/main/fleet/store';
import type { FleetTask } from '../src/fleet-types';

const longReply = (step: number) => `Step ${step}: audited the billing ingestion path, traced the retry policy in the billing service, and recorded the retry bugs found for the findings report. Next, the refund retry path needs review.`;

function setup(options: { keys?: number; provider?: 'openai' | 'google'; concurrency?: number; stallMs?: number; maxTurns?: number } = {}) {
  const clock = { now: 1_000_000 };
  const pool = new KeyPool(() => clock.now);
  const provider = options.provider ?? 'openai';
  for (let index = 0; index < (options.keys ?? 2); index++) {
    pool.add({ provider, secretFingerprint: fingerprintOf(`key-${index}`), mask: `••••${index}`, label: `K${index}` });
  }
  const saved: FleetTask[] = [];
  const requests: TurnRequest[] = [];
  let respond: (request: TurnRequest) => Promise<{ text: string; tokens: number }> = async () => ({ text: longReply(1) + '\nSTATUS: CONTINUE', tokens: 50 });
  const fleet = new Fleet({
    pool,
    concurrency: options.concurrency ?? 4,
    stallMs: options.stallMs ?? 60_000,
    clock: () => clock.now,
    persist: async task => { saved.push(task); },
    runTurn: request => { requests.push(request); return respond(request); },
  });
  return {
    clock, pool, fleet, saved, requests,
    respondWith(fn: typeof respond) { respond = fn; },
  };
}

const goal = 'Audit the billing service for retry bugs and write the findings to a markdown report';

async function settle(fleet: Fleet) {
  fleet.tick();
  await fleet.drain();
}

describe('fleet scheduler', () => {
  it.each(['', '  \n'])('waits for the owner after an empty reply and keeps its usage (%j)', async text => {
    const env = setup();
    const task = env.fleet.create({ goal, provider: 'openai', model: 'm', maxTurns: 4 });
    env.respondWith(async () => ({ text, tokens: 502 }));
    await settle(env.fleet);
    await settle(env.fleet);
    expect(env.requests).toHaveLength(1);
    expect(task.status).toBe('needs-attention');
    expect(task.error).toContain('empty reply');
    expect(task.turns).toMatchObject([{ status: 'failed', tokens: 502 }]);
    expect(env.fleet.snapshot().totals.tokens).toBe(502);
    env.fleet.resume(task.id);
    env.respondWith(async () => ({ text: 'Result.\nSTATUS: DONE', tokens: 10 }));
    await settle(env.fleet);
    expect(task.status).toBe('done');
    expect(task.error).toBeUndefined();
    expect(env.requests[1].history.at(-1)).toEqual(env.requests[0].history.at(-1));
    expect(env.fleet.snapshot().totals.tokens).toBe(512);
  });

  it('keeps an empty-text turn with a tool result', async () => {
    const env = setup();
    const task = env.fleet.create({ goal, provider: 'openai', model: 'm' });
    env.respondWith(async () => ({ text: '', toolResult: 'Folder contents', tokens: 10 }));
    await settle(env.fleet);
    expect(task.status).toBe('queued');
    expect(task.pendingNudge).toContain('Folder contents');
  });

  it('runs several tasks at once, never more than the concurrency limit', async () => {
    const env = setup({ keys: 5, concurrency: 2 });
    env.respondWith(() => new Promise(resolve => setTimeout(() => resolve({ text: longReply(1) + '\nSTATUS: CONTINUE', tokens: 10 }), 5)));
    for (let index = 0; index < 4; index++) env.fleet.create({ goal: `${goal} ${index}`, provider: 'openai', model: 'm' });
    env.fleet.tick();
    expect(env.fleet.snapshot().totals.running).toBe(2);
    expect(env.requests).toHaveLength(2);
    await env.fleet.drain();
    for (let round = 0; round < 3 && env.requests.length < 4; round++) {
      env.fleet.tick();
      await env.fleet.drain();
    }
    expect(env.requests.length).toBeGreaterThanOrEqual(4);
    expect(new Set(env.requests.map(request => request.task.id)).size).toBe(4);
  });

  it('contains a failing turn, storage callback and observer without losing peer progress', async () => {
    const updates: string[] = [];
    const fleet = new Fleet({
      pool: new KeyPool(), maxErrors: 1, onError: () => { throw new Error('Observer absent'); },
      persist: task => {
        if (task.id === 'one') throw new Error('Unavailable');
        updates.push(task.status);
        return Promise.resolve();
      },
      runTurn: async ({ task }) => {
        if (task.id === 'one') throw new Error('Unavailable');
        return { text: 'Complete.\nSTATUS: DONE', tokens: 3 };
      },
    });
    fleet.subscribe(() => { throw new Error('Broken observer'); });
    fleet.subscribe(async () => { throw new Error('Late observer failure'); });
    fleet.subscribe(() => updates.push('notified'));
    for (const id of ['one', 'two']) fleet.create({ id, goal, provider: 'ollama', model: 'local' });
    await settle(fleet);
    expect(fleet.task('one')?.status).toBe('needs-attention');
    expect(fleet.task('two')?.status).toBe('done');
    expect(fleet.snapshot().totals.running).toBe(0);
    expect(updates).toContain('done');
    expect(updates.at(-1)).toBe('notified');
  });

  it('gives every running task its own key', async () => {
    const env = setup({ keys: 3, concurrency: 8 });
    env.respondWith(request => new Promise((_resolve, reject) => {
      request.signal.addEventListener('abort', () => reject(new Error('Stopped.')));
    }));
    for (let index = 0; index < 5; index++) env.fleet.create({ goal, provider: 'openai', model: 'm' });
    env.fleet.tick();
    const keys = env.requests.map(request => request.key!.id);
    expect(new Set(keys).size).toBe(3);
    const snapshot = env.fleet.snapshot();
    expect(snapshot.tasks.filter(task => task.status === 'waiting-key')).toHaveLength(2);
    expect(snapshot.tasks.filter(task => task.status === 'waiting-key')[0].healthNote).toMatch(/Waiting|resting/);
    for (const request of env.requests) env.fleet.stop(request.task.id);
    await env.fleet.drain();
  });

  it('records a turn, keeps the checkpoint, and finishes when the model says DONE', async () => {
    const env = setup();
    env.respondWith(async request => request.task.turns.length === 0
      ? { text: `${longReply(1)}\nCHECKPOINT:\nDone: billing audit.\nSTATUS: CONTINUE`, tokens: 120 }
      : { text: `${longReply(2)}\nSTATUS: DONE`, tokens: 80 });
    const task = env.fleet.create({ goal, provider: 'openai', model: 'm' });
    await settle(env.fleet);
    expect(env.fleet.task(task.id)?.status).toBe('queued');
    expect(env.fleet.task(task.id)?.checkpoint).toBe('Done: billing audit.');
    await settle(env.fleet);
    const finished = env.fleet.task(task.id)!;
    expect(finished.status).toBe('done');
    expect(finished.health).toBe('finished');
    expect(finished.turns.map(turn => turn.tokens)).toEqual([120, 80]);
    expect(env.requests[1].history.at(-1)?.text).toMatch(/Begin|next|Continue/);
    expect(env.requests[1].system).toContain('Done: billing audit.');
  });

  it.each(['stop', 'stall'])('releases a slot on %s even if the provider never observes cancellation', async reason => {
    const env = setup({ keys: 1, concurrency: 1, stallMs: 1000 });
    let finish!: (result: TurnResult) => void;
    const orphan = new Promise<TurnResult>(resolve => { finish = resolve; });
    const blocked = env.fleet.create({ goal: 'First', provider: 'ollama', model: 'm' });
    const peer = env.fleet.create({ goal: 'Next', provider: 'ollama', model: 'm' });
    env.respondWith(request => request.task.id === blocked.id ? orphan : Promise.resolve({ text: 'Done.\nSTATUS: DONE', tokens: 2 }));
    env.fleet.tick();
    const late = env.requests[0];
    if (reason === 'stop') env.fleet.stop(blocked.id);
    else { env.clock.now += 1001; env.fleet.tick(); }
    await env.fleet.drainTask(blocked.id);
    await settle(env.fleet);
    expect(peer.status).toBe('done');
    expect(blocked.status).toBe(reason === 'stop' ? 'stopped' : 'queued');
    if (reason === 'stop') env.fleet.resume(blocked.id);
    else env.clock.now += 60_000;
    env.respondWith(async () => ({ text: 'Current.\nSTATUS: DONE', tokens: 3 }));
    await settle(env.fleet);
    expect(blocked.status).toBe('done');
    const saved = structuredClone(blocked);
    let changes = 0;
    env.fleet.subscribe(() => { changes++; });
    env.clock.now++;
    late.onProgress();
    await expect(late.beforeEffect()).rejects.toThrow();
    finish({ text: 'Too late.', tokens: 14, approval: {
      id: 'stale', kind: 'edit_file', summary: 'Late preview', detail: '', params: {}, requestedAt: 1,
    } });
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(blocked).toEqual(saved);
    expect(changes).toBe(0);
  });

  it('keeps an interrupted operation attached until its cleanup actually settles', async () => {
    const env = setup({ concurrency: 1 });
    let finish!: () => void;
    let ready!: () => void;
    const started = new Promise<void>(resolve => { ready = resolve; });
    const cleanup = new Promise<void>(resolve => { finish = resolve; });
    env.respondWith(async request => {
      await request.beforeEffect();
      ready();
      await cleanup;
      return { text: 'Done', tokens: 1 };
    });
    const task = env.fleet.create({ goal, provider: 'ollama', model: 'm', autonomy: 'auto' });
    env.fleet.tick();
    await started;
    env.fleet.stop(task.id);
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(() => env.fleet.resume(task.id)).toThrow('active step');
    finish();
    await env.fleet.drainTask(task.id);
    expect(task).toMatchObject({ status: 'stopped', autonomy: 'review' });
    expect(task.turns).toHaveLength(0);
  });

  it('sends a stalled request a continuation nudge, then succeeds', async () => {
    const env = setup({ stallMs: 60_000 });
    let call = 0;
    env.respondWith(request => {
      call += 1;
      if (call === 1) return new Promise((_resolve, reject) => {
        request.signal.addEventListener('abort', () => reject(new Error('Stopped.')));
      });
      return Promise.resolve({ text: `${longReply(2)}\nSTATUS: DONE`, tokens: 30 });
    });
    const task = env.fleet.create({ goal, provider: 'openai', model: 'm' });
    env.fleet.tick();
    env.clock.now += 61_000;
    env.fleet.tick();
    await env.fleet.drain();
    const after = env.fleet.task(task.id)!;
    expect(after.retryAt).toBe(env.clock.now + 30_000);
    expect(after.turns[0].status).toBe('stalled');
    expect(after.stalls).toBe(1);
    expect(after.health).toBe('stalled');
    env.clock.now += 300_000;
    await settle(env.fleet);
    expect(env.requests[1].history.at(-1)?.text).toMatch(/stopped responding/);
    expect(env.fleet.task(task.id)?.status).toBe('done');
    expect(env.pool.list()[0].failures).toBe(0);
  });

  it('starts at once when the owner pauses and resumes during a retry wait', async () => {
    const env = setup();
    env.respondWith(async () => { throw new Error('Connection lost'); });
    const task = env.fleet.create({ goal, provider: 'openai', model: 'm' });
    await settle(env.fleet);
    expect(task.retryAt).toBeGreaterThan(env.clock.now);
    env.fleet.pause(task.id);
    env.fleet.resume(task.id);
    await settle(env.fleet);
    expect(env.requests).toHaveLength(2);
  });

  it('gives up on a task that keeps stalling and asks the owner', async () => {
    const env = setup({ stallMs: 1_000 });
    env.respondWith(request => new Promise((_resolve, reject) => {
      request.signal.addEventListener('abort', () => reject(new Error('Stopped.')));
    }));
    const task = env.fleet.create({ goal, provider: 'openai', model: 'm' });
    for (let round = 0; round < 5; round++) {
      env.fleet.tick();
      env.clock.now += 2_000;
      env.fleet.tick();
      await env.fleet.drain();
      // Each retry waits 30 s, 60 s, ... so move past the wait before the next round.
      env.clock.now += 300_000;
    }
    const after = env.fleet.task(task.id)!;
    expect(after.status).toBe('needs-attention');
    expect(after.error).toMatch(/stopped responding/);
  });

  it('lets explicitly local tasks run concurrently without borrowing a pooled key', async () => {
    const env = setup({ keys: 0, concurrency: 2 });
    env.respondWith(async () => ({ text: 'All done.\nSTATUS: DONE', tokens: 17 }));
    const tasks = (['lmstudio', 'lmstudio', 'ollama'] as const).map(provider => env.fleet.create({ goal, provider, model: 'local' }));
    const other = env.fleet.create({ goal, provider: 'any', model: 'hosted' });
    env.fleet.tick();
    expect(env.fleet.snapshot().totals.running).toBe(2);
    await env.fleet.drain();
    await settle(env.fleet);
    expect(tasks.map(task => task.status)).toEqual(['done', 'done', 'done']);
    expect(other.status).toBe('needs-attention');
    expect(env.requests).toHaveLength(3);
    expect(env.requests.every(request => !request.key)).toBe(true);
    expect(env.fleet.snapshot().totals).toMatchObject({ keys: 0, requests: 3, tokens: 51 });
    expect(tasks.map(task => task.turns[0].keyLabel)).toEqual(['LM Studio', 'LM Studio', 'Ollama']);
  });

  it('keeps local failures out of the key pool and uses the normal failure backoff', async () => {
    const env = setup({ keys: 1 });
    env.respondWith(async () => { throw Object.assign(new Error('Unavailable'), { status: 401 }); });
    const task = env.fleet.create({ goal, provider: 'lmstudio', model: 'local' });
    await settle(env.fleet);
    expect(task.turns[0]?.status).toBe('failed');
    expect(task.retryAt).toBeGreaterThan(env.clock.now);
    expect(env.fleet.snapshot().keys[0]).toMatchObject({ state: 'ready', requests: 0, failures: 0 });
  });

  it('switches to another key after a rate limit without using up a turn', async () => {
    const env = setup({ keys: 2 });
    let first = true;
    env.respondWith(() => {
      if (first) {
        first = false;
        return Promise.reject(Object.assign(new Error('rate limited'), { status: 429, retryAfter: '30' }));
      }
      return Promise.resolve({ text: `${longReply(1)}\nSTATUS: DONE`, tokens: 40 });
    });
    const task = env.fleet.create({ goal, provider: 'openai', model: 'm' });
    env.fleet.tick();
    await env.fleet.drain();
    const limited = env.fleet.snapshot().keys.find(key => key.rateLimits === 1)!;
    expect(limited.state).toBe('cooling');
    expect(env.fleet.task(task.id)?.turns).toHaveLength(0);
    env.fleet.tick();
    await env.fleet.drain();
    expect(env.fleet.task(task.id)?.status).toBe('done');
    expect(env.requests[1].key!.id).not.toBe(limited.id);
  });

  it('turns off a key the provider rejects and carries on with another', async () => {
    const env = setup({ keys: 2 });
    let first = true;
    env.respondWith(() => {
      if (first) { first = false; return Promise.reject(Object.assign(new Error('nope'), { status: 401 })); }
      return Promise.resolve({ text: `${longReply(1)}\nSTATUS: DONE`, tokens: 5 });
    });
    const task = env.fleet.create({ goal, provider: 'openai', model: 'm' });
    env.fleet.tick();
    await env.fleet.drain();
    expect(env.fleet.snapshot().keys.filter(key => !key.enabled)).toHaveLength(1);
    env.fleet.tick();
    await env.fleet.drain();
    expect(env.fleet.task(task.id)?.status).toBe('done');
  });

  it('marks a task as needing attention when no key exists for its provider', () => {
    const env = setup({ keys: 1, provider: 'openai' });
    const task = env.fleet.create({ goal, provider: 'google', model: 'gemini' });
    env.fleet.tick();
    expect(env.fleet.task(task.id)?.status).toBe('needs-attention');
    expect(env.fleet.task(task.id)?.error).toMatch(/No enabled key for google/);
  });

  it('pauses a running task, keeps its progress, and resumes it later', async () => {
    const env = setup();
    env.respondWith(request => new Promise((_resolve, reject) => {
      request.signal.addEventListener('abort', () => reject(new Error('Stopped.')));
    }));
    const task = env.fleet.create({ goal, provider: 'openai', model: 'm' });
    env.fleet.tick();
    env.fleet.pause(task.id);
    await env.fleet.drain();
    expect(env.fleet.task(task.id)?.status).toBe('paused');
    expect(env.pool.list()[0].state).toBe('ready');
    env.respondWith(() => Promise.resolve({ text: `${longReply(1)}\nSTATUS: DONE`, tokens: 5 }));
    env.fleet.resume(task.id);
    await settle(env.fleet);
    expect(env.fleet.task(task.id)?.status).toBe('done');
  });

  it('stops a task for good', async () => {
    const env = setup();
    env.respondWith(request => new Promise((_resolve, reject) => {
      request.signal.addEventListener('abort', () => reject(new Error('Stopped.')));
    }));
    const task = env.fleet.create({ goal, provider: 'openai', model: 'm' });
    env.fleet.tick();
    env.fleet.stop(task.id);
    await env.fleet.drain();
    expect(env.fleet.task(task.id)?.status).toBe('stopped');
    expect(() => env.fleet.resume(task.id)).not.toThrow();
  });

  it('nudges a task back when two replies in a row drift away from the goal', async () => {
    const env = setup({ keys: 1 });
    const drift = 'Recipe notes about lemon cake, glaze thickness, oven timing and pans. Everything here is about baking, nothing about the audit. '.repeat(3);
    env.respondWith(() => Promise.resolve({ text: `${drift}\nSTATUS: CONTINUE`, tokens: 5 }));
    const task = env.fleet.create({ goal, provider: 'openai', model: 'm', maxTurns: 40 });
    await settle(env.fleet);
    await settle(env.fleet);
    const after = env.fleet.task(task.id)!;
    expect(after.health).toBe('drifting');
    expect(after.interventions).toBe(1);
    expect(after.pendingNudge).toMatch(/drifted/);
    expect(after.status).toBe('queued');
  });

  it.each([false, true])('resumes after one turn with the next instruction and the saved checkpoint (legacy %s)', async legacy => {
    const env = setup();
    const task = env.fleet.create({ goal, provider: 'openai', model: 'm', maxTurns: 1 });
    env.respondWith(async () => ({ text: 'CHECKPOINT: First step complete.\nSTATUS: CONTINUE', tokens: 4 }));
    await settle(env.fleet);
    expect(task.status).toBe('needs-attention');
    expect(task.pendingNudge).toMatch(/^Continue with the next/);
    expect(task.error).toContain('1 turn.');
    if (legacy) task.pendingNudge = task.turns[0].nudge;
    env.fleet.resume(task.id);
    env.respondWith(async () => ({ text: 'STATUS: DONE', tokens: 4 }));
    await settle(env.fleet);
    expect(env.requests[1].history.at(-1)?.text).toMatch(/^Continue with the next/);
    expect(env.requests[1].system).toContain('First step complete.');
    expect(task.status).toBe('done');
  });

  it('preserves a fresh tool result instead of resending the prior instruction at a turn limit', async () => {
    const env = setup();
    const task = env.fleet.create({ goal, provider: 'openai', model: 'm', maxTurns: 1 });
    env.respondWith(async () => ({ text: 'Read notes', tokens: 4, toolResult: 'Latest notes' }));
    await settle(env.fleet);
    env.fleet.resume(task.id);
    expect(task.pendingNudge).toContain('Latest notes');
  });

  it('stops at the turn limit and can be resumed with more turns', async () => {
    const env = setup();
    env.respondWith(() => Promise.resolve({ text: `${longReply(1)}\nSTATUS: CONTINUE`, tokens: 5 }));
    const task = env.fleet.create({ goal, provider: 'openai', model: 'm', maxTurns: 2 });
    await settle(env.fleet);
    await settle(env.fleet);
    expect(env.fleet.task(task.id)?.status).toBe('needs-attention');
    env.fleet.resume(task.id);
    // The owner's limit stays as set; Resume grants the extra turns separately.
    expect(env.fleet.task(task.id)?.maxTurns).toBe(2);
    expect(env.fleet.task(task.id)?.turnGrant).toBe(20);
  });

  it('rejects an empty goal and clamps concurrency to a safe range', () => {
    const env = setup();
    expect(() => env.fleet.create({ goal: '   ', provider: 'any', model: 'm' })).toThrow(/Describe the goal/);
    env.fleet.setConcurrency(500);
    expect(env.fleet.concurrency).toBe(50);
    env.fleet.setConcurrency(0);
    expect(env.fleet.concurrency).toBe(1);
  });

  it('keeps secrets out of what it saves or shows', async () => {
    const env = setup();
    env.respondWith(() => Promise.resolve({ text: `${longReply(1)}\nSTATUS: DONE`, tokens: 5 }));
    env.fleet.create({ goal, provider: 'openai', model: 'm' });
    await settle(env.fleet);
    expect(JSON.stringify(env.fleet.snapshot())).not.toMatch(/key-0|key-1/);
    expect(JSON.stringify(env.saved)).not.toMatch(/key-0|key-1/);
  });
});

describe('task persistence', () => {
  it('reloads a task that was running as queued, so it continues from its checkpoint', () => {
    const task = sanitizeTask({
      id: 'abc-123', title: 'Audit', goal: goal, provider: 'openai', model: 'm', maxTurns: 9999,
      status: 'running', health: 'stalled', checkpoint: 'x', turns: [{ index: 1, at: 5, keyLabel: 'K', nudge: 'n', status: 'done', text: 't', tokens: 1 }, 'junk'],
      interventions: -3, stalls: 0, consecutiveErrors: 0, pendingNudge: 'p', createdAt: 1, updatedAt: 2, lastActivity: 3,
    });
    expect(task?.status).toBe('queued');
    expect(task?.healthNote).toMatch(/continuing/i);
    expect(task?.maxTurns).toBe(200);
    expect(task?.turns).toHaveLength(1);
    expect(task?.interventions).toBe(0);
  });

  it('rejects records with unsafe ids or unknown providers', () => {
    expect(sanitizeTask({ id: '../escape', provider: 'openai' })).toBeUndefined();
    expect(sanitizeTask({ id: 'ok-id', provider: 'mystery' })).toBeUndefined();
  });
});
