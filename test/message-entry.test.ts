import { describe, expect, it } from 'vitest';
import { restingPath } from '../src/ui/motion';
import { enteringMessages, finishedReply, unpaintedEntries } from '../src/ui/use-message-entry';

const before = { user: 'question', reply: 'answer' };
const idle = { thread: 'a', sending: false, streaming: false, ...before };
const send = { ...idle, pending: 'a', sending: true };
const stream = { ...send, streaming: true };
const done = { ...idle, user: 'new-question', reply: 'new-answer' };
const still = { sent: false, stream: false };
const receipt = { thread: 'a', before, user: true, reply: true };

describe('chat entrances', () => {
  it('animates only a new send and the first answer frame, never a later token', () => {
    expect(enteringMessages(idle, send)).toEqual({ ...still, sent: true });
    expect(enteringMessages(send, stream)).toEqual({ ...still, stream: true });
    expect(enteringMessages(stream, stream)).toEqual(still);
    expect(enteringMessages(stream, done)).toEqual(still);
    expect(enteringMessages(done, send)).toEqual({ ...still, sent: true });
  });

  it('passes unplayed entrances to the new saved rows, individually', () => {
    expect(unpaintedEntries(receipt, done)).toEqual(['new-question', 'new-answer']);
    expect(unpaintedEntries({ ...receipt, user: false }, done)).toEqual(['new-answer']);
    expect(unpaintedEntries({ ...receipt, reply: false }, done)).toEqual(['new-question']);
    expect(unpaintedEntries({ ...receipt, user: false, reply: false }, done)).toEqual([]);
    expect(unpaintedEntries(receipt, stream)).toEqual([]);
  });

  it('settles only a new reply that ended in the open chat', () => {
    expect(finishedReply(stream, done)).toBe(true);
    expect(finishedReply(send, done)).toBe(true);
    expect(finishedReply(stream, idle)).toBe(false);
    expect(finishedReply(stream, { ...idle, user: 'new-question', reply: undefined })).toBe(false);
    expect(finishedReply(idle, done)).toBe(false);
    expect(finishedReply(stream, { ...done, thread: 'b' })).toBe(false);
    expect(finishedReply({ ...stream, thread: 'b' }, done)).toBe(false);
    expect(finishedReply(send, stream)).toBe(false);
  });

  it('takes the dot from where it is to the right end, forwards and slowing down', () => {
    const points = (turn: number) => restingPath(turn).map(value => value.match(/-?[\d.]+/g)!.map(Number));
    expect(points(0)[0]).toEqual([9.6, 0]);
    expect(points(.25)[0]).toEqual([0, 4]);
    for (const turn of [0, .25, .5, .99]) {
      const path = points(turn);
      expect(path.at(-1)![0]).toBeCloseTo(9.6);
      expect(path.at(-1)![1]).toBeCloseTo(0);
      const first = Math.hypot(path[1][0] - path[0][0], path[1][1] - path[0][1]);
      const last = Math.hypot(path.at(-1)![0] - path.at(-2)![0], path.at(-1)![1] - path.at(-2)![1]);
      expect(last).toBeLessThanOrEqual(first);
    }
  });

  it('allows no saved movement on failure, prior history or navigation', () => {
    expect(unpaintedEntries(receipt, idle)).toEqual([]);
    expect(unpaintedEntries(receipt, { ...idle, user: undefined, reply: undefined })).toEqual([]);
    expect(unpaintedEntries(receipt, { ...done, thread: 'b' })).toEqual([]);
    expect(unpaintedEntries(receipt, { ...done, thread: undefined })).toEqual([]);
    expect(enteringMessages(idle, { ...stream, sending: false })).toEqual(still);
    for (const thread of ['b', undefined]) {
      expect(enteringMessages({ ...send, thread }, send)).toEqual(still);
      expect(enteringMessages({ ...stream, thread }, stream)).toEqual(still);
      expect(enteringMessages(send, { ...stream, thread })).toEqual(still);
    }
  });
});
