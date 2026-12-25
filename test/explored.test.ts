import { describe, expect, it } from 'vitest';
import type { Message, ToolStep } from '../src/shared';
import { exploredText, stepRuns } from '../src/ui/explored';

const step = (id: string, name: ToolStep['name'], params: ToolStep['params'] = {}, status: ToolStep['status'] = 'approved'): ToolStep => ({ id, callId: id, name, params, status });
const result = (id: string): Message => ({ id: 'm-' + id, role: 'tool', toolId: id, text: 'out' });
const asks = (id: string, extra: Partial<Message> = {}): Message => ({ id, role: 'assistant', text: '', status: 'done', toolCalls: [], ...extra });
const steps = [step('r1', 'read_file', { path: 'a.md' }), step('r2', 'read_file', { path: 'b.md' }), step('l1', 'list_files', { path: '.' }),
  { ...step('w1', 'edit_file', { path: 'a.md' }), changes: [{ path: 'a.md', before: '1', after: '2' }] }, { ...step('w2', 'write_file', { path: 'b.md' }), changes: [{ path: 'b.md', before: null, after: '2' }] }, step('r3', 'read_file', { path: 'a.md' }), step('bad', 'read_file', { path: 'x' }, 'failed')];
const runs = (messages: Message[]) => [...stepRuns(messages, id => steps.find(item => item.callId === id))].map(([id, run]) => [id, run.messages.map(message => message.id)]);

describe('steps that only looked', () => {
  it('come together across silent turns, under the first of them', () => {
    expect(runs([asks('a'), result('r1'), asks('b'), result('r2'), result('l1')])).toEqual([['m-r1', ['m-r1', 'm-r2', 'm-l1']], ['m-r2', []], ['m-l1', []]]);
  });

  it('are parted by a change, a word from the model and a failure', () => {
    expect(runs([result('r1'), result('w1'), result('r3')])).toEqual([['m-w1', ['m-w1']]]);
    expect(runs([result('r1'), asks('b', { text: 'Now the other one.' }), result('r2')])).toEqual([]);
    expect(runs([result('r1'), asks('b', { status: 'cancelled' }), result('r2')])).toEqual([]);
    expect(runs([result('r1'), result('bad'), result('r2')])).toEqual([]);
    expect(runs([result('r1'), result('unknown'), result('r2')])).toEqual([]);
  });

  it('keep a single step on its own row', () => {
    expect(runs([result('w1'), result('r1')])).toEqual([['m-w1', ['m-w1']]]);
  });

  it('come together for edits too, apart from the looks', () => {
    expect(runs([result('r1'), result('r2'), asks('b'), result('w1'), result('w2')])).toEqual([['m-r1', ['m-r1', 'm-r2']], ['m-r2', []], ['m-w1', ['m-w1', 'm-w2']], ['m-w2', []]]);
  });

  it('are counted by what they looked at', () => {
    expect(exploredText([steps[0], steps[1], steps[5]])).toBe('Explored 2 files');
    expect(exploredText([steps[0], steps[2], step('s', 'search_files', { pattern: 'x' })])).toBe('Explored 1 file, 1 folder and 1 search');
    expect(exploredText([step('s', 'search_files'), step('t', 'search_files')])).toBe('Explored 2 searches');
  });
});
