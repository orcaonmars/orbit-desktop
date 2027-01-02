import { describe, expect, it } from 'vitest';
import { Fleet, type TurnRequest, type TurnResult } from '../src/main/fleet/fleet';
import { KeyPool, fingerprintOf } from '../src/main/fleet/keys';
import { costField, refused, turnCostMicros } from '../src/main/fleet/spend';
import { UnreachedError } from '../src/main/provider';
import { sanitizeTask } from '../src/main/fleet/store';
import { spendCapFromUsd, spendCapNote, spendUnpricedNote } from '../src/fleet-types';

const goal = 'Audit the billing service for retry bugs and write the findings to a markdown report';
const reply = (step: number) => `Step ${step}: audited the billing ingestion path and traced the retry policy for the findings report. Next, the refund retry path needs review.\nSTATUS: CONTINUE`;

function setup() {
  const clock = { now: 1_000_000 };
  const pool = new KeyPool(() => clock.now);
  pool.add({ provider: 'openai', secretFingerprint: fingerprintOf('key-0'), mask: '••••0', label: 'K0' });
  const requests: TurnRequest[] = [];
  let respond: (request: TurnRequest) => Promise<TurnResult> = async () => ({ text: reply(1), tokens: 50, costMicros: 400_000 });
  const fleet = new Fleet({ pool, concurrency: 2, stallMs: 60_000, clock: () => clock.now, persist: async () => {},
    runTurn: request => { requests.push(request); return respond(request); } });
  return { fleet, clock, requests, respondWith(fn: typeof respond) { respond = fn; } };
}

async function settle(fleet: Fleet) {
  fleet.tick();
  await fleet.drain();
}

