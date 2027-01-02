import { describe, expect, it } from 'vitest';
import { activitySummary, stepTitle } from '../src/ui/work-activity';
import type { ToolStep } from '../src/shared';

const step = (status: ToolStep['status']): ToolStep => ({
  id: status, name: 'read_file', params: { path: 'index.ts' }, status,
});
describe('owner-visible Work progress', () => {
  it('counts outcomes without mistaking requests for completed actions', () => {
    expect(activitySummary([step('pending'), step('running'), step('approved'), step('failed'), step('interrupted')]))
      .toEqual({ total: 5, completed: 1, awaiting: 1, running: 1, problems: 2 });
  });
  it('reports an empty plan without claiming work ran', () => {
    expect(activitySummary([])).toEqual({
      total: 0, completed: 0, awaiting: 0, running: 0, problems: 0,
    });
  });
  it('names each step by the file, search or command it touched', () => {
    const title = (name: ToolStep['name'], params: ToolStep['params']) => stepTitle({ name, params });
    expect(title('read_file', { path: 'src/math.js' })).toBe('Read src/math.js');
    expect(title('list_files', {})).toBe('Listed the folder');
    expect(title('list_files', { path: '.' })).toBe('Listed the folder');
    expect(title('list_files', { path: 'src' })).toBe('Listed src');
    expect(title('search_files', { pattern: 'clamp', path: 'src' })).toBe('Searched for “clamp” in src');
    expect(title('write_file', { path: 'test/a.test.js' })).toBe('Wrote test/a.test.js');
    expect(title('edit_file', { path: 'README.md' })).toBe('Edited README.md');
    expect(title('run_command', { command: 'node   --test' })).toBe('Ran node --test');
    expect(title('run_command', { command: 'x'.repeat(100) })).toHaveLength('Ran '.length + 60);
    expect(title('search_files', {})).toBe('Searched the files');
    expect(title('finish', {})).toBe('Marked the task done');
    expect(title('ask_user', { question: 'Which?' })).toBe('Asked you a question');
    expect(title('use_skill', { name: 'release' })).toBe('Read the release skill');
    expect(title('delegate', { agent: 'reviewer', task: 'look' })).toBe('Ask reviewer');
    expect(title('mcp__docs__find', { server: 'docs', tool: 'find' })).toBe('docs · find');
  });
  it('never says a step happened when it is waiting, was declined or was cut short', () => {
    const named = (status: ToolStep['status']) => ([
      ['run_command', { command: 'npm ci' }], ['write_file', { path: 'a.ts' }], ['edit_file', { path: 'a.ts' }], ['browse_page', { url: 'https://example.com/' }],
      ['browser_action', { action: 'click', label: '[3] button "Pay"' }], ['drive_app', { goal: 'Open Downloads', preview: 'no' }],
    ] as [ToolStep['name'], ToolStep['params']][]).map(([name, params]) => stepTitle({ name, params, status }));
    const asked = ['Run npm ci', 'Write a.ts', 'Edit a.ts', 'Open example.com', 'Click “Pay”', 'Use the app behind Pagoda: “Open Downloads”'];
    for (const status of ['pending', 'running', 'rejected', 'blocked', 'interrupted'] as const) expect(named(status), status).toEqual(asked);
    expect(named('approved')).toEqual(['Ran npm ci', 'Wrote a.ts', 'Edited a.ts', 'Opened example.com', 'Clicked “Pay”', 'Drove the app behind Pagoda: “Open Downloads”']);
    expect(named('failed'), 'a failed command did run').toEqual(['Ran npm ci', ...asked.slice(1)]);
  });
});
