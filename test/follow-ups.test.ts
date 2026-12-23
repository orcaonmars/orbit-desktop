import { expect, it, vi } from 'vitest';
import { ComposerDrafts } from '../src/main/composer-drafts';
import { restoreFollowUps, returnFollowUp, sentByHand, setQueue, takeFollowUp } from '../src/main/follow-ups';
import { decodeHistory, defaultData } from '../src/main/history-codec';
import { draftSlot } from '../src/draft-cache';
import type { Thread } from '../src/shared';

type Disk = { history: string; drafts: string };
const slot = draftSlot('tour');
const chat = (more: Partial<Thread> = {}): Thread => ({ id: 'tour', title: 'Tour', updated: 1, mode: 'chat', steps: [],
  messages: [{ id: 'q', role: 'user', text: 'Hi', status: 'done' }, { id: 'a', role: 'assistant', text: 'Hello.', status: 'done' }], ...more });

/** One opening of Orbit on what a disk holds. Every write is kept, so a test can cut the power after any of them. */
async function open(disk: Disk, readOnly = false) {
  const data = decodeHistory(disk.history).data;
  const writes: Disk[] = [];
  const now = { ...disk };
  const drafts = new ComposerDrafts(data, async text => { if (!readOnly) { now.drafts = text; writes.push({ ...now }); } }, () => {});
  if (!readOnly) drafts.restore(JSON.parse(disk.drafts));
  const save = async () => { now.history = JSON.stringify(data); writes.push({ ...now }); };
  await restoreFollowUps(data.threads, drafts, save, () => readOnly);
  return { thread: data.threads[0], drafts, save, writes, now, readOnly: () => readOnly, box: () => drafts.chatDrafts.find(([key]) => key === slot)?.[1] ?? '' };
}
const disk = (thread: Thread, draft = ''): Disk =>
  ({ history: JSON.stringify({ ...defaultData(), threads: [thread] }), drafts: JSON.stringify({ chats: draft ? [[slot, draft]] : [], quick: '' }) });

it.each(['', 'Typed since.'])('keeps a returned follow-up and never queues it again, whenever the power goes (draft %j)', async typed => {
  const app = await open(disk(chat({ queued: ['First?', 'Second?'] }), typed));
  const box = ['First?', typed].filter(Boolean).join('\n');
  await returnFollowUp(app.thread, 'First?', box, app.drafts, app.save, app.readOnly);
  expect(app.thread).toMatchObject({ queued: ['Second?'] });
  expect(app.thread.heldFollowUp).toBeUndefined();
  expect(app.writes).toHaveLength(3);
  for (const cut of app.writes) {
    let after = await open(cut);
    expect([after.thread.queued, after.box()]).toEqual([['Second?'], box]);
    // And again, cut at each write of that opening.
    for (const again of after.writes) {
      after = await open(again);
      expect([after.thread.queued, after.box()]).toEqual([['Second?'], box]);
    }
  }
});

it('keeps newer typing that arrives while the move is being saved', async () => {
  const app = await open(disk(chat({ queued: ['First?'] })));
  const moving = returnFollowUp(app.thread, 'First?', 'First?', app.drafts, app.save, app.readOnly);
  app.drafts.setChat(slot, 'First? Really?');
  await moving;
  await app.drafts.flush();
  expect(app.box()).toBe('First? Really?');
});

it('holds the text in the chat when drafts cannot be saved', async () => {
  const app = await open(disk(chat({ queued: ['First?'] })), true);
  await returnFollowUp(app.thread, 'First?', 'First?', app.drafts, app.save, app.readOnly);
  expect(app.thread).toMatchObject({ heldFollowUp: 'First?' });
  expect(app.thread.queued).toBeUndefined();
  const after = await open(app.now);
  expect(after.box()).toBe('First?');
  expect(after.thread.queued).toBeUndefined();
  // Sent by hand in the first window: it does not come back.
  sentByHand(app.thread, 'First?\nAnd more');
  expect(app.thread.heldFollowUp).toBeUndefined();
});

it('leaves a follow-up that was already sent alone, and keeps nothing of a temporary chat', async () => {
  const save = vi.fn(async () => {});
  const app = await open(disk(chat({ queued: ['First?', 'Second?'] })));
  takeFollowUp(app.thread, 'First?');
  await returnFollowUp(app.thread, 'First?', 'First?', app.drafts, save, app.readOnly);
  expect(app.thread.queued).toEqual(['Second?']);
  expect(save).not.toHaveBeenCalled();
  takeFollowUp(app.thread, 'Something else');
  expect(app.thread.queued).toEqual(['Second?']);
  const temporary = chat({ temporary: true });
  setQueue(temporary, [' First? ', ' ']);
  expect(temporary.queued).toEqual(['First?']);
  await returnFollowUp(temporary, 'First?', 'First?', app.drafts, save, app.readOnly);
  expect(temporary.queued).toBeUndefined();
  expect(temporary.heldFollowUp).toBeUndefined();
});
