import { afterEach, expect, it, vi } from 'vitest';
import { ComposerDrafts } from '../src/main/composer-drafts';
import { defaultData } from '../src/main/history-codec';

function setup() {
  vi.useFakeTimers();
  const data = defaultData();
  data.threads = ['a', 'b', 'temp'].map(id => ({ id, title: id, mode: 'chat', messages: [], updated: 1, temporary: id === 'temp' }));
  data.projects = [{ id: 'a', name: 'Notes', color: 'sun', instructions: '', files: [], created: 1, updated: 1 }];
  const write = vi.fn(async (_snapshot: string) => {});
  const failed = vi.fn();
  const drafts = new ComposerDrafts(data, write, failed);
  const saved = () => JSON.parse(write.mock.calls.at(-1)![0]);
  return { data, drafts, write, failed, saved };
}
afterEach(() => { vi.useRealTimers(); });

it('coalesces typing across windows without merging destinations, and flushes on close', async () => {
  const { drafts, write, saved } = setup();
  drafts.setChat('thread:a', 'first');
  vi.advanceTimersByTime(250);
  drafts.setChat('thread:a', ' second\n');
  drafts.setChat('project:a', 'project');
  drafts.setQuick('quick');
  vi.advanceTimersByTime(250);
  expect(write).not.toHaveBeenCalled();
  vi.advanceTimersByTime(50);
  expect(write).toHaveBeenCalledOnce();
  expect(saved()).toEqual({ chats: [['thread:a', ' second\n'], ['project:a', 'project']], quick: 'quick' });
  drafts.setChat('new-chat', '🌱');
  await drafts.flush();
  vi.runAllTimers();
  expect(write).toHaveBeenCalledTimes(2);
  expect(saved().chats.at(-1)).toEqual(['new-chat', '🌱']);
});

it('ignores temporary, vanished and malformed slots at startup and during edits', async () => {
  const { drafts, saved } = setup();
  drafts.restore({ chats: [null, ['new-chat', 3], ['thread:temp', 'private'], ['thread:old', 'gone'],
    ['thread:a', 'keep'], ['project:missing', 'gone'], ['thread:b', 'x'.repeat(64_001)]], quick: {} });
  drafts.setChat('thread:temp', 'still private');
  drafts.setChat('thread:old', 'still gone');
  drafts.setChat('thread:a', 7);
  drafts.setQuick('x'.repeat(64_001));
  drafts.setChat('project:a', 'ok');
  await drafts.flush();
  expect(saved()).toEqual({ chats: [['thread:a', 'keep'], ['project:a', 'ok']], quick: '' });
});

it('clears a sent or deleted draft immediately and rejects late edits for a deleted chat', () => {
  const { drafts, data, write, saved } = setup();
  drafts.restore({ chats: [['thread:a', 'send'], ['thread:b', 'delete']], quick: 'original' });
  drafts.setChat('thread:b', 'last keystroke');
  drafts.setChat('thread:a', '');
  drafts.setQuick('');
  data.threads = data.threads.filter(t => t.id !== 'b');
  drafts.discard('thread:b');
  expect(saved()).toEqual({ chats: [], quick: '' });
  drafts.setChat('thread:b', 'stale');
  vi.runAllTimers();
  expect(write).toHaveBeenCalledTimes(3);
});

it('keeps a failed snapshot retryable with the latest edit', async () => {
  const { drafts, write, failed, saved } = setup();
  write.mockRejectedValueOnce(new Error('disk full'));
  drafts.setQuick('first');
  await expect(drafts.flush()).rejects.toThrow('disk full');
  expect(failed).toHaveBeenCalledOnce();
  drafts.setQuick('latest');
  await drafts.flush();
  expect(saved().quick).toBe('latest');
});
