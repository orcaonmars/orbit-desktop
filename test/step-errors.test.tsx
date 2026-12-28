import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Message, ToolStep } from '../src/shared';
import { CommandRow } from '../src/ui/command-row';
import { noteText, stepNotes } from '../src/ui/step-errors';

type Step = Partial<ToolStep> & { name: ToolStep['name'] };
const testRun = (exitCode: number, output: string): Step => ({ name: 'run_command', params: { command: 'npm test' }, status: 'approved', commandState: 'completed', exitCode, output });
const edit = (path: string, failed = true): Step => ({ name: 'edit_file', params: { path }, status: failed ? 'failed' : 'approved', output: failed ? 'The text to replace was not found.' : 'Updated ' + path });
const said = 'user' as const;

function read(work: (Step | typeof said)[]) {
  const steps = new Map<string, ToolStep>();
  const messages = work.map((step, index): Message => {
    const id = 'm' + index;
    if (step === said) return { id, role: 'user', text: 'Go on', status: 'done' } as Message;
    steps.set(id, { id, params: {}, ...step } as ToolStep);
    return { id, role: 'tool', toolId: id, text: step.output ?? '', status: 'done' } as Message;
  });
  const notes = stepNotes(messages, id => steps.get(id ?? ''));
  return messages.map(message => noteText(notes.get(message.id)));
}

describe('errors that come back', () => {
  it('are named the second time, and called stuck from the third', () => {
    const broken = testRun(1, 'tides.test.js failed');
    expect(read([broken, broken, broken, broken])).toEqual(['', 'Same error again', 'Stuck: same error 3 times', 'Stuck: same error 4 times']);
  });
  it('are the same when only times and line numbers differ', () => {
    expect(read([testRun(1, 'Failed at line 12 in 340 ms'), testRun(1, 'Failed at line 15 in 298 ms')])[1]).toBe('Same error again');
  });
  it('are not the same when the words differ', () => {
    expect(read([testRun(1, 'tides failed'), testRun(1, 'birds failed')])).toEqual(['', '']);
  });
  it('are quiet once the same command works', () => {
    const broken = testRun(1, 'tides failed');
    expect(read([broken, broken, testRun(0, 'ok')])).toEqual(['Corrected since', 'Corrected since', '']);
  });
  it('are corrected by writing the file that could not be edited, not by another file', () => {
    expect(read([edit('tides.md'), { ...edit('tides.md', false), name: 'write_file' }])[0]).toBe('Corrected since');
    expect(read([edit('tides.md'), edit('birds.md', false)])[0]).toBe('');
  });
  it('are counted from the last message', () => {
    const broken = testRun(1, 'tides failed');
    expect(read([broken, broken, said, broken])).toEqual(['', 'Same error again', '', '']);
  });
  it('do not count a command the owner typed', () => {
    const typed: Step = { ...testRun(1, 'tides failed'), typed: true };
    expect(read([typed, typed, typed])).toEqual(['', '', '']);
  });
  it('lose the red once corrected', () => {
    const step = { id: 'a', ...testRun(1, 'tides failed') } as ToolStep;
    expect(renderToStaticMarkup(<CommandRow step={step} text="tides failed"/>)).toContain('negative');
    const quiet = renderToStaticMarkup(<CommandRow step={step} text="tides failed" note={{ times: 1, corrected: true }}/>);
    expect(quiet).not.toContain('negative');
    expect(quiet).toContain('Corrected since');
  });
});
