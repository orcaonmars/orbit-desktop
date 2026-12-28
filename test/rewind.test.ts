import { describe, expect, it } from 'vitest';
import type { ChatTree, Message, Thread, ToolStep } from '../src/shared';
import { activePath, addChild, fromLinear, siblingsOf } from '../src/tree';
import { branchBefore, commitsBefore, continuedChat, currentTurn, isRewindScope, rewindBlocked, rewindChat, rewindCheckpoints, rewindEffects, rewoundMessages } from '../src/rewind';
import { decodeHistory } from '../src/main/history-codec';

const turn = (id: string, role: Message['role'] = 'user', extra: Partial<Message> = {}): Message => ({ id, role, text: 'text ' + id, status: 'done', ...extra });
const ids = (messages: readonly Message[]) => messages.map(message => message.id);
const step = (id: string, extra: Partial<ToolStep> = {}): ToolStep => ({ id, name: 'write_file', params: {}, status: 'approved', checkpoint: true, ...extra });

function chat(): ChatTree {
  return fromLinear([turn('u1'), turn('a1', 'assistant'), turn('u2'), turn('a2', 'assistant'), turn('u3'), turn('a3', 'assistant')]);
}

describe('chat rewind', () => {
  it('drops the message and everything after it and returns its text', () => {
    const result = rewindChat(chat(), 'u2');
    expect(ids(activePath(result.tree))).toEqual(['u1', 'a1']);
    expect(result.text).toBe('text u2');
    expect(ids(rewoundMessages(chat(), 'u2'))).toEqual(['u2', 'a2', 'u3', 'a3']);
  });

  it('keeps the dropped turns as an earlier version beside the next message', () => {
    const rewound = rewindChat(chat(), 'u2').tree;
    expect(Object.keys(rewound.nodes)).toHaveLength(6);
    const next = addChild(rewound, 'a1', turn('u2b'));
    expect(ids(activePath(next))).toEqual(['u1', 'a1', 'u2b']);
    expect(siblingsOf(next, 'u2b')).toEqual(['u2', 'u2b']);
  });

  it('empties the conversation when rewinding the first message', () => {
    const result = rewindChat(chat(), 'u1');
    expect(activePath(result.tree)).toEqual([]);
    expect(result.text).toBe('text u1');
  });

  it('rewinds the visible version only', () => {
    const edited = addChild(chat(), 'a1', turn('u2b'));
    const answered = addChild(edited, 'u2b', turn('a2b', 'assistant'));
    expect(ids(rewoundMessages(answered, 'u2b'))).toEqual(['u2b', 'a2b']);
    const result = rewindChat(answered, 'u2b');
    expect(ids(activePath(result.tree))).toEqual(['u1', 'a1']);
    expect(result.tree.children.a1).toEqual(['u2', 'u2b']);
  });

  it('refuses replies and messages off the visible path', () => {
    expect(() => rewindChat(chat(), 'a1')).toThrow(/your messages/);
    const edited = addChild(chat(), 'a1', turn('u2b'));
    expect(() => rewindChat(edited, 'u3')).toThrow(/your messages/);
    expect(() => rewindChat(chat(), 'missing')).toThrow(/your messages/);
    expect(rewoundMessages(chat(), 'missing')).toEqual([]);
  });

  it('survives saving and loading a rewound chat', () => {
    const tree = rewindChat(chat(), 'u2').tree;
    const thread = { id: 't', title: 'Chat', mode: 'chat', updated: 1, messages: activePath(tree), ...tree };
    const decoded = decodeHistory(JSON.stringify({ threads: [thread] }));
    expect(decoded.problem?.skippedChats ?? 0).toBe(0);
    expect(ids(decoded.data.threads[0].messages)).toEqual(['u1', 'a1']);
  });
});

