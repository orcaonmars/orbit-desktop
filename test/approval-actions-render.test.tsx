import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Message, ToolStep } from '../src/shared';
import { riskEffect } from '../src/ui/agent-panels';
import { ApprovalActions, approvalKey, settleMs } from '../src/ui/approval-actions';
import ApprovalCard, { approvalQuestion, approvalReason } from '../src/ui/approval-card';
import { answered, Receipt } from '../src/ui/receipt';

const render = (overrides: Partial<Parameters<typeof ApprovalActions>[0]> = {}) => renderToStaticMarkup(
  <ApprovalActions setFeedback={vi.fn()} confirming={false} setConfirming={vi.fn()}
    requiresConfirmation={false} decide={vi.fn()} {...overrides}/>,
);
const step = (name: ToolStep['name'], params: ToolStep['params'] = {}, more: Partial<ToolStep> = {}): ToolStep => ({ id: 's', name, params, status: 'pending', ...more });
const change = (path: string, before: string | null = 'a', after: string | null = 'b') => ({ path, before, after });

describe('the answers', () => {
  it('are numbered, the yes first and the no always 3', () => {
    const html = render({ approvalLabel: 'Run once', rejectLabel: 'Don’t run' });
    expect(html).toContain('<span>Run once</span><kbd aria-hidden="true">1</kbd>');
    expect(html).toContain('<span>Don’t run</span><kbd aria-hidden="true">3</kbd>');
    expect(html.indexOf('Run once')).toBeLessThan(html.indexOf('Don’t run'));
    expect(html.match(/class="primary"/g)).toHaveLength(1);
    expect(html).toContain('placeholder="Tell Pagoda what to do instead (optional)"');
  });
  it('put the project between them, without moving the no', () => {
    const standing = { label: 'Allow npm test in this project', allow: vi.fn() };
    const html = render({ standing });
    expect(html).toContain('<span>Allow npm test in this project</span><kbd aria-hidden="true">2</kbd>');
    expect([...html.matchAll(/<kbd aria-hidden="true">(\d)/g)].map(match => match[1])).toEqual(['1', '2', '3']);
    expect(render({ standing, requiresConfirmation: true })).not.toContain('Allow npm test');
  });
  it('keep a typed note', () => {
    expect(render({ feedback: 'Try a smaller edit.' })).toContain('>Try a smaller edit.</textarea>');
  });
  it('say so when the message box holds text', () => {
    expect(render()).not.toContain('Finish or clear your message');
    expect(render({ draft: true })).toContain('Finish or clear your message to answer with the keys');
  });
  it('need a second yes for risky actions only', () => {
    expect(render({ confirming: true })).not.toContain('role="alertdialog"');
    const html = render({ confirming: true, requiresConfirmation: true });
    expect(html).toContain('role="alertdialog" aria-label="Confirm risky command"');
    expect(html).toContain('class="primary" disabled=""');
    expect(html).toContain('>Cancel</button>');
    expect(html).toContain('class="danger">Run risky command</button>');
  });
  it('say what a dangerous command would do and show it again next to the choice', () => {
    const html = render({ confirming: true, requiresConfirmation: true, risks: ['Deletes containers, images or their data', 'Uses the network'], command: 'docker rm app' });
    expect(html).toContain('Deletes containers, images or their data. Run it anyway?');
    expect(html).toContain('<pre class="command-console">docker rm app</pre>');
    expect(html.indexOf('>Cancel</button>')).toBeLessThan(html.indexOf('>Run risky command</button>'));
    expect(render({ confirming: true, requiresConfirmation: true, risks: ['Stops other programs'], command: 'x' })).toContain('This command is risky. Run it anyway?');
  });
});

