import { describe, expect, it } from 'vitest';
import { Fleet, type TurnRequest } from '../src/main/fleet/fleet';
import { KeyPool, fingerprintOf } from '../src/main/fleet/keys';
import { sanitizeTask } from '../src/main/fleet/store';
import { steerLimits, type FleetTask } from '../src/fleet-types';

const reply = (step: number) => `Step ${step}: traced the retry policy in the billing service and noted the next path to audit for the findings report.\nSTATUS: CONTINUE`;

function setup() {
  const clock = { now: 1_000_000 };
  const pool = new KeyPool(() => clock.now);
  pool.add({ provider: 'openai', secretFingerprint: fingerprintOf('key'), mask: '••••1', label: 'K1' });
  const requests: TurnRequest[] = [];
  let release: (() => void) | undefined;
  let hold = false;
  const fleet = new Fleet({
    pool,
    concurrency: 2,
    stallMs: 60_000,
    clock: () => clock.now,
    runTurn: request => {
      requests.push(request);
      const answer = { text: reply(requests.length), tokens: 10 };
      if (!hold) return Promise.resolve(answer);
      return new Promise(resolve => { release = () => resolve(answer); });
    },
  });
  const task = fleet.create({ goal: 'Audit the billing service for retry bugs and write the findings report', provider: 'openai', model: 'm' });
  return {
    fleet, requests, id: task.id,
    hold(value: boolean) { hold = value; },
    release() { release?.(); },
    async step() { fleet.tick(); await fleet.drain(); },
  };
}

const lastUser = (request: TurnRequest) => request.history[request.history.length - 1].text;

describe('steering a running fleet task', () => {
  it('sends guidance with the next turn, then keeps it in the instructions', async () => {
    const env = setup();
    await env.step();
    expect(lastUser(env.requests[0])).not.toContain('guidance');
    env.fleet.steer(env.id, '  Keep the public API as it is.  ');
    expect(env.fleet.require(env.id).guidance).toEqual(['Keep the public API as it is.']);
    await env.step();
    expect(lastUser(env.requests[1])).toMatch(/^The owner added guidance while you worked\. Follow it from now on:\n- Keep the public API as it is\.\n\n/);
    const task = env.fleet.require(env.id);
    expect(task.guidance).toBeUndefined();
    expect(task.steered).toEqual(['Keep the public API as it is.']);
    expect(task.turns[1].nudge).toContain('Keep the public API as it is.');
    await env.step();
    expect(lastUser(env.requests[2])).not.toMatch(/^The owner added guidance/);
    expect(env.requests[2].system).toContain('Guidance from the owner, oldest first. Follow it; later guidance wins:\n- Keep the public API as it is.');
  });

  it('asks for the finished result without step labels', async () => {
    const env = setup();
    await env.step();
    expect(env.requests[0].system).toContain('write the result itself in the form the goal asks for, without labels such as "Step:" or "Result:"');
  });

  it('keeps guidance that arrives during a turn for the turn after it', async () => {
    const env = setup();
    env.fleet.steer(env.id, 'First note');
    env.hold(true);
    env.fleet.tick();
    env.fleet.steer(env.id, 'Second note');
    env.release();
    await env.fleet.drain();
    expect(lastUser(env.requests[0])).toContain('- First note');
    expect(lastUser(env.requests[0])).not.toContain('Second note');
    expect(env.fleet.require(env.id).guidance).toEqual(['Second note']);
    env.hold(false);
    await env.step();
    expect(lastUser(env.requests[1])).toContain('- Second note');
    expect(env.fleet.require(env.id).steered).toEqual(['First note', 'Second note']);
  });

  it('refuses empty guidance, ended tasks, waiting questions and too many notes', () => {
    const env = setup();
    expect(() => env.fleet.steer(env.id, '   ')).toThrow('Enter the guidance to send.');
    for (let index = 0; index < steerLimits.pending; index++) env.fleet.steer(env.id, 'Note ' + index);
    expect(() => env.fleet.steer(env.id, 'One more')).toThrow(/already sent/);
    env.fleet.require(env.id).question = 'Which report format?';
    expect(() => env.fleet.steer(env.id, 'x')).toThrow(/Answer the task’s question/);
    env.fleet.stop(env.id);
    env.fleet.require(env.id).question = undefined;
    expect(() => env.fleet.steer(env.id, 'x')).toThrow(/has ended/);
  });

  it('trims long guidance and keeps it across a restart', () => {
    const env = setup();
    env.fleet.steer(env.id, 'a'.repeat(steerLimits.length + 50));
    const saved = sanitizeTask(JSON.parse(JSON.stringify({ ...env.fleet.require(env.id), steered: ['old', 7, ''] }))) as FleetTask;
    expect(saved.guidance?.[0]).toHaveLength(steerLimits.length);
    expect(saved.steered).toEqual(['old']);
    const plain = sanitizeTask(JSON.parse(JSON.stringify({ ...env.fleet.require(env.id), guidance: 'not a list' }))) as FleetTask;
    expect(plain.guidance).toBeUndefined();
  });
});

it('reads guidance that arrived during the last turn before it calls the work done', async () => {
  const pool = new KeyPool();
  pool.add({ provider: 'openai', secretFingerprint: fingerprintOf('key'), mask: '••••1', label: 'K1' });
  const requests: TurnRequest[] = [];
  const fleet: Fleet = new Fleet({ pool, concurrency: 1, runTurn: async request => {
    requests.push(request);
    if (requests.length === 1) fleet.steer(request.task.id, 'Use cents.');
    return { text: 'Finished the report.\nSTATUS: DONE', tokens: 10 };
  } });
  const { id } = fleet.create({ goal: 'Write the report', provider: 'openai', model: 'm' });
  fleet.tick();
  await fleet.drain();
  expect(fleet.require(id).status).toBe('queued');
  fleet.tick();
  await fleet.drain();
  expect(fleet.require(id)).toMatchObject({ status: 'done', steered: ['Use cents.'] });
  expect(lastUser(requests[1])).toContain('Use cents.');
  expect(requests).toHaveLength(2);
});
