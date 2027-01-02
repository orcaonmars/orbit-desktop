import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ToolStep } from '../src/shared';
import { CommandRow, commandEnd, commandOutput, outputPreview } from '../src/ui/command-row';

const lines = (count: number) => Array.from({ length: count }, (_, index) => 'line ' + (index + 1)).join('\n');
const step = (more: Partial<ToolStep> = {}): ToolStep => ({ id: 's', callId: 'c', name: 'run_command', params: { command: 'npm test' }, status: 'approved', exitCode: 0, commandState: 'completed', shell: true, ...more });

describe('command output', () => {
  it('keeps the first two and the last three lines', () => {
    expect(outputPreview(lines(51))).toEqual({ head: ['line 1', 'line 2'], hidden: 46, tail: ['line 49', 'line 50', 'line 51'] });
    expect(outputPreview(lines(7))).toMatchObject({ hidden: 2 });
  });

  it('is whole when only one line would be hidden', () => {
    for (const count of [1, 5, 6]) expect(outputPreview(lines(count))).toEqual({ head: lines(count).split('\n'), hidden: 0, tail: [] });
  });

  it('shows fifty lines of a command the owner typed', () => {
    expect(outputPreview(lines(51), true).hidden).toBe(0);
    const long = outputPreview(lines(80), true);
    expect([long.head.length, long.hidden, long.tail.length]).toEqual([25, 30, 25]);
  });

  it('leaves out what Pagoda wrote for the model', () => {
    expect(commandOutput('Command completed. Exit code 1.\r\none\r\ntwo\n')).toBe('one\ntwo');
    expect(commandOutput('Orbit tool result (run_command):\nCommand completed.\nCommand completed. twice')).toBe('Command completed. twice');
    expect(commandOutput('Command timed-out.\n(No output)')).toBe('');
    expect(commandOutput('This command is blocked.')).toBe('This command is blocked.');
  });
});

describe('command row', () => {
  it('says how a command ended only when it failed or took a while', () => {
    expect(commandEnd(step({ ms: 640 }))).toEqual({ how: '', time: '' });
    expect(commandEnd(step({ ms: 1000 }))).toEqual({ how: '', time: '1.0 s' });
    expect(commandEnd(step({ exitCode: 1, ms: 4200 }))).toEqual({ how: 'exit 1', time: '4.2 s' });
    expect(commandEnd(step({ exitCode: 2, ms: 300 }))).toEqual({ how: 'exit 2', time: '0.3 s' });
    expect(commandEnd(step({ ms: 125_000 })).time).toBe('2m 05s');
    expect(commandEnd(step({ commandState: 'timed-out', exitCode: 1 }))).toEqual({ how: 'timed out', time: '' });
  });

  it('previews long output with a button for all of it', () => {
    const html = renderToStaticMarkup(<CommandRow step={step({ exitCode: 1, ms: 4200 })} text={'Command completed. Exit code 1.\n' + lines(51)}/>);
    expect(html).toMatchInlineSnapshot(`
      "<div class="tool-output command-row"><div class="command-line"><span class="command-name"><span class="step-dot negative" aria-hidden="true"></span> Ran <code title="npm test">npm test</code></span><span class="command-end"><span class="negative">exit 1</span> · 4.2 s</span></div><pre>line 1
      line 2
      <span class="command-hidden">… 46 more lines</span>
      line 49
      line 50
      line 51</pre><button type="button" class="fleet-toggle" aria-expanded="false">Show all</button></div>"
    `);
  });

  it('has no output box for a silent command, and opens in full in the detailed view', () => {
    expect(renderToStaticMarkup(<CommandRow step={step()} text={'Command completed. Exit code 0.\n(No output)'}/>)).not.toContain('<pre');
    const full = renderToStaticMarkup(<CommandRow step={step()} open text={'Command completed. Exit code 0.\n' + lines(51)}/>);
    expect(full).toContain('line 25');
    expect(full).toContain('Show less');
  });

  it('says a command ran only once it did', () => {
    const line = (status: ToolStep['status']) => renderToStaticMarkup(<CommandRow step={step({ status })} text=""/>);
    for (const status of ['approved', 'failed'] as const) expect(line(status)).toContain('Ran <code');
    for (const status of ['pending', 'running', 'rejected', 'blocked', 'interrupted'] as const) expect(line(status)).toContain('Run <code');
  });

  it('keeps the receipt of a command that someone allowed', () => {
    expect(renderToStaticMarkup(<CommandRow step={step({ decision: 'once' })} text="Command completed. Exit code 0."/>)).toContain('class="receipt yes"');
  });
});