describe('the keys', () => {
  const free = { typing: false, draft: false, confirming: false, escape: true, age: settleMs, standing: false };
  const press = (key: string, where: Partial<typeof free> = {}, event = {}) => approvalKey({ key, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false,
    repeat: false, isComposing: false, defaultPrevented: false, ...event }, { ...free, ...where });
  it('answer with 1, 3 and Escape', () => {
    expect([press('1'), press('3'), press('Escape')]).toEqual(['yes', 'no', 'no']);
    for (const other of ['2', '4', 'Enter', ' ', 'y']) expect(press(other)).toBeUndefined();
  });
  it('answer for the project with 2 only when the card offers it', () => {
    expect(press('2', { standing: true })).toBe('project');
    for (const where of [{ draft: true }, { typing: true }, { confirming: true }, { age: 0 }]) expect(press('2', { standing: true, ...where })).toBeUndefined();
  });
  it('do nothing while a message or a note is being written, a second yes is open or the card is new', () => {
    for (const where of [{ draft: true }, { typing: true }, { confirming: true }, { age: settleMs - 1 }]) {
      for (const key of ['1', '3', 'Escape']) expect(press(key, where), JSON.stringify(where)).toBeUndefined();
    }
  });
  it('leave held keys, combinations and an Escape meant for something else alone', () => {
    for (const event of [{ repeat: true }, { ctrlKey: true }, { shiftKey: true }, { metaKey: true }, { altKey: true }, { isComposing: true }, { defaultPrevented: true }]) expect(press('1', {}, event)).toBeUndefined();
    expect(press('Escape', { escape: false })).toBeUndefined();
  });
});

