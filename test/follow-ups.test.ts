import { expect, it, vi } from 'vitest';
import { ComposerDrafts } from '../src/main/composer-drafts';
import { changeQueue, nextFollowUp, PhoneQueue, queueFromPhone, restoreFollowUps, returnFollowUp, sentByHand, setQueue, takeFollowUp } from '../src/main/follow-ups';
import { decodeHistory, defaultData } from '../src/main/history-codec';
import { draftSlot } from '../src/draft-cache';
import { maxQueued, type Thread } from '../src/shared';

type Disk = { history: string; drafts: string };
const slot = draftSlot('tour');
const chat = (more: Partial<Thread> = {}): Thread => ({ id: 'tour', title: 'Tour', updated: 1, mode: 'chat', steps: [],
  messages: [{ id: 'q', role: 'user', text: 'Hi', status: 'done' }, { id: 'a', role: 'assistant', text: 'Hello.', status: 'done' }], ...more });

/** One opening of Pagoda on what a disk holds. Every write is kept, so a test can cut the power after any of them. */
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

it('changes the queue one step at a time, and never sends a text twice', () => {
  const thread = chat();
  for (const text of ['One', ' Two ', 'Three']) expect(changeQueue(thread, 'add', text)).toBe(false);
  expect(thread.queued).toEqual(['One', 'Two', 'Three']);
  // Send now moves a row to the front. One that was delivered a moment ago doesn't come back, and nothing stops for it.
  expect(changeQueue(thread, 'now', 'Three')).toBe(true);
  expect(thread.queued).toEqual(['Three', 'One', 'Two']);
  expect(changeQueue(thread, 'now', 'Gone')).toBe(false);
  expect(changeQueue(thread, 'add-now', 'First')).toBe(true);
  changeQueue(thread, 'remove', 'One');
  expect(thread.queued).toEqual(['First', 'Three', 'Two']);
  while (thread.queued!.length < maxQueued) changeQueue(thread, 'add', 'More ' + thread.queued!.length);
  expect(() => changeQueue(thread, 'add', 'Too many')).toThrow('Up to 10 messages');
});

it('keeps a message that could not be sent in front, and only the owner lets it go', async () => {
  const thread = chat({ queued: ['Next'] });
  thread.messages.push({ id: 't', role: 'tool', text: 'Done', status: 'done' });
  expect(nextFollowUp(thread)).toBe('Next');
  changeQueue(thread, 'hold', 'Failed');
  expect(thread).toMatchObject({ queued: ['Failed', 'Next'], queueHeld: 'Failed' });
  expect(nextFollowUp(thread)).toBeUndefined();
  // Also after a restart.
  const after = (await open(disk(thread))).thread;
  expect(after).toMatchObject({ queued: ['Failed', 'Next'], queueHeld: 'Failed' });
  expect(changeQueue(after, 'now', 'Failed')).toBe(true);
  expect(after.queueHeld).toBeUndefined();
  changeQueue(thread, 'remove', 'Failed');
  expect(thread.queueHeld).toBeUndefined();
  expect(nextFollowUp(thread)).toBe('Next');
  // Between steps only: a finished reply sends it in the window's own way.
  thread.messages.pop();
  expect(nextFollowUp(thread)).toBeUndefined();
});

it('does not release an unsent message when another one is moved ahead', async () => {
  const thread = chat({ queued: ['Failed'] });
  queueFromPhone(thread, 'Next');
  changeQueue(thread, 'hold', 'Failed');
  const after = (await open(disk(thread))).thread;
  expect(changeQueue(after, 'now', 'Already gone')).toBe(false);
  expect(() => changeQueue(after, 'now', 'Next')).toThrow('unsent message');
  expect(() => changeQueue(after, 'add-now', 'New')).toThrow('unsent message');
  expect(after).toMatchObject({ queued: ['Failed', 'Next'], queueHeld: 'Failed', queuedByPhone: ['Next'] });
  const send = vi.fn(async () => {});
  const queue = new PhoneQueue({ threads: () => [after], busy: () => false, send, held: vi.fn() });
  for (let i = 0; i < 4; i++) queue.check();
  expect(send).not.toHaveBeenCalled();
  changeQueue(after, 'remove', 'Failed');
  expect(changeQueue(after, 'now', 'Next')).toBe(true);
});

it('sends what a phone queued once the task rests, but not after a stop', async () => {
  const thread = chat();
  queueFromPhone(thread, ' From the phone ');
  expect(thread).toMatchObject({ queued: ['From the phone'], queuedByPhone: ['From the phone'] });
  expect((await open(disk(thread))).thread.queuedByPhone).toEqual(['From the phone']);
  let busy = true, held = 0;
  const send = vi.fn(async (_thread: Thread, _text: string): Promise<void> => { throw new Error('Choose a workspace folder first.'); });
  const queue = new PhoneQueue({ threads: () => [thread], busy: () => busy, send, held: () => { held++; } });
  for (let i = 0; i < 5; i++) queue.check();
  busy = false;
  thread.messages.at(-1)!.status = 'cancelled';
  for (let i = 0; i < 5; i++) queue.check();
  expect(send).not.toHaveBeenCalled();
  // The window gets two seconds to send it first.
  thread.messages.at(-1)!.status = 'done';
  queue.check(); queue.check();
  expect(send).not.toHaveBeenCalled();
  queue.check();
  expect(send).toHaveBeenCalledWith(thread, 'From the phone');
  await vi.waitFor(() => expect(held).toBe(1));
  // It failed, so it is the owner's to send now.
  for (let i = 0; i < 5; i++) queue.check();
  expect(send).toHaveBeenCalledTimes(1);
  changeQueue(thread, 'remove', 'From the phone');
  expect(thread.queuedByPhone).toBeUndefined();
});
