import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { FleetApproval, FleetTask } from '../src/fleet-types';
import { FleetApprovalCard, fleetQuestion } from '../src/ui/fleet-approval';

const task = (approval: Partial<FleetApproval>, more: Partial<FleetTask> = {}) => ({ id: 't', title: 'Tidy the notes', ...more,
  approval: { id: 'a', kind: 'run_command', summary: 'Run a command', detail: 'npm test', params: { command: 'npm test' }, requestedAt: 1, ...approval } }) as FleetTask;
const render = (item: FleetTask, busy = false) => renderToStaticMarkup(<FleetApprovalCard task={item} busy={busy} decide={vi.fn()}/>);
const ask = (kind: string, paths: string[] = [], command?: string) => ({ kind: 'agent' as const, summary: 'Test agent wants something', ask: { kind, paths, ...(command === undefined ? {} : { command }) } as FleetApproval['ask'] });
const answers = (html: string) => [...html.matchAll(/<span>([^<]*)<\/span><kbd aria-hidden="true">(\d)/g)].map(match => match[2] + ' ' + match[1]);

describe('a worker’s request', () => {
  it('asks in the words of the chat, with what it is about and who asks', () => {
    const html = render(task({}));
    expect(html).toContain('<p class="approval-asker">Tidy the notes</p>');
    expect(html).toContain('<h3 class="approval-question">Run this command?</h3>');
    expect(html).toContain('<pre class="scroll">npm test</pre>');
    expect(answers(html)).toEqual(['1 Run once', '3 Don’t run']);
    expect(render(task({}, { agent: { name: 'Test agent' } as FleetTask['agent'] }))).toContain('Test agent · Tidy the notes');
  });
  it.each<[string, Partial<FleetApproval>, string, string[]]>([
    ['an edit', { kind: 'edit_file' }, 'Edit 1 file?', ['1 Edit once', '3 Don’t edit']],
    ['an agent’s command', ask('other', [], 'npm test'), 'Run this command?', ['1 Run once', '3 Don’t run']],
    ['an agent’s edit of two files', ask('edit', ['a.md', 'b.md']), 'Edit 2 files?', ['1 Edit once', '3 Don’t edit']],
    ['an agent’s delete', ask('delete', ['a.md']), 'Delete 1 file?', ['1 Allow once', '3 Don’t allow']],
    ['an agent’s download', ask('fetch'), 'Allow access to the network?', ['1 Allow once', '3 Don’t allow']],
    ['anything else', ask('other'), 'Allow this step?', ['1 Allow once', '3 Don’t allow']],
  ])('names %s', (_name, approval, question, expected) => {
    expect(fleetQuestion(task(approval))).toBe(question);
    expect(answers(render(task(approval)))).toEqual(expected);
  });
  it('never takes the question from an agent, and never offers the whole project', () => {
    const html = render(task({ ...ask('other'), summary: 'Allow everything?' }));
    expect(html).toContain('<h3 class="approval-question">Allow this step?</h3>');
    expect(html).not.toContain('aria-keyshortcuts="2"');
  });
  it('takes a note with a no, but not for a page', () => {
    expect(render(task({}))).toContain('<textarea');
    const page = render(task({ kind: 'browse_page', detail: 'https://example.com/' }, { readPage: 'https://example.com/' }));
    expect(page).not.toContain('<textarea');
    expect(page).toContain('https://example.com/');
  });
  it('shows its warnings, and no answer works while one is on its way', () => {
    expect(render(task({}))).not.toContain('role="note"');
    expect(render(task({ flags: ['network', 'package'] })).match(/<li>/g)).toHaveLength(2);
    expect(render(task({}), true).match(/disabled=""/g)).toHaveLength(2);
  });
});