describe('the card', () => {
  it('names each page navigation and shows what the model wants to wait for', () => {
    const questions = { scroll_down: 'Scroll down?', scroll_up: 'Scroll up?', back: 'Go back a page?',
      close: 'Close this tab?', switch_tab: 'Switch to tab 2?', wait: 'Wait for the page?' };
    for (const [action, question] of Object.entries(questions)) {
      const item = step('browser_action', { action, site: 'library.example', tab: 2, text: 'Hours' });
      expect(approvalQuestion(item)).toBe(question);
      const html = renderToStaticMarkup(<ApprovalCard step={item} messages={[]} diffOpen={false} toggleDiff={vi.fn()}
        allowInProject={vi.fn()} setFeedback={vi.fn()} confirming={false} setConfirming={vi.fn()} decide={vi.fn()}/>);
      expect(html).toContain('library.example');
      expect(html).not.toContain('Click on');
      if (action === 'wait') expect(html).toContain('Hours');
    }
  });
  it('asks a question that names the action', () => {
    expect(approvalQuestion(step('run_command', { command: 'npm test' }))).toBe('Run this command?');
    expect(approvalQuestion(step('edit_file', {}, { changes: [change('a')] }))).toBe('Edit 1 file?');
    expect(approvalQuestion(step('write_file', {}, { changes: [change('a', null)] }))).toBe('Create 1 file?');
    expect(approvalQuestion(step('restore', {}, { changes: [change('a'), change('b')] }))).toBe('Restore 2 files?');
    expect(approvalQuestion(step('edit_file', {}, { changes: [change('a', 'x', null), change('b', 'x', null)] }))).toBe('Delete 2 files?');
    expect(approvalQuestion(step('browse_page', { url: 'https://api.example.com/x' }))).toBe('Allow access to api.example.com?');
    expect(approvalQuestion(step('mcp__notes__find', { server: 'Notes', tool: 'find' }))).toBe('Use find from Notes?');
  });
  it('shows the exact command, its folder, the reason and what can’t be undone', () => {
    const messages: Message[] = [{ id: 'a', role: 'assistant', text: 'The old build is in the way.\n```orbit-tool\n{}\n```', toolCalls: [{ id: 'c', name: 'run_command', arguments: '{}' }] }];
    const html = renderToStaticMarkup(<ApprovalCard step={step('run_command', { command: 'Remove-Item build -Recurse' }, { callId: 'c', shell: true, risks: ['Deletes folders and everything inside them'] })}
      folder="C:/Work" messages={messages} diffOpen={false} toggleDiff={vi.fn()} allowInProject={vi.fn()} setFeedback={vi.fn()} confirming={false} setConfirming={vi.fn()} decide={vi.fn()}/>);
    expect(html).toContain('>Remove-Item build -Recurse</pre><p>C:/Work · Runs in the sandbox · Network off</p>');
    expect(html).toContain('Why: The old build is in the way.');
    expect(html).not.toContain('orbit-tool');
    expect(html).toContain('<strong>Can’t be undone</strong>');
  });
  it('says whether the command gets the network, and why Pagoda can’t turn it off', () => {
    const card = (more: Partial<ToolStep>) => renderToStaticMarkup(<ApprovalCard step={step('run_command', { command: 'npm ci' }, { shell: true, ...more })} folder="C:/Work" messages={[]} diffOpen={false}
      toggleDiff={vi.fn()} allowInProject={vi.fn()} setFeedback={vi.fn()} confirming={false} setConfirming={vi.fn()} decide={vi.fn()}/>);
    expect(card({ network: true })).toContain('Runs in the sandbox · Network on</p>');
    expect(card({ network: true, openAdapter: 'Tailscale' })).toContain('Network on. Pagoda can’t turn it off while “Tailscale” is connected.</p>');
    expect(card({ shell: false })).not.toContain('Network');
  });
  it('offers the project answer with the whole command in its label', () => {
    const card = (more: Partial<ToolStep>) => renderToStaticMarkup(<ApprovalCard step={step('run_command', { command: 'npm test' }, more)} messages={[]} diffOpen={false}
      toggleDiff={vi.fn()} allowInProject={vi.fn()} setFeedback={vi.fn()} confirming={false} setConfirming={vi.fn()} decide={vi.fn()}/>);
    expect(card({ standing: true })).toContain('<span>Allow <code>npm test</code> in this project</span>');
    expect(card({})).not.toContain('in this project');
  });
  it('lists five of many files and counts the rest', () => {
    const changes = Array.from({ length: 7 }, (_, index) => change('file-' + index));
    const html = renderToStaticMarkup(<ApprovalCard step={step('restore', {}, { changes })} changes={changes} messages={[]} diffOpen={false}
      toggleDiff={vi.fn()} allowInProject={vi.fn()} setFeedback={vi.fn()} confirming={false} setConfirming={vi.fn()} decide={vi.fn()}/>);
    expect(html).toContain('file-0\nfile-1\nfile-2\nfile-3\nfile-4</pre><p>2 more</p>');
  });
  it('gives no reason when the model gave none', () => {
    expect(approvalReason([], step('run_command'))).toBe('');
    expect(approvalReason([{ id: 'a', role: 'assistant', text: 'Other', toolCalls: [{ id: 'x', name: 'n', arguments: '' }] }], step('run_command', {}, { callId: 'c' }))).toBe('');
  });
  it('tells what can’t be undone from what leaves the PC', () => {
    expect(riskEffect(['Publishes to a remote service'])).toBe('Leaves this PC');
    expect(riskEffect(['Publishes to a remote service', 'Force-pushes and can overwrite remote history'])).toBe('Can’t be undone');
    expect(riskEffect(['Stops other programs'])).toBe('Risky');
  });
});

describe('the receipt', () => {
  const line = (more: Partial<ToolStep>, name: ToolStep['name'] = 'run_command', params: ToolStep['params'] = { command: 'npm test' }) =>
    renderToStaticMarkup(<Receipt step={step(name, params, more)}/>).replace(/<svg.*?<\/svg>/, '').replace(/<\/?span[^>]*>/g, '');
  it('says what was answered', () => {
    expect(line({ status: 'approved', decision: 'once' })).toBe('Ran <code>npm test</code> once');
    expect(line({ status: 'approved', decision: 'project' })).toBe('Allowed <code>npm test</code> in this project');
    expect(line({ status: 'rejected', decision: 'no' })).toBe('Didn’t run <code>npm test</code>');
    expect(line({ status: 'rejected', decision: 'no' }, 'edit_file', { path: 'a.md' })).toBe('Didn’t edit <code>a.md</code>');
  });
  it('is only for steps a person answered, and never shows a failed one as done', () => {
    expect(answered(step('run_command', {}, { status: 'approved' }))).toBe(false);
    expect(answered(step('run_command', {}, { status: 'failed', decision: 'once' }))).toBe(false);
    expect(answered(step('run_command', {}, { status: 'rejected', decision: 'no' }))).toBe(true);
  });
});
