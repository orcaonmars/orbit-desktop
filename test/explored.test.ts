import { describe, expect, it } from 'vitest';
import type { Message, ToolStep } from '../src/shared';
import { exploredRuns, exploredText } from '../src/ui/explored';

const step = (id: string, name: ToolStep['name'], params: ToolStep['params'] = {}, status: ToolStep['status'] = 'approved'): ToolStep => ({ id, callId: id, name, params, status });
const result = (id: string): Message => ({ id: 'm-' + id, role: 'tool', toolId: id, text: 'out' });
const asks = (id: string, extra: Partial<Message> = {}): Message => ({ id, role: 'assistant', text: '', status: 'done', toolCalls: [], ...extra });
const steps = [step('r1', 'read_file', { path: 'a.md' }), step('r2', 'read_file', { path: 'b.md' }), step('l1', 'list_files', { path: '.' }),
  step('w1', 'edit_file', { path: 'a.md' }), step('r3', 'read_file', { path: 'a.md' }), step('bad', 'read_file', { path: 'x' }, 'failed')];
const runs = (messages: Message[]) => [...exploredRuns(messages, id => steps.find(item => item.callId === id))].map(([id, run]) => [id, run.map(message => message.id)]);

describe('steps that only looked', () => {
  it('come together across silent turns, under the first of them', () => {
    expect(runs([asks('a'), result('r1'), asks('b'), result('r2'), result('l1')])).toEqual([['m-r1', ['m-r1', 'm-r2', 'm-l1']], ['m-r2', []], ['m-l1', []]]);
  });

  it('are parted by a change, a word from the model and a failure', () => {
    expect(runs([result('r1'), result('w1'), result('r3')])).toEqual([]);
    expect(runs([result('r1'), asks('b', { text: 'Now the other one.' }), result('r2')])).toEqual([]);
    expect(runs([result('r1'), asks('b', { status: 'cancelled' }), result('r2')])).toEqual([]);
    expect(runs([result('r1'), result('bad'), result('r2')])).toEqual([]);
    expect(runs([result('r1'), result('unknown'), result('r2')])).toEqual([]);
  });

  it('keep a single step on its own row', () => {
    expect(runs([result('w1'), result('r1')])).toEqual([]);
  });

  it('are counted by what they looked at', () => {
    expect(exploredText([steps[0], steps[1], steps[4]])).toBe('Explored 2 files');
    expect(exploredText([steps[0], steps[2], step('s', 'search_files', { pattern: 'x' })])).toBe('Explored 1 file, 1 folder and 1 search');
    expect(exploredText([step('s', 'search_files'), step('t', 'search_files')])).toBe('Explored 2 searches');
  });
});
