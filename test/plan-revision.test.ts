import { describe, expect, it } from 'vitest';
import { PhoneHost, type HostDeps } from '../src/main/bridge/host';
import { parseRequest } from '../src/main/bridge/protocol';
import { planRevision, type Message, type Thread } from '../src/shared';

const plan: Message = { id: 'plan-1', role: 'assistant', status: 'done', text: '1. Read the guide.\n2. Add the tide checks.' };

function task(...messages: Message[]): Thread {
  return { id: 'task-1', title: 'Guide', mode: 'plan', updated: 1, messages: [plan, ...messages], workspace: 'C:\\Work\\site', workspaceId: 'w' };
}

function host(thread: Thread) {
  const started: (string | undefined)[] = [];
  const deps: HostDeps = {
    name: () => 'PC', version: () => '1', threads: () => [thread], busy: () => false, allows: () => true,
    async create() { return thread; }, async send() { /* unused */ },
    async act(_thread, revision) { started.push(revision); },
    async decide() { /* unused */ }, stop() { /* unused */ }, publish() { /* unused */ },
  };
  return { phone: new PhoneHost(deps), started };
}

const request = (value: unknown) => parseRequest(Buffer.from(JSON.stringify(value), 'utf8'));

describe('the plan revision Start Act sends', () => {
  it('names the reply that ends the current plan and nothing while no plan is ready', () => {
    expect(planRevision(task())).toBe('plan-1');
    const continued = task({ ...plan, id: 'plan-2', continuation: 1, text: '3. Run the tests.' });
    expect(planRevision(continued)).toBe('plan-2');
    expect(planRevision(task({ ...plan, id: 'note', displayOnly: true, notice: 'summary' }))).toBe('plan-1');
    expect(planRevision(task({ id: 'u', role: 'user', status: 'done', text: 'Change the scope.' }))).toBeUndefined();
  });

  it('is part of the phone task view only while Act can start', () => {
    const thread = task();
    expect(host(thread).phone.snapshot(thread.id)).toMatchObject({ planReady: true, planRevision: 'plan-1' });
    thread.messages.push({ id: 'u', role: 'user', status: 'done', text: 'Change the scope.' });
    const view = host(thread).phone.snapshot(thread.id);
    expect(view.planReady).toBe(false);
    expect(view).not.toHaveProperty('planRevision');
  });

  it('refuses a plan the phone did not show and starts the one it did', async () => {
    const thread = task();
    const { phone, started } = host(thread);
    thread.messages.push({ id: 'u', role: 'user', status: 'done', text: 'Add a packing list.' },
      { id: 'plan-2', role: 'assistant', status: 'done', text: '1. Read the guide.\n2. Add a packing list.' });
    await expect(phone.act(thread.id, 'plan-1')).rejects.toMatchObject({ code: 'denied', message: expect.stringMatching(/plan changed/) });
    expect(started).toEqual([]);
    await phone.act(thread.id, 'plan-2');
    expect(started).toEqual(['plan-2']);
  });

  it('still lets an older phone start without a revision', async () => {
    const thread = task();
    const { phone, started } = host(thread);
    await phone.act(thread.id);
    expect(started).toEqual([undefined]);
  });

  it('parses an optional revision with the usual id rules', () => {
    expect(request({ id: 1, type: 'task.act', task: 't' })).toEqual({ id: 1, type: 'task.act', task: 't' });
    expect(request({ id: 2, type: 'task.act', task: 't', planRevision: 'plan-2' })).toMatchObject({ planRevision: 'plan-2' });
    expect(() => request({ id: 3, type: 'task.act', task: 't', planRevision: 'not valid!' })).toThrow();
  });
});