describe('checkpoint selection', () => {
  it('picks checkpoints made at or after the message, newest first', () => {
    const steps = [
      step('s1', { turn: 'u1' }), step('read', { turn: 'u2', checkpoint: undefined, name: 'read_file' }),
      step('s2', { turn: 'u2' }), step('s3', { turn: 'u3' }), step('s4', { turn: 'u3' }),
    ];
    expect(rewindCheckpoints(chat(), steps, 'u2')).toEqual(['s4', 's3', 's2']);
    expect(rewindCheckpoints(chat(), steps, 'u3')).toEqual(['s4', 's3']);
    expect(rewindCheckpoints(chat(), steps, 'u1')).toEqual(['s4', 's3', 's2', 's1']);
  });

  it('returns nothing when no steps follow the message', () => {
    expect(rewindCheckpoints(chat(), [], 'u1')).toEqual([]);
    expect(rewindCheckpoints(chat(), [step('s1', { turn: 'u1' })], 'u2')).toEqual([]);
    expect(rewindCheckpoints(chat(), [step('r', { turn: 'u3', checkpoint: false })], 'u3')).toEqual([]);
    expect(rewindCheckpoints(chat(), [step('s1', { turn: 'u1' })], 'missing')).toEqual([]);
  });

  it('includes later checkpoints from other versions and untagged restores', () => {
    const edited = addChild(chat(), 'a1', turn('u2b'));
    const steps = [step('s1', { turn: 'u2' }), step('s2', { turn: 'u2b' }), step('restore', { name: 'restore' })];
    expect(rewindCheckpoints(edited, steps, 'u2')).toEqual(['restore', 's2', 's1']);
    expect(rewindCheckpoints(edited, steps, 'u2b')).toEqual(['restore', 's2']);
    expect(rewindCheckpoints(edited, steps, 'u1')).toEqual(['restore', 's2', 's1']);
  });

  it('places older steps through the tool result that answered them', () => {
    const tree = fromLinear([turn('u1'), turn('a1', 'assistant'), turn('t1', 'tool', { toolId: 'call-1' }), turn('u2'), turn('t2', 'tool', { toolId: 'call-2' })]);
    const steps = [step('s1', { callId: 'call-1' }), step('s2', { callId: 'call-2' }), step('s3')];
    expect(rewindCheckpoints(tree, steps, 'u2')).toEqual(['s3', 's2']);
    expect(rewindCheckpoints(tree, steps, 'u1')).toEqual(['s3', 's2', 's1']);
  });

  it('records the latest real user message as the turn', () => {
    expect(currentTurn([turn('u1'), turn('a1', 'assistant'), turn('u2'), turn('a2', 'assistant')])).toBe('u2');
    expect(currentTurn([turn('note', 'user', { displayOnly: true })])).toBeUndefined();
    expect(currentTurn([])).toBeUndefined();
  });
});

describe('rewind guards and effects', () => {
  it('refuses while a reply streams or a review is pending', () => {
    expect(rewindBlocked({ streaming: true })).toMatch(/reply to finish/);
    expect(rewindBlocked({ streaming: false, steps: [step('p', { status: 'pending' })] })).toMatch(/pending review/);
    expect(rewindBlocked({ streaming: false, steps: [step('s')] })).toBeUndefined();
  });

  it('validates the scope', () => {
    expect(['chat', 'files', 'both'].every(isRewindScope)).toBe(true);
    expect(isRewindScope('code')).toBe(false);
    expect(isRewindScope(undefined)).toBe(false);
  });

  it('counts what each choice would change', () => {
    const change = (path: string) => ({ path, before: 'a', after: 'b' }) as unknown as NonNullable<ToolStep['changes']>[number];
    const steps = [step('s1', { turn: 'u1', changes: [change('early.md')] }),
      step('s2', { turn: 'u2', changes: [change('a.md'), change('b.md')] }), step('s3', { turn: 'u3', changes: [change('a.md')] })];
    expect(rewindEffects(chat(), steps, 'u2')).toEqual({ messages: 4, files: 2 });
    expect(rewindEffects(chat(), steps, 'u1')).toEqual({ messages: 6, files: 3 });
    expect(rewindEffects(chat(), [], 'u3')).toEqual({ messages: 2, files: 0 });
    const worked = fromLinear([turn('u1'), turn('t1', 'tool', { toolId: 'c' }), turn('a1', 'assistant')]);
    expect(rewindEffects(worked, [], 'u1').messages).toBe(2);
  });
});

