import { expect, it, vi } from 'vitest';
import { nextFollowUp, PhoneQueue, saveQueueChange, takeFollowUp } from '../src/main/follow-ups';
import type { Thread } from '../src/shared';

function task(): Thread {
  return { id: 'tour', title: 'Tour', updated: 1, mode: 'act', steps: [],
    messages: [{ id: 'step', role: 'tool', text: 'Read the guide.', status: 'done' }] };
}

it.each(['add', 'add-now', 'phone'] as const)('removes a rejected %s from the live queue before returning it to the sender', async change => {
  const thread = task(), stop = vi.fn();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const save = async () => { await gate; throw new Error('Disk full'); };
  const writing = saveQueueChange(thread, change, 'Question', save, stop);
  const during = nextFollowUp(thread);
  release();
  await expect(writing).rejects.toThrow('Disk full');
  expect(during).toBeUndefined();
  expect(nextFollowUp(thread)).toBeUndefined();
  expect(thread.queued).toBeUndefined();
  expect(thread.queuedByPhone).toBeUndefined();
  expect(stop).toHaveBeenCalledTimes(change === 'add-now' ? 1 : 0);
});

it('keeps the previous hold and a later write when saving fails', async () => {
  const thread = task();
  thread.queued = ['Decide'];
  thread.queueHeld = 'Decide';
  thread.queuedByPhone = ['Decide'];
  const stop = vi.fn(), saved: string[][] = [];
  const first = saveQueueChange(thread, 'add', 'Rejected', async () => { throw new Error('Disk full'); }, stop);
  const second = saveQueueChange(thread, 'add', 'Later', async () => { saved.push([...thread.queued!]); }, stop);
  await expect(first).rejects.toThrow('Disk full');
  await second;
  expect(saved).toEqual([['Decide', 'Later']]);
  expect(thread).toMatchObject({ queued: ['Decide', 'Later'], queueHeld: 'Decide', queuedByPhone: ['Decide'] });
});

it('keeps a failed delivery on hold even when saving that hold fails', async () => {
  const thread = task();
  await expect(saveQueueChange(thread, 'hold', 'Check first', async () => { throw new Error('Disk full'); }, vi.fn())).rejects.toThrow('Disk full');
  expect(thread.queueHeld).toBe('Check first');
  expect(nextFollowUp(thread)).toBeUndefined();
});

it('keeps an older delivery and a rejected addition out of the next save', async () => {
  const thread = task();
  thread.queued = ['Already sending'];
  const write = saveQueueChange(thread, 'add', 'Rejected', async () => {
    takeFollowUp(thread, 'Already sending');
    throw new Error('Disk full');
  });
  await expect(write).rejects.toThrow('Disk full');
  expect(thread.queued).toBeUndefined();
  expect(nextFollowUp(thread)).toBeUndefined();
});

it('corrects a history snapshot taken while the write was in flight', async () => {
  const thread = task();
  thread.queued = ['Same text'];
  let snapshot: Thread | undefined;
  const save = async () => {
    const first = !snapshot;
    snapshot = structuredClone(thread);
    if (first) throw new Error('Disk full');
  };
  await expect(saveQueueChange(thread, 'phone', 'Same text', save)).rejects.toThrow('Disk full');
  expect(snapshot?.queued).toEqual(['Same text']);
  expect(snapshot?.queuedByPhone).toBeUndefined();
});

it('starts phone delivery only after the write succeeds', async () => {
  const thread = task(), send = vi.fn(async () => {});
  thread.messages[0]!.role = 'assistant';
  const queue = new PhoneQueue({ threads: () => [thread], busy: () => false, send, held: vi.fn() });
  const written = saveQueueChange(thread, 'phone', 'Ready', async () => {}, vi.fn());
  for (let index = 0; index < 3; index++) queue.check();
  expect(send).not.toHaveBeenCalled();
  await written;
  for (let index = 0; index < 3; index++) queue.check();
  expect(send).toHaveBeenCalledExactlyOnceWith(thread, 'Ready');
});
