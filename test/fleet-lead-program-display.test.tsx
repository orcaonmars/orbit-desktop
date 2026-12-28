import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import type { LeadRunView } from '../src/fleet-lead';
import { actOnLead, leadPhoneView, type LeadBridge } from '../src/main/bridge/fleet-lead';
import { runRecord } from '../src/ui/lead-record';
import { LeadPanel } from '../src/ui/fleet-lead';
import { chooseLanguage } from '../src/ui/locale';

const run: LeadRunView = {
  id: 'run', phase: 'plan-review', goal: 'Update the totals', folder: '/project', commit: 'a'.repeat(40),
  provider: 'lmstudio', model: 'local-default', models: [{ provider: 'lmstudio', model: 'local-default' }, { provider: 'lmstudio', model: 'local-two' }], preset: 'balanced',
  capMicros: 2_000_000, spentMicros: 0, parallel: 1, turns: 4, minutes: 10, full: true, createdAt: 1, revision: 'rev', log: [],
  tasks: [{ number: 1, name: 'Update totals', scope: 'src', after: [], state: 'waiting', attempt: 0, role: 'build', model: 0,
    agent: { id: 'fixture', name: 'Installed fixture' }, why: 'Use the project fixture.', done: ['Counts are grouped.'],
    attempts: [{ worker: 'attempt1', attempt: 1, model: 0, at: 1, base: 'a'.repeat(40), outcome: 'failed', agent: { id: 'fixture', name: 'Earlier fixture' } }] }],
};
const render = () => renderToStaticMarkup(<LeadPanel status={{ full: true, run }} keys={[]} stale={false} refresh={async () => {}}/>);
const lang = async (value: 'en' | 'zh-CN') => {
  vi.stubGlobal('localStorage', { getItem: () => value, setItem() {} });
  vi.stubGlobal('document', { documentElement: { lang: '' } });
  await chooseLanguage(value);
};
afterEach(async () => { await lang('en'); vi.unstubAllGlobals(); });

it('shows the chosen program, the reason, and the separate bill instead of the compatibility model', async () => {
  const html = render();
  for (const text of ['Installed fixture', 'Earlier fixture', 'Use the project fixture.', 'Counts are grouped.', 'Agent program charges are not measured or covered by the cap.']) expect(html).toContain(text);
  expect(html).not.toMatch(/No cost|Rough cost of all tasks|Workers can’t run commands|class="fleet-lead-race"/);
  expect(runRecord(run)).toContain('Earlier fixture');
  expect(runRecord(run)).toContain('| Worker |');
  expect(runRecord(run)).toContain('Agent program charges are not measured or covered by the cap.');
  await lang('zh-CN');
  expect(render()).toContain('代理程序的费用不计入统计，也不受支出上限约束。');
});

it.each([false, true])('never hands v1 phones a model price, a stale revision, or program launch details (picks=%s)', async picks => {
  const view = leadPhoneView(run, 'Project', picks);
  expect(view).toMatchObject({ reviewOnPc: true, tasks: [{ agent: { name: 'Installed fixture' }, why: 'Use the project fixture.' }] });
  expect(view.problem).toMatch(/not measured/);
  expect(view.revision).toBeUndefined();
  expect(view.spentUsd).toBeUndefined();
  expect(view.tasks[0]).not.toHaveProperty('model');
  expect(view.tasks[0]).not.toHaveProperty('estimateUsd');
  expect(Object.keys(view.tasks[0].agent!)).toEqual(['name']);
  const lead = { status: () => ({ run }), approve: vi.fn() } as unknown as LeadBridge;
  await expect(actOnLead(lead, 'Project', { run: run.id, action: 'approve', revision: 'rev', ...(picks ? { picks } : {}) })).rejects.toThrow(/on the PC/);
  expect(lead.approve).not.toHaveBeenCalled();
});

it('keeps private local paths in program names and assignment reasons off the phone', () => {
  const task = { ...run.tasks[0], agent: { id: 'fixture', name: '/private/place' }, why: 'Use /private/settings for this.' };
  const view = leadPhoneView({ ...run, tasks: [task] }, 'Project', true);
  expect(view.tasks[0].agent?.name).toBe('See the PC for details.');
  expect(view.tasks[0].why).toBe('See the PC for details.');
  expect(JSON.stringify(view)).not.toContain('/private/');
});
