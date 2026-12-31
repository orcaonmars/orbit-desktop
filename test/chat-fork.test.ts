import { describe, expect, it } from 'vitest';
import { forkAtMessage, forkFamily, readForkOrigin, canForkMessage } from '../src/chat-fork';
import { activePath, addChild, fromLinear, selectSibling, treeOf } from '../src/tree';
import type { Attachment, Message, Thread } from '../src/shared';
import { chatJson, chatMarkdown } from '../src/chat-export';
import { unreferencedUploads } from '../src/main/session-branch';
import { uploadsForReply } from '../src/main/attachment-turns';
import { decodeHistory, defaultData } from '../src/main/history-codec';
import { forkChat } from '../src/preferences';
import { branchBefore, continuedChat } from '../src/rewind';

const file: Attachment = { id: 'image-id', name: 'Map.png', kind: 'image', mime: 'image/png', size: 16 };
const message = (id: string, role: Message['role'], text: string, extra: Partial<Message> = {}): Message =>
  ({ id, role, text, status: 'done', ...extra });
function source(): Thread {
  const visible = [
    message('u1', 'user', 'Where is the map?', { attachments: [structuredClone(file)], uploadReceipt: 'old-approval', firstPhoto: 3 }),
    message('a1', 'assistant', 'By the entrance.', { usage: { credits: 5 }, usedTokens: 9, relay: [{ from: 'A', to: 'B', model: 'm', host: 'private.example', carried: 1, full: 1 }] }),
    message('u2', 'user', 'What about parking?'),
    message('a2', 'assistant', 'The garage is upstairs.'),
  ];
  const tree = selectSibling(addChild(fromLinear(visible), 'u1', message('hidden', 'assistant', 'Hidden alternative.')), 'a1');
  return { id: 'original', title: 'Museum visit', mode: 'chat', created: 1, updated: 2, ...tree, messages: activePath(tree), phoneSync: true,
    projectId: 'project', connectionId: 'model', options: { budgetMinutes: 15, effort: { model: 'high' }, webSearch: true, policy: { run_command: 'allow' } },
    pinned: true, queued: ['Later'], queueHeld: 'Later', queuedByPhone: ['Later'], heldFollowUp: 'Unsaved later',
    usedTokens: 200, resume: { messageId: 'a2', source: 'old', launches: 1, retries: 0 } };
}
const ids = (thread: Thread) => thread.messages.map(item => item.id);
describe('forking a conversation at its visible message', () => {
  it('uses the clicked user or assistant, includes that message, and never copies the future or an inactive sibling', () => {
    const original = source(), before = structuredClone(original);
    const question = forkAtMessage(original, 'u1', 'question-fork', 10);
    const answer = forkAtMessage(original, 'a1', 'answer-fork', 11);
    expect(ids(question)).toEqual(['u1']);
    expect(ids(answer)).toEqual(['u1', 'a1']);
    expect(Object.keys(treeOf(answer).nodes)).toEqual(['u1', 'a1']);
    expect(answer).toMatchObject({ id: 'answer-fork', created: 11, updated: 11, forkOrigin: { parentChatId: 'original', parentMessageId: 'a1' } });
    expect(original).toEqual(before);
    expect(() => forkAtMessage(original, 'hidden', 'bad', 10)).toThrow();
  });
  it('does not inherit execution, cost, sync, upload consent or work state, and preserves an independent time cap', () => {
    const original = source();
    const fork = forkAtMessage(original, 'a1', 'branch', 10);
    expect(fork).toMatchObject({ projectId: 'project', connectionId: 'model', options: { budgetMinutes: 15 } });
    for (const name of ['phoneSync', 'queued', 'queueHeld', 'queuedByPhone', 'heldFollowUp', 'resume', 'usedTokens', 'pinned', 'steps', 'goal']) expect(fork).not.toHaveProperty(name);
    expect(fork.options?.webSearch).toBeUndefined();
    expect(fork.options?.policy?.run_command).not.toBe('allow');
    expect(fork.messages[0]).toMatchObject({ inherited: true, attachments: [file] });
    expect(fork.messages[0]).not.toHaveProperty('uploadReceipt');
    expect(fork.messages[0]).not.toHaveProperty('firstPhoto');
    expect(fork.messages[1]).not.toHaveProperty('usage');
    expect(fork.messages[1]).not.toHaveProperty('usedTokens');
    expect(fork.messages[1]).not.toHaveProperty('relay');
    expect(uploadsForReply(fork.messages, { id: 'new-model', name: 'Local', kind: 'lmstudio', model: 'local', url: 'http://127.0.0.1:1234/v1' })[0].attachments).toEqual([]);
    fork.messages[0].attachments![0].name = 'Changed.png';
    fork.messages[1].text = 'Different answer';
    expect(original.messages[0].attachments![0].name).toBe('Map.png');
    expect(original.messages[1].text).toBe('By the entrance.');
  });
  it('keeps isolated review messages display-only and does not inherit lineage in the old copy or rewind tools', () => {
    const turns = [message('u', 'user', 'Review these', { photoBatch: true, attachments: [file] }),
      message('a', 'assistant', 'The first image is clear.', { photoBatch: true, usage: { estimatedUsd: 1 } }),
      message('next', 'user', 'Another question')];
    const tree = fromLinear(turns);
    const original = { ...source(), ...tree, messages: activePath(tree) };
    const fork = forkAtMessage(original, 'next', 'branch', 10);
    expect(fork.messages.slice(0, 2).every(turn => turn.displayOnly && turn.photoBatch)).toBe(true);
    expect(fork.messages[0].attachments).toEqual([file]);
    expect(fork.messages[1]).not.toHaveProperty('usage');
    expect(forkChat(fork, 'full-copy', 11).forkOrigin).toBeUndefined();
    expect(continuedChat(fork, 'continued', 12).forkOrigin).toBeUndefined();
    expect(branchBefore(fork, 'next', 'rewound', 13).thread.forkOrigin).toBeUndefined();
  });
  it('leaves shared files until the final reference, and exports just the chosen prefix without lineage or hidden context', () => {
    const original = source(), fork = forkAtMessage(original, 'a1', 'branch', 10);
    expect(unreferencedUploads(original, { threads: [fork], projects: [] })).toEqual([]);
    expect(unreferencedUploads(fork, { threads: [], projects: [] })).toEqual([file]);
    for (const exported of [chatJson(fork), chatMarkdown(fork)]) {
      expect(exported).toContain('By the entrance.');
      for (const hidden of ['Hidden alternative', 'What about parking?', 'garage', 'old-approval', 'parentChatId', 'private.example']) expect(exported).not.toContain(hidden);
    }
  });
  it('rejects a temporary or task thread, internal tool or incomplete/error placeholder', () => {
    const original = source();
    for (const mode of ['act', 'plan'] as const) expect(() => forkAtMessage({ ...original, mode }, 'u1', 'bad', 1)).toThrow();
    expect(() => forkAtMessage({ ...original, temporary: true }, 'u1', 'bad', 1)).toThrow();
    for (const entry of [message('x', 'tool', 'tool'), message('x', 'assistant', '', { status: 'error' }), message('x', 'assistant', 'in progress', { status: 'streaming' })]) {
      expect(canForkMessage(entry)).toBe(false);
      expect(() => forkAtMessage({ ...original, ...fromLinear([entry]), messages: [entry] }, 'x', 'bad', 1)).toThrow();
    }
    expect(canForkMessage(message('x', 'user', '', { attachments: [file] }))).toBe(true);
  });
});
describe('branch tree navigation', () => {
  it('groups a root, its nested forks and siblings in order, reopens from durable history, and omits unrelated threads', () => {
    const root = source(), a = forkAtMessage(root, 'u1', 'a', 10), b = forkAtMessage(root, 'a1', 'b', 12), nested = forkAtMessage(a, 'u1', 'nested', 13);
    const unrelated = { ...source(), id: 'unrelated' };
    const state = decodeHistory(JSON.stringify({ ...defaultData(), threads: [nested, b, unrelated, a, root] })).data;
    expect(forkFamily(state.threads, 'nested').map(row => [row.id, row.depth])).toEqual([['original', 0], ['a', 1], ['nested', 2], ['b', 1]]);
    expect(forkFamily(state.threads, 'nested').find(row => row.id === 'nested')?.source).toMatchObject({ chatId: 'a', messageId: 'u1', messageNumber: 1 });
    expect(forkFamily(state.threads, 'unrelated').map(row => row.id)).toEqual(['unrelated']);
  });
  it('does not follow a missing, ambiguous, unsafe or cyclic ancestry and preserves the remaining branch', () => {
    const root = source(), a = forkAtMessage(root, 'a1', 'a', 10), b = forkAtMessage(a, 'u1', 'b', 11);
    expect(forkFamily([a, b], 'b').map(row => [row.id, row.depth, row.orphaned])).toEqual([['a', 0, true], ['b', 1, false]]);
    a.forkOrigin = { parentChatId: 'b', parentMessageId: 'u1' };
    expect(forkFamily([a, b], 'a').map(row => row.id)).toEqual(['a']);
    expect(forkFamily([a, b], 'b').map(row => row.id)).toEqual(['b']);
    expect(readForkOrigin({ parentChatId: 'a', parentMessageId: 'u1' }, 'a')).toBeUndefined();
    expect(readForkOrigin({ parentChatId: 'bad', parentMessageId: 2 }, 'a')).toBeUndefined();
    const recovered = decodeHistory(JSON.stringify({ ...defaultData(), threads: [{ ...root, forkOrigin: { parentChatId: 'original', parentMessageId: 'u1' } }] })).data.threads[0];
    expect(recovered.forkOrigin).toBeUndefined();
  });
});
