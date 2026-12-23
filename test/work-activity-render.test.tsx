import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ToolStep } from '../src/shared';
import { activitySummary, SubagentFailure, WorkActivity } from '../src/ui/work-activity';

const count = (html: string, needle: string) => html.split(needle).length - 1;
const step = (id: string, status: ToolStep['status'], extra: Partial<ToolStep> = {}): ToolStep =>
  ({ id, name: 'read_file', params: { path: 'notes.md' }, status, ...extra });

describe('WorkActivity summary line', () => {
  it('counts completed steps and flags waiting, running and failed ones', () => {
    const steps = [
      step('1', 'approved'), step('2', 'approved'), step('3', 'pending'), step('4', 'running'),
      step('5', 'failed'), step('6', 'rejected'), step('7', 'blocked'), step('8', 'interrupted'),
    ];
    expect(activitySummary(steps)).toEqual({ total: 8, completed: 2, awaiting: 1, running: 1, problems: 4 });
    const html = renderToStaticMarkup(<WorkActivity steps={steps}/>);
    expect(html).toContain('<span class="work-activity-count">2/8 completed</span>');
    expect(html).toContain('<span class="work-activity-alert">1 awaiting approval</span>');
    expect(html).toContain('<span class="work-activity-alert running">1 running</span>');
    expect(html).toContain('<span class="work-activity-alert">4 needs attention</span>');
    expect(count(html, 'class="work-step"')).toBe(8);
  });

  it('shows no alerts when every step finished', () => {
    const html = renderToStaticMarkup(<WorkActivity steps={[step('1', 'approved'), step('2', 'approved')]}/>);
    expect(html).toContain('2/2 completed');
    expect(html).not.toContain('work-activity-alert');
  });

  it('explains an empty list', () => {
    const html = renderToStaticMarkup(<WorkActivity steps={[]}/>);
    expect(html).toContain('0/0 completed');
    expect(html).toContain('No computer actions yet. Plans and reviewable steps appear here as they happen.');
    expect(html).not.toContain('work-step-list');
  });
});

describe('WorkActivity steps', () => {
  it('labels each state in words and numbers the steps', () => {
    const states: [ToolStep['status'], string][] = [
      ['pending', 'Waiting for your approval'], ['running', 'Running'], ['approved', 'Completed'], ['rejected', 'Rejected'],
      ['failed', 'Failed'], ['interrupted', 'Interrupted'], ['blocked', 'Blocked'],
    ];
    const html = renderToStaticMarkup(<WorkActivity steps={states.map(([status], index) => step(String(index), status))}/>);
    for (const [, label] of states) expect(html).toContain('<span class="work-step-state">' + label + '</span>');
    for (let index = 1; index <= states.length; index++) expect(html).toContain('<span class="work-step-number">' + index + '</span>');
  });

  it('colours finished and failed steps and shows a spinner for a running one', () => {
    const html = renderToStaticMarkup(<WorkActivity steps={[step('a', 'approved'), step('b', 'failed'), step('c', 'running'), step('d', 'pending')]}/>);
    expect(count(html, 'class="step-dot positive"')).toBe(1);
    expect(count(html, 'class="step-dot negative"')).toBe(1);
    expect(count(html, 'class="step-dot"')).toBe(1);
    expect(html).toContain('class="orbit-indicator"');
  });

  it('names built-in, MCP and delegated steps in words', () => {
    const html = renderToStaticMarkup(<WorkActivity steps={[
      step('a', 'approved', { name: 'search_files', params: { query: 'todo' } }),
      step('b', 'approved', { name: 'mcp__docs__lookup', params: { server: 'docs', tool: 'lookup' } }),
      step('c', 'running', { name: 'delegate', params: { agent: 'reviewer', task: 'Check the tests' } }),
    ]}/>);
    expect(html).toContain('<span class="work-step-title">Searched the files</span>');
    expect(html).toContain('<span class="work-step-title">docs · lookup</span>');
    expect(html).toContain('<span class="work-step-title">Ask reviewer</span>');
    expect(html).toContain('<p>Check the tests</p>');
  });

  it('shows the file, command, output and the approval hint', () => {
    const html = renderToStaticMarkup(<WorkActivity steps={[
      step('a', 'pending', { name: 'run_command', params: { command: 'npm test' } }),
      step('b', 'approved', { output: 'line one' }),
    ]}/>);
    expect(html).toContain('Command: <code>npm test</code>');
    expect(html).toContain('File: <code>notes.md</code>');
    expect(html).toContain('<pre class="scroll">line one</pre>');
    expect(count(html, 'Review the exact action below before granting approval.')).toBe(1);
  });

  it('previews file changes inside the step', () => {
    const html = renderToStaticMarkup(<WorkActivity steps={[step('a', 'approved', { name: 'write_file', params: { path: 'new.txt' },
      changes: [{ path: 'new.txt', before: null, after: 'hello' }] })]}/>);
    expect(html).toContain('class="diff-list"');
    expect(html).toContain('<strong role="heading" aria-level="3">new.txt</strong><span>New file</span>');
  });

  it('turns a failed helper output into a plain alert instead of raw output', () => {
    const html = renderToStaticMarkup(<WorkActivity steps={[step('a', 'failed', { name: 'delegate', params: { agent: 'reviewer', task: 'Look' },
      output: 'ran out of turns' })]}/>);
    expect(html).toContain('role="alert"');
    expect(html).not.toContain('<pre class="scroll">');
  });
});

describe('SubagentFailure', () => {
  it('names the helper and ends the raw reason with a full stop', () => {
    const html = renderToStaticMarkup(<SubagentFailure name="reviewer" error="it stopped"/>);
    expect(html).toBe('<p class="error" role="alert">Reviewer could not finish. it stopped.</p>');
  });
});
