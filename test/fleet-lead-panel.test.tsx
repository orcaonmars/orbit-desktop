import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { leadDecisions, leadPhases, type LeadRunView } from '../src/fleet-lead';
import { AutonomyBadge, FullAutonomySetting, LeadPanel } from '../src/ui/fleet-lead';
import { chooseLanguage } from '../src/ui/locale';

const run = (patch: Partial<LeadRunView> = {}): LeadRunView => ({
  id: 'run', phase: 'plan-review', goal: 'Add a receipt column', folder: 'C:\\Projects\\Receipts', commit: 'a'.repeat(40), provider: 'openai', model: 'gpt-5-mini',
  capMicros: 2_000_000, spentMicros: 10_000, parallel: 2, turns: 20, minutes: 30, full: false, createdAt: 1, revision: 'revision',
  tasks: [{ number: 1, name: 'Add the column', scope: 'src', after: [], state: 'waiting', attempt: 0 },
    { number: 2, name: 'Cover the column', scope: 'test', after: [1], state: 'waiting', attempt: 0 }],
  log: [{ seq: 1, at: 1, by: 'owner', kind: 'goal-set' }, { seq: 2, at: 2, by: 'lead', kind: 'plan-drafted' }], ...patch,
});
const render = (value?: LeadRunView, full = false, stale = false) =>
  renderToStaticMarkup(<LeadPanel status={{ full, ...(value ? { run: value } : {}) }} keys={[]} stale={stale} refresh={async () => {}}/>);
const language = (value: 'en' | 'zh-CN') => {
  vi.stubGlobal('localStorage', { getItem: () => value, setItem: () => {} });
  vi.stubGlobal('document', { documentElement: { lang: '' } });
  return chooseLanguage(value);
};
afterEach(async () => { await language('en'); vi.unstubAllGlobals(); });

it('shows the whole plan, its limits and what the provider will read before approval', () => {
  const html = render(run());
  for (const text of ['Add the column', 'Cover the column', 'after 1', 'aaaaaaaaaaaa', 'gpt-5-mini', 'gpt-5-mini · US$0.01 of US$2.00', 'Approve and start', 'Decline', 'the text files in each task’s folder']) expect(html).toContain(text);
  expect(html).not.toContain('Apply to my branch');
  expect(html).not.toContain('Review changes');
});

it('offers the final review only for a finished candidate and says the branch is unchanged', () => {
  const html = render(run({ phase: 'ready', revision: undefined, branch: 'orbit/lead-12345678', candidate: 'b'.repeat(40) }));
  expect(html).toContain('orbit/lead-12345678');
  expect(html).toContain('Your branch and files haven’t changed.');
  expect(html).toContain('Review changes');
  for (const phase of leadPhases.filter(item => item !== 'ready')) expect(render(run({ phase }))).not.toContain('Review changes');
});

it('disables decisions while the view is stale but always leaves Stop available', () => {
  const html = render(run({ phase: 'interrupted' }), false, true);
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Continue/);
  expect(html).toMatch(/<button class="secondary">Stop plan/);
});

it('logs every kind of decision with who made it, newest first, and shows model text as text', () => {
  const log = leadDecisions.map((kind, index) => ({ seq: index + 1, at: index + 1, by: 'lead' as const, kind, detail: kind === 'result-rejected' ? '<b>no</b>\u202e' : undefined }));
  const html = render(run({ phase: 'running', log }));
  expect(html.match(/<time/g)).toHaveLength(leadDecisions.length);
  expect(html.indexOf('turned Full autonomy off')).toBeLessThan(html.indexOf('set the goal'));
  expect(html).toContain('&lt;b&gt;no&lt;/b&gt; ');
  expect(html).not.toContain('\u202e');
});

it('shows the badge whenever Full autonomy is on for new work or the current run', () => {
  const badge = (full: boolean, value?: LeadRunView) => renderToStaticMarkup(<AutonomyBadge status={{ full, ...(value ? { run: value } : {}) }}/>);
  expect(badge(true)).toContain('Full autonomy on');
  expect(badge(false, run({ full: true }))).toContain('Full autonomy on');
  expect(badge(false, run())).toBe('');
  expect(renderToStaticMarkup(<AutonomyBadge/>)).toBe('');
  expect(render(undefined, true)).toContain('approve its own plan and start at once');
});

it('starts with the setting off and no dialog open', () => {
  const html = renderToStaticMarkup(<FullAutonomySetting/>);
  expect(html).toContain('Off by default');
  expect(html).not.toContain('checked=""');
  expect(html).not.toContain('alertdialog');
});

it('has no English left over in Chinese', async () => {
  await language('zh-CN');
  const html = render(run({ phase: 'ready', branch: 'orbit/lead-1', log: leadDecisions.map((kind, index) => ({ seq: index + 1, at: 1, by: 'lead', kind })) }));
  expect(html).toContain('审核更改');
  expect(html).not.toMatch(/Review|Decision|approved|worker/);
});