describe('Fleet spending cap', () => {
  it('pauses a task once its spending reaches the cap and never lets Resume raise it', async () => {
    const env = setup();
    const task = env.fleet.create({ goal, provider: 'openai', model: 'gpt-5-mini', spendCapUsd: 1 });
    expect(task).toMatchObject({ spendCapMicros: 1_000_000, spentMicros: 0 });
    for (let round = 0; round < 6; round++) await settle(env.fleet);
    expect(env.requests).toHaveLength(3);
    expect(task.spentMicros).toBe(1_200_000);
    expect(task.status).toBe('paused');
    expect(task.healthNote).toBe(spendCapNote);
    expect(() => env.fleet.resume(task.id)).toThrow(/spending cap/);
    await settle(env.fleet);
    expect(env.requests).toHaveLength(3);
  });

  it('pauses after each turn whose cost Pagoda cannot price, and Resume allows one more', async () => {
    const env = setup();
    env.respondWith(async () => ({ text: reply(1), tokens: 50 }));
    const task = env.fleet.create({ goal, provider: 'openai', model: 'unlisted-model', spendCapUsd: 5 });
    await settle(env.fleet);
    await settle(env.fleet);
    expect(env.requests).toHaveLength(1);
    expect(task.status).toBe('paused');
    expect(task.healthNote).toBe(spendUnpricedNote);
    env.fleet.resume(task.id);
    await settle(env.fleet);
    await settle(env.fleet);
    expect(env.requests).toHaveLength(2);
    expect(task.status).toBe('paused');
  });

  it('leaves a pending approval in place and holds only the next turn', async () => {
    const env = setup();
    env.respondWith(async () => ({ text: 'Requested write_file', tokens: 50, costMicros: 2_000_000,
      approval: { id: 'a1', kind: 'write_file', summary: 'Write a.txt', detail: 'x', params: {}, requestedAt: 1 } }));
    const task = env.fleet.create({ goal, provider: 'openai', model: 'gpt-5-mini', spendCapUsd: 1 });
    await settle(env.fleet);
    expect(task.status).toBe('needs-attention');
    expect(task.approval?.id).toBe('a1');
    expect(task.spentMicros).toBe(2_000_000);
  });

  it('counts a paid reply when the owner pauses as it arrives', async () => {
    const env = setup();
    env.respondWith(async request => {
      env.fleet.pause(request.task.id);
      return { text: reply(1), tokens: 50, costMicros: 1_000_000 };
    });
    const task = env.fleet.create({ goal, provider: 'openai', model: 'gpt-5-mini', spendCapUsd: 1 });
    await settle(env.fleet);
    expect(task.status).toBe('paused');
    expect(task.spentMicros).toBe(1_000_000);
    expect(() => env.fleet.resume(task.id)).toThrow(/spending cap/);
  });

  it('counts a paid reply once when its step fails, and holds the retry at the cap', async () => {
    const env = setup();
    env.respondWith(async request => {
      request.onCost?.(1_000_000);
      request.onCost?.(1_000_000);
      throw new Error('The step failed.');
    });
    const task = env.fleet.create({ goal, provider: 'openai', model: 'gpt-5-mini', spendCapUsd: 1 });
    await settle(env.fleet);
    expect(task.spentMicros).toBe(1_000_000);
    env.clock.now += 3_600_000;
    await settle(env.fleet);
    expect(env.requests).toHaveLength(1);
    expect(task.healthNote).toBe(spendCapNote);
  });

  it.each(['approval', 'question'] as const)('still holds an unpriced turn after its %s is answered, even across a restart', async kind => {
    const env = setup();
    env.respondWith(async () => ({ text: 'Needs the owner', tokens: 50, ...(kind === 'question' ? { question: 'Which file?' }
      : { approval: { id: 'a1', kind: 'write_file', summary: 'Write a.txt', detail: 'x', params: {}, requestedAt: 1 } as const }) }));
    const task = env.fleet.create({ goal, provider: 'openai', model: 'unlisted-model', spendCapUsd: 5 });
    await settle(env.fleet);
    expect(task.status).toBe('needs-attention');
    expect(sanitizeTask(structuredClone(task))?.spendUnpriced).toBe(true);
    if (kind === 'question') env.fleet.answer(task.id, 'a.txt', task.questionRevision);
    else env.fleet.continueWith(task.id, 'Declined.');
    await settle(env.fleet);
    expect(env.requests).toHaveLength(1);
    expect(task.status).toBe('paused');
    expect(task.healthNote).toBe(spendUnpricedNote);
    env.fleet.resume(task.id);
    await settle(env.fleet);
    expect(env.requests).toHaveLength(2);
  });

  it('remembers replies whose cost never arrived, also after Resume and a restart', async () => {
    const env = setup();
    env.respondWith(async () => ({ text: reply(1), tokens: 50 }));
    const task = env.fleet.create({ goal, provider: 'openai', model: 'unlisted-model', spendCapUsd: 5 });
    await settle(env.fleet);
    env.respondWith(async () => { throw new Error('The connection was lost.'); });
    env.fleet.resume(task.id);
    await settle(env.fleet);
    expect(task).toMatchObject({ spentMicros: 0, unknownReplies: 2 });
    expect(sanitizeTask(structuredClone(task))?.unknownReplies).toBe(2);
    // A request the provider refused never got a reply.
    env.respondWith(async () => { throw Object.assign(new Error('Slow down.'), { status: 429 }); });
    env.clock.now += 3_600_000;
    await settle(env.fleet);
    expect(task.unknownReplies).toBe(2);
  });

  it.each([[400, true], [401, true], [402, true], [404, true], [413, true], [429, true], [503, true], [529, true], [408, false], [499, false], [500, false], [502, false], [504, false], [524, false], [302, false]])(
    'reads status %i as a clear refusal: %s', (status, free) => {
      expect(refused({ status })).toBe(free);
      // The same number can also end a reply that had already begun.
      expect(refused({ status, interrupted: true })).toBe(false);
    });

  it('never takes a failure without a status for a refusal', () => {
    for (const error of [undefined, null, new Error('Lost.'), { status: '429' }]) expect(refused(error)).toBe(false);
    // Pagoda never reached the provider, so nothing was billed.
    expect(refused(new UnreachedError('No connection.'))).toBe(true);
  });

  it.each([[502, 1], [503, undefined]])('counts a %i that may be billed as unknown, and carries on by itself either way', async (status, unknown) => {
    const env = setup();
    let failed = false;
    env.respondWith(async () => {
      if (failed) return { text: reply(1), tokens: 50, costMicros: 10_000 };
      failed = true;
      throw Object.assign(new Error('Unavailable.'), { status });
    });
    const task = env.fleet.create({ goal, provider: 'openai', model: 'gpt-5-mini', spendCapUsd: 5 });
    await settle(env.fleet);
    expect(task).toMatchObject({ status: 'queued', spentMicros: 0 });
    expect(task.unknownReplies).toBe(unknown);
    expect(task.spendUnpriced).toBeUndefined();
    env.clock.now += 3_600_000;
    await settle(env.fleet);
    expect(task).toMatchObject({ status: 'queued', spentMicros: 10_000 });
    expect(task.unknownReplies).toBe(unknown);
  });

  it('takes a stopped reply off the unknown ones when its cost arrives after all', async () => {
    const env = setup();
    let request!: TurnRequest;
    env.respondWith(value => { request = value; return new Promise(() => {}); });
    const task = env.fleet.create({ goal, provider: 'openai', model: 'gpt-5-mini', spendCapUsd: 5 });
    env.fleet.tick();
    env.fleet.stop(task.id);
    await env.fleet.drain();
    expect(task).toMatchObject({ spentMicros: 0, unknownReplies: 1 });
    request.onCost?.(250_000);
    expect(task.spentMicros).toBe(250_000);
    expect(task.unknownReplies).toBeUndefined();
  });

  it('counts spend without a cap and keeps running', async () => {
    const env = setup();
    const task = env.fleet.create({ goal, provider: 'openai', model: 'gpt-5-mini' });
    await settle(env.fleet);
    await settle(env.fleet);
    expect(task.spendCapMicros).toBeUndefined();
    expect(task.spentMicros).toBe(800_000);
    expect(task.status).not.toBe('paused');
  });

  it('accepts only caps within range', () => {
    expect(spendCapFromUsd(undefined)).toBeUndefined();
    expect(spendCapFromUsd(0)).toBeUndefined();
    expect(spendCapFromUsd(2.5)).toBe(2_500_000);
    for (const bad of [-1, 0.001, 1001, Number.NaN, '3']) expect(() => spendCapFromUsd(bad)).toThrow(/spending cap/);
    expect(() => setup().fleet.create({ goal, provider: 'openai', model: 'm', spendCapUsd: 5000 })).toThrow(/spending cap/);
  });

  it('prices a turn from reported usage, treats a model on this PC as free and never guesses', () => {
    expect(turnCostMicros('openai', { total: 10, estimatedUsd: 0.0013 })).toBe(1300);
    expect(turnCostMicros('openrouter', { total: 10, credits: 0.02, estimatedUsd: 0.5 })).toBe(20_000);
    expect(turnCostMicros('lmstudio', undefined)).toBe(0);
    // The owner's price fills a gap. It never replaces a reported cost or Pagoda's own price, or guesses missing counts.
    const rate = { input: 2, output: 10 };
    expect(turnCostMicros('mistral', { input: 1000, output: 100, cached: 900 }, rate)).toBe(3000);
    expect(turnCostMicros('openai', { input: 1000, output: 100, estimatedUsd: 0.0013 }, rate)).toBe(1300);
    expect(turnCostMicros('mistral', { total: 1100 }, rate)).toBeUndefined();
    expect(turnCostMicros('mistral', undefined, rate)).toBeUndefined();
    expect(turnCostMicros('openai', { total: 10 })).toBeUndefined();
    expect(turnCostMicros('codex', { total: 10 })).toBeUndefined();
    // A free reply is a known zero. A part of a millionth still counts as one, so a total is never too low.
    expect(turnCostMicros('openrouter', { total: 10, credits: 0 })).toBe(0);
    expect(turnCostMicros('openai', { total: 10, estimatedUsd: 0.0000001 })).toBe(1);
    // A broken report is unknown, never free.
    for (const estimatedUsd of [Number.NaN, Number.POSITIVE_INFINITY, -0.5]) expect(turnCostMicros('openai', { total: 10, estimatedUsd }), String(estimatedUsd)).toBeUndefined();
    expect(costField(undefined)).toEqual({});
    expect(costField(0)).toEqual({ costMicros: 0 });
  });

  it('reads a damaged saved cap as already spent, not as no cap', async () => {
    const env = setup();
    const task = env.fleet.create({ goal, provider: 'openai', model: 'gpt-5-mini', spendCapUsd: 1 });
    expect(sanitizeTask({ ...task, spendCapMicros: -5 })?.spendCapMicros).toBe(0);
    expect(sanitizeTask({ ...task, spendCapMicros: 1.5 })?.spendCapMicros).toBe(0);
    expect(sanitizeTask({ ...task, spendCapMicros: 2_000_000, spentMicros: 300 })).toMatchObject({ spendCapMicros: 2_000_000, spentMicros: 300 });
    const plain = { ...task };
    delete plain.spendCapMicros;
    expect(sanitizeTask(plain)?.spendCapMicros).toBeUndefined();
  });
});
