import { describe, expect, it } from 'vitest';
import { fleetWatch, replyWatch, retryCapMs, retryDelayMs } from '../src/continuity-status';

const base = { enabled: true, stallSeconds: 90 };

describe('chat reply status', () => {
  it('stays quiet for an ordinary finished reply', () => {
    expect(replyWatch({ ...base, status: 'done' })).toBeUndefined();
  });

  it('shows Watching while a reply streams, with the limit in plain words', () => {
    expect(replyWatch({ ...base, status: 'streaming' })).toEqual({
      label: 'Watching', detail: 'Orbit restarts this reply if it goes silent for 90 seconds.', tone: 'active',
    });
  });

  it('says nothing about restarts while a hosted reply the owner has not agreed to resend is running, and explains it once it goes silent', () => {
    expect(replyWatch({ ...base, status: 'streaming', resend: false })).toBeUndefined();
    expect(replyWatch({ ...base, status: 'error', resend: false, error: 'The model stopped responding. Try again.' })).toMatchObject({ label: 'Needs you' });
    expect(replyWatch({ ...base, status: 'streaming', resend: true })?.label).toBe('Watching');
  });

  it('shows Restarted once a silent reply was restarted', () => {
    const view = replyWatch({ ...base, status: 'streaming', restarts: 1 });
    expect(view?.label).toBe('Restarted');
    expect(view?.detail).toContain('90 seconds');
  });

  it('says Off when auto-continue is switched off', () => {
    expect(replyWatch({ ...base, enabled: false, status: 'streaming' })?.label).toBe('Off');
  });

  it('asks for the owner when the step limit paused the work', () => {
    expect(replyWatch({ ...base, status: 'done', pausedAtLimit: true })).toMatchObject({ label: 'Needs you', tone: 'attention' });
  });

  it('asks for the owner on an error and shows the error text', () => {
    expect(replyWatch({ ...base, status: 'error', error: 'Rate limit reached.' })).toEqual({
      label: 'Needs you', detail: 'Rate limit reached.', tone: 'attention',
    });
  });

  it('reports a stopped reply as Paused', () => {
    expect(replyWatch({ ...base, status: 'cancelled' })?.label).toBe('Paused');
  });

  it('summarises a finished run that needed continuations or restarts', () => {
    expect(replyWatch({ ...base, status: 'done', continuation: 2, restarts: 1 })).toEqual({
      label: 'Done', detail: 'Finished after 2 automatic steps and 1 restart.', tone: 'quiet',
    });
    expect(replyWatch({ ...base, status: 'done', continuation: 1 })?.detail).toBe('Finished after 1 automatic step.');
  });
});

describe('retry timing', () => {
  it('waits 30 seconds, then doubles, and never more than 5 minutes', () => {
    expect([1, 2, 3, 4].map(retryDelayMs)).toEqual([30_000, 60_000, 120_000, 240_000]);
    expect(retryDelayMs(5)).toBe(retryCapMs);
    expect(retryDelayMs(40)).toBe(retryCapMs);
    expect(retryDelayMs(0)).toBe(30_000);
  });

  it('tells the owner when a restarted reply will be retried', () => {
    const view = replyWatch({ ...base, status: 'error', error: 'No response for 90 seconds. Orbit is asking the model to continue.', restarts: 1, retryInSeconds: 30 });
    expect(view?.label).toBe('Restarted');
    expect(view?.detail).toContain('Retrying in 30 s.');
  });
});

describe('fleet task status', () => {
  it('uses the same words for running, restarted, needs-you and done tasks', () => {
    expect(fleetWatch('running').label).toBe('Watching');
    expect(fleetWatch('running', 2).label).toBe('Restarted');
    expect(fleetWatch('needs-attention').label).toBe('Needs you');
    expect(fleetWatch('done').label).toBe('Done');
  });

  it('shows stopped and paused tasks as Paused with a resume hint', () => {
    expect(fleetWatch('paused')).toMatchObject({ label: 'Paused', detail: 'Paused. Resume to continue.' });
    expect(fleetWatch('stopped').label).toBe('Paused');
  });

  it('explains a queued task and a task waiting for a key', () => {
    expect(fleetWatch('queued').detail).toBe('Waiting to start.');
    expect(fleetWatch('waiting-key').detail).toBe('Waiting for a free key.');
  });
});
