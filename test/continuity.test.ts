import { describe, expect, it } from 'vitest';
import { continuationFor, continuityOptions, continuationLimit, instructionFor, lastGoal, stallMs, StallWatch, stripStatus } from '../src/main/continuity';

const goal = 'Audit the billing service for retry bugs and write the findings to a markdown report';
const long = (text: string) => text.repeat(Math.ceil(220 / text.length)).slice(0, 220);

describe('chat continuity', () => {
  it('asks Plan and Act for a status line, and leaves plain chat alone', () => {
    expect(instructionFor('chat')).toBeUndefined();
    expect(instructionFor('act')).toContain('STATUS: CONTINUE');
    expect(instructionFor('plan')).toContain('STATUS: DONE');
  });

  it('removes the status line from what the person sees', () => {
    expect(stripStatus('Found two retry bugs.\nSTATUS: CONTINUE')).toBe('Found two retry bugs.');
    expect(stripStatus('All done.\n**STATUS: DONE**')).toBe('All done.');
    expect(stripStatus('No status here')).toBe('No status here');
  });

  it('continues a plan when the model appends the status to the last sentence', () => {
    const step = '2. Choose programming language and development environment for the calculator.';
    const latest = step + ' STATUS: CONTINUE';
    expect(continuationFor({ goal: 'Design a calculator', replies: [], latest, used: 1, allowed: true }).action).toBe('continue');
    expect(stripStatus(latest)).toBe(step);
    expect(stripStatus(step + ' **STATUS: DONE**  ')).toBe(step);
    for (const literal of ['Current status: done', 'Write STATUS: DONE in this file.', 'Use `STATUS: CONTINUE`']) {
      expect(stripStatus(literal)).toBe(literal);
    }
  });

  it('continues after a reply that asks to continue, with a nudge', () => {
    const decision = continuationFor({ goal, replies: [{ text: long('Reading the billing files. '), status: 'done' }],
      latest: 'Reading the billing files.\nSTATUS: CONTINUE', used: 0, allowed: true });
    expect(decision.action).toBe('continue');
    if (decision.action === 'continue') expect(decision.nudge).toContain('next concrete step');
  });

  it('stops when the model reports done, or when the reply has no status line', () => {
    expect(continuationFor({ goal, replies: [], latest: 'Finished.\nSTATUS: DONE', used: 0, allowed: true }).action).toBe('stop');
    expect(continuationFor({ goal, replies: [], latest: 'Finished.', used: 0, allowed: true }).action).toBe('stop');
  });

  it('respects the turn budget and the continuation limit', () => {
    expect(continuationFor({ goal, replies: [], latest: 'Next.\nSTATUS: CONTINUE', used: 0, allowed: false }).action).toBe('stop');
    expect(continuationFor({ goal, replies: [], latest: 'Next.\nSTATUS: CONTINUE', used: continuationLimit, allowed: true }).action).toBe('stop');
  });

  it('uses the loop nudge when the last replies repeat each other', () => {
    const same = long('Checking the same invoice again and again. ');
    const replies = [same, same, same].map(text => ({ text, status: 'done' as const }));
    const decision = continuationFor({ goal, replies, latest: same + '\nSTATUS: CONTINUE', used: 0, allowed: true });
    expect(decision).toMatchObject({ action: 'continue', health: 'looping' });
  });

  it('finds the goal in the latest user message', () => {
    expect(lastGoal([{ role: 'user', text: 'first' }, { role: 'assistant', text: 'ok' }, { role: 'user', text: 'second' }])).toBe('second');
    expect(lastGoal([])).toBe('');
    const lookup = { role: 'user', text: 'What is the weather?', displayOnly: true };
    expect(lastGoal([{ role: 'user', text: 'Summarize notes.md' }, lookup])).toBe('Summarize notes.md');
    expect(lastGoal([lookup])).toBe('');
  });
});

describe('continuity settings', () => {
  it('accepts a switch and a stall limit from the list, and rejects anything else', () => {
    expect(continuityOptions({ autoContinue: false, stallSeconds: 180 })).toEqual({ autoContinue: false, stallSeconds: 180 });
    expect(continuityOptions({ autoContinue: true, stallSeconds: 45 })).toBeUndefined();
    // Resending to a hosted service needs a clear yes. Settings saved before this choice existed don't have one.
    expect(continuityOptions({ autoContinue: true, stallSeconds: 90, resendHosted: true })).toEqual({ autoContinue: true, stallSeconds: 90, resendHosted: true });
    for (const resendHosted of [undefined, false, 'yes', 1])
      expect(continuityOptions({ autoContinue: true, stallSeconds: 90, resendHosted })).toEqual({ autoContinue: true, stallSeconds: 90 });
    expect(continuityOptions({ autoContinue: 'yes', stallSeconds: 90 })).toBeUndefined();
    expect(continuityOptions(null)).toBeUndefined();
  });
});

describe('stall watch', () => {
  it('fires once after the silence passes the limit', () => {
    let now = 0;
    const watch = new StallWatch(() => now, stallMs);
    now = stallMs - 1;
    expect(watch.check()).toBe(false);
    now = stallMs + 1;
    expect(watch.check()).toBe(true);
    expect(watch.check()).toBe(false);
    expect(watch.stalled).toBe(true);
  });

  it('is reset by activity and paused while the provider is waiting', () => {
    let now = 0;
    const watch = new StallWatch(() => now, 1000);
    now = 900;
    watch.touch();
    now = 1800;
    expect(watch.check()).toBe(false);
    watch.pause(true);
    now = 10_000;
    expect(watch.check()).toBe(false);
    watch.pause(false);
    now = 10_500;
    expect(watch.check()).toBe(false);
    now = 12_000;
    expect(watch.check()).toBe(true);
  });
});