describe('commits noted on steps', () => {
  it('takes the commit from the first undone step that touched each file', () => {
    const change = (path: string) => ({ path, before: 'a', after: 'b' });
    const steps = [step('s1', { head: 'one', changes: [change('early.md')] }), step('s2', { head: 'two', changes: [change('a.md')] }),
      step('s3', { head: 'three', changes: [change('a.md'), change('b.md')] }), step('s4', { changes: [change('c.md')] }), step('s5', { head: 'five', changes: [change('c.md')] })];
    expect([...commitsBefore(steps, ['s5', 's4', 's3', 's2'])]).toEqual([['a.md', 'two'], ['b.md', 'three']]);
    expect(commitsBefore(steps, []).size).toBe(0);
  });
});

describe('branching from a message', () => {
  const saved = (): Thread => {
    const tree = chat();
    return { id: 't', title: 'Plan', mode: 'act', updated: 1, messages: activePath(tree), ...tree, queued: ['later'], pinned: true,
      steps: [step('s1', { turn: 'u1' }), step('s2', { turn: 'u2' })] } as Thread;
  };

  it('copies the chat up to the message and hands back its text', () => {
    const thread = saved(), before = JSON.stringify(thread);
    const { thread: branch, text } = branchBefore(thread, 'u2', 'new', 9);
    expect(text).toBe('text u2');
    expect(branch).toMatchObject({ id: 'new', title: 'Fork of Plan', created: 9, updated: 9 });
    expect(ids(branch.messages)).toEqual(['u1', 'a1']);
    expect(JSON.stringify(thread)).toBe(before);
  });

  it('leaves the queue, the pin and the file checkpoints with the chat they belong to', () => {
    const { thread: branch } = branchBefore(saved(), 'u2', 'new', 9);
    expect(branch.queued).toBeUndefined();
    expect(branch.pinned).toBeUndefined();
    expect(branch.steps?.map(item => [item.id, item.checkpoint])).toEqual([['s1', undefined]]);
  });

  it('refuses a temporary chat, a reply and a missing message', () => {
    expect(() => branchBefore({ ...saved(), temporary: true }, 'u2', 'new', 9)).toThrow(/saved chat/);
    expect(() => branchBefore(saved(), 'a1', 'new', 9)).toThrow(/your messages/);
    expect(() => branchBefore(saved(), 'missing', 'new', 9)).toThrow(/your messages/);
  });
});

describe('a new chat that goes on from a summary', () => {
  it('keeps the settings and nothing of the conversation or its work', () => {
    const next = continuedChat({ id: 'old', title: 'Tides', created: 1, updated: 2, mode: 'act', connectionId: 'c', workspace: 'D:/guide', workspaceId: '1:2', options: { policy: { edit_file: 'allow' } },
      messages: [{ id: 'u', role: 'user', text: 'Hi', status: 'done' }], steps: [{ id: 's', name: 'edit_file', params: {}, status: 'approved' }], pinned: true, queued: ['more'], usedTokens: 9, summary: { text: 'x', upTo: 'u', created: 1, replaced: 1 } } as Thread, 'new', 9);
    expect(next).toEqual({ id: 'new', title: 'Continued: Tides', created: 9, updated: 9, mode: 'act', connectionId: 'c', workspace: 'D:/guide', workspaceId: '1:2', options: { policy: { edit_file: 'allow' } }, messages: [], steps: [] });
  });
});
