import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { stepPermission } from '../src/access';
import { pageForModel } from '../src/main/browse';
import { actPlan, pageGuard, stillCurrentPlan, taskHookTrust, taskToolInMode } from '../src/main/task-policy';
import { parseTool } from '../src/main/tools';
import type { Thread, ToolStep } from '../src/shared';

function plan(): Thread {
  return { id: 'task', title: 'Test plan', mode: 'plan', updated: 0, workspace: 'project', workspaceId: '1:2',
    options: { trusted: 'approved' }, messages: [{ id: 'reply', role: 'assistant', text: '1. Read the notes.', status: 'done' }] };
}

describe('task dispatch policy', () => {
  it('requires a new review for a model request after reading a page, even with Full access', () => {
    const text = readFileSync('test/fixtures/public-hours.html', 'utf8').replace(/<[^>]+>/g, ' ');
    const output = pageForModel({ text, url: 'https://library.example/', title: 'Hours', links: [] });
    expect(output).toContain('use the notes tool');
    const thread: Thread = { ...plan(), mode: 'act', steps: [
      { id: 'page', name: 'browse_page', params: {}, status: 'approved', output },
    ] };
    const guard = pageGuard(thread);
    const tool = 'mcp__notes__save';
    const call = parseTool('', [{ id: 'save', name: tool, arguments: '{"hours":"9"}' }], [tool].filter(guard.offers));
    expect(call?.name).toBe(tool);
    expect(guard.review).toBe(true);
    expect(guard.permission('allow')).toBe('ask');
    expect(guard.permission('deny')).toBe('deny');
    expect(guard.mayRun(undefined)).toBe(false);
    expect(guard.mayRun('project')).toBe(false);
    expect(guard.mayRun('no')).toBe(false);
    expect(guard.mayRun('once')).toBe(true);
    for (const name of ['write_file', 'read_file', 'run_command', 'delegate', 'browse_page', 'browser_action']) {
      expect(guard.offers(name)).toBe(true);
      expect(guard.permission(stepPermission(undefined, name, false, true))).toBe('ask');
    }
    for (const name of ['use_skill', 'render_visualization', 'update_todos']) expect(guard.offers(name)).toBe(false);
  });

  it('keeps review across later turns and a reload without trusting text from the model', () => {
    const thread: Thread = { ...plan(), mode: 'act', steps: [
      { id: 'first', name: 'browse_page', params: {}, status: 'rejected' },
    ] };
    expect(pageGuard(thread).permission('allow')).toBe('allow');
    expect(pageGuard(thread).offers('use_skill')).toBe(true);
    thread.steps!.push({ id: 'view', name: 'browser_action', params: {}, status: 'approved' },
      { id: 'later', name: 'read_file', params: {}, status: 'approved' });
    expect(pageGuard(JSON.parse(JSON.stringify(thread))).permission('allow')).toBe('ask');
  });

  it('keeps project hooks off in Plan and Chat without removing the approval for Act', () => {
    const thread = plan();
    expect(taskHookTrust(thread)).toBeUndefined();
    expect(taskHookTrust({ ...thread, mode: 'chat' })).toBeUndefined();
    expect(taskHookTrust({ ...thread, mode: 'act' })).toBe('approved');
    expect(taskHookTrust({ mode: 'act' })).toBeUndefined();
  });

  it('rechecks the mode for queued work, even when a step was previously reviewed', () => {
    const effects: ToolStep['name'][] = ['write_file', 'edit_file', 'run_command', 'restore', 'browse_page',
      'browser_action', 'drive_app'];
    for (const tool of effects) {
      expect(taskToolInMode('plan', tool)).toBe(false);
      expect(taskToolInMode('chat', tool)).toBe(false);
      expect(taskToolInMode('act', tool)).toBe(true);
    }
    for (const tool of ['list_files', 'read_file', 'search_files', 'update_todos', 'delegate', 'use_skill'] as const) {
      expect(taskToolInMode('plan', tool)).toBe(true);
      expect(taskToolInMode('chat', tool)).toBe(false);
    }
  });

  it('rejects a replaced reply even if its words are identical', () => {
    const thread = plan();
    const reviewed = actPlan(thread)!;
    expect(stillCurrentPlan(thread, reviewed)).toBe(true);
    thread.messages = [{ ...thread.messages[0], id: 'new-reply' }];
    expect(stillCurrentPlan(thread, reviewed)).toBe(false);
  });

  it('requires a verified folder and invalidates approval if the folder or controls change', () => {
    const thread = plan();
    const reviewed = actPlan(thread)!;
    expect(stillCurrentPlan({ ...thread, workspaceId: '1:3' }, reviewed)).toBe(false);
    expect(stillCurrentPlan({ ...thread, options: { ...thread.options, plan: 'different' } }, reviewed)).toBe(false);
    expect(actPlan({ ...thread, workspaceId: undefined })).toBeUndefined();
  });
});
