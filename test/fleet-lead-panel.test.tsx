import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { leadDecisions, leadOutcomes, leadPhases, type LeadClosing, type LeadRunView, type LeadSetView } from '../src/fleet-lead';
import { runRecord } from '../src/ui/lead-record';
import { AutonomyBadge, ClosingQuestion, FullAutonomySetting, LaterFiles, LeadPanel } from '../src/ui/fleet-lead';
import { chooseLanguage } from '../src/ui/locale';

const run = (patch: Partial<LeadRunView> = {}): LeadRunView => ({
  id: 'run', phase: 'plan-review', goal: 'Add a receipt column', folder: 'C:\\Projects\\Receipts', commit: 'a'.repeat(40), provider: 'openai', model: 'gpt-5-mini', models: [{ provider: 'openai', model: 'gpt-5-mini', price: { input: .25, output: 2 } }], preset: 'balanced',
  capMicros: 2_000_000, spentMicros: 10_000, parallel: 2, turns: 20, minutes: 30, full: false, createdAt: 1, revision: 'revision',
  tasks: [{ number: 1, name: 'Add the column', scope: 'src', after: [], state: 'waiting', attempt: 0, role: 'build', model: 0 },
    { number: 2, name: 'Cover the column', scope: 'test', after: [1], state: 'waiting', attempt: 0, role: 'test', model: 0 }],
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

it('names changed files the checks rely on only when a pass could be misread', () => {
  const check = { state: 'passed' as const, at: 1, branch: 'main', commit: 'c'.repeat(40), steps: [{ command: 'npm.cmd test', state: 'passed' as const }], touched: ['test/a.test.ts'] };
  const shown = (state: 'passed' | 'failed', touched?: string[]) => render(run({ phase: 'ready', branch: 'orbit/lead-1', check: { ...check, state, touched } }));
  expect(shown('passed', check.touched)).toMatch(/decide what your checks do.*<code>test\/a\.test\.ts<\/code>/);
  expect(shown('failed', check.touched)).not.toContain('decide what your checks do');
  expect(shown('passed')).not.toContain('decide what your checks do');
});

it('offers the final review only for a finished candidate and says the branch is unchanged', () => {
  const html = render(run({ phase: 'ready', revision: undefined, branch: 'orbit/lead-12345678', candidate: 'b'.repeat(40) }));
  expect(html).toContain('orbit/lead-12345678');
  expect(html).toContain('Your branch and files haven’t changed.');
  expect(html).toContain('Review changes');
  for (const phase of leadPhases.filter(item => item !== 'ready')) expect(render(run({ phase }))).not.toContain('Review changes');
});

it('offers Undo only for applied work that Git accounts for, and says when it was undone', () => {
  const applied = { phase: 'applied' as const, revision: undefined };
  const html = render(run({ ...applied, canUndo: true }));
  expect(html).toContain('Applied to your branch.');
  const [, help] = /<button class="secondary" aria-disabled="false" aria-describedby="([^"]+)">Undo<\/button>/.exec(html)!;
  expect(html).toContain(`id="${help}">Undo takes this work out of your branch again.`);
  expect(render(run({ ...applied, canUndo: true }), false, true)).toContain('aria-disabled="true"');
  const unknown = render(run(applied));
  expect(unknown).toContain('Pagoda can’t undo this: Git doesn’t show how this work got into your branch.');
  expect(unknown).not.toContain('>Undo<');
  const undone = render(run({ ...applied, undone: 'd'.repeat(40) }));
  expect(undone).toMatch(/role="status">Undone\. A new commit on your branch took this work out\..*Undone in commit <code>d{12}<\/code>/s);
  expect(undone).not.toMatch(/>Undo<|can’t undo/);
  for (const phase of leadPhases.filter(item => item !== 'applied')) expect(render(run({ phase, canUndo: true }))).not.toContain('>Undo<');
});

it('lists files that later commits changed too under their own label, in both languages', async () => {
  expect(renderToStaticMarkup(<LaterFiles files={[]}/>)).toBe('');
  const shown = () => renderToStaticMarkup(<LaterFiles files={['src/a.md', 'src/<b>.md']}/>);
  const html = shown(), [, label] = /<p id="([^"]+)">Later commits also changed these files\./.exec(html)!;
  expect(html).toContain(`<ul aria-labelledby="${label}"><li><code>src/a.md</code></li><li><code>src/&lt;b&gt;.md</code></li></ul>`);
  await language('zh-CN');
  expect(shown()).toContain('后续提交也更改了这些文件。');
});

it('names each paid request that Pagoda may send twice, right before Continue', () => {
  const unfinished = [{ kind: 'review' as const, provider: 'openai' as const, model: 'gpt-5-mini', task: 2 }];
  const html = render(run({ phase: 'interrupted', unfinished }));
  expect(html).toMatch(/bill them a second time\..*Reviews · Task 2 · OpenAI · <bdi>.*Continue<\/button>/s);
  expect(render(run({ phase: 'interrupted' }))).not.toContain('bill them a second time');
  const plan = render(run({ phase: 'stopped', unfinished: [{ kind: 'plan', provider: 'openai', model: 'gpt-5-mini' }] }));
  expect(plan).toContain('a new run sends another one');
  expect(plan).toContain('Planning · OpenAI');
  const again = render(run({ phase: 'stopped', canRetry: true, unfinished }));
  expect(again).toMatch(/Trying again may send and bill them a second time\..*Reviews · Task 2 · OpenAI · <bdi>.*Try unfinished work again<\/button>/s);
});

it('names a paid worker that was between replies, with what it already cost, right before Continue', () => {
  const use = { kind: 'work' as const, provider: 'openai' as const, model: 'gpt-5-mini', idle: true as const };
  const html = render(run({ phase: 'interrupted', unfinished: [{ ...use, task: 1, paid: { micros: 5_000 } }, { ...use, task: 2, paid: { micros: 0, unknown: true } }] }));
  expect(html).toMatch(/already paid for when Pagoda closed.*Continuing costs more.*Task 1 .*US\$0\.0050 already spent.*Task 2 .*Already spent: unknown.*Continue<\/button>/s);
  expect(html).toContain('another worker goes on, or starts again');
  expect(html).not.toContain('bill them a second time');
  const both = render(run({ phase: 'interrupted', unfinished: [{ ...use, idle: undefined, task: 1, paid: { micros: 5_000, unknown: true } }, { ...use, task: 2, paid: { micros: 20_000 } }] }));
  expect(both).toMatch(/bill them a second time\..*US\$0\.0050 already spent · Part of the cost is unknown.*Continuing costs more.*US\$0\.02 already spent/s);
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

it('offers a race on the plan and puts the finished versions side by side', async () => {
  const models: LeadRunView['models'] = [{ provider: 'lmstudio', model: 'local/reader-7b' }, { provider: 'openai', model: 'gpt-5-mini', price: { input: .25, output: 2 } }];
  const [a, b] = run().tasks;
  const rows = [{ ...a, race: 1 }, b, { ...a, number: 3, model: 1, race: 1 }];
  let html = render(run({ models, tasks: rows }));
  // Two pickers: one for each of the plan's own tasks, none for the extra version, which stands next to the first.
  expect(html.match(/Race this task/g)).toHaveLength(2);
  expect(html.match(/Race for task 1/g)).toHaveLength(2);
  expect(html.indexOf('3. <bdi>Add the column')).toBeLessThan(html.indexOf('2. <bdi>Cover the column'));
  const entered = (value: typeof rows[number], spentMicros: number, ms: number) => ({ ...value, state: 'entered' as const, entry: { spentMicros, ms, files: 2 } });
  const waiting = { phase: 'running' as const, models, tasks: [entered(rows[0], 0, 125_000), b, entered(rows[2], 40_000, 20_000)] };
  html = render(run(waiting));
  for (const text of ['Choose a version for task 1', 'US$0.00 · 2 min 5 s · files changed: 2', 'US$0.04 · 20 s · files changed: 2', 'Keep this version: gpt-5-mini', 'Test each version']) expect(html).toContain(text);
  expect(html).not.toContain('Race this task');
  // One model is still working, so there is nothing to choose yet.
  expect(render(run({ ...waiting, tasks: [waiting.tasks[0], b, { ...rows[2], state: 'running' }] }))).not.toContain('Keep this version');
  await language('zh-CN');
  expect(render(run(waiting)).replace(/<[^>]*>/g, ' ')).not.toMatch(/Race|Keep|version|files/);
});

it('shows how models did, with nothing to divide by when none was accepted', async () => {
  const score = { provider: 'openai' as const, model: 'gpt-5-mini', role: 'build' as const, accepted: 4, failed: 1, wins: 1, races: 2, spentMicros: 200_000, ms: 240_000 };
  const show = () => renderToStaticMarkup(<LeadPanel status={{ full: false, scores: [score, { ...score, model: 'other', accepted: 0, races: 0 }] }} keys={[]} stale={false} refresh={async () => {}}/>);
  const html = show();
  for (const text of ['How models did on this PC', '4 of 5', '1 of 2', 'US$0.050', '1 min 0 s', '0 of 1', 'Reset results']) expect(html).toContain(text);
  expect(html).not.toMatch(/NaN|Infinity/);
  await language('zh-CN');
  expect(show().replace(/<[^>]*>/g, ' ')).not.toMatch(/Accepted|Races|Reset|Role/);
});

it('offers a change to a finished task and picks the one the failed output names', () => {
  const task = (number: number, scope: string) => ({ number, name: 'Task ' + scope, scope, after: [], state: 'done' as const, attempt: 1, role: 'build' as const, model: 0 });
  const ready = run({ phase: 'ready', branch: 'orbit/lead-1', tasks: [task(1, 'src'), task(2, 'test')],
    check: { state: 'failed' as const, at: 1, branch: 'main', commit: 'b'.repeat(40), steps: [{ command: 'npm test', state: 'failed' as const, output: 'test\\total.js failed' }] } });
  const html = render(ready);
  expect(html).toContain('Ask for a change');
  expect(html).toContain('<option value="2" selected="">2. Task test</option>');
  expect(html).toContain('Include the end of the failed command’s output');
  expect(render({ ...ready, check: undefined })).not.toContain('Include the end');
});

it('shows what the review of all changes together found, or that nobody did one', async () => {
  const ready = (whole?: LeadRunView['whole'], phase: LeadRunView['phase'] = 'ready') => render(run({ phase, branch: 'orbit/lead-1', whole }));
  expect(ready()).not.toContain('all changes together');
  const found = ready({ state: 'problems', reason: 'The <b>parts</b> do not fit.', findings: ['test/a.md: old\u202e name'], cut: true });
  for (const text of ['found problems', '&lt;b&gt;parts&lt;/b&gt;', 'test/a.md: old  name', 'read only the first part', 'Review changes']) expect(found).toContain(text);
  expect(ready({ state: 'passed' })).toContain('found no problem');
  expect(ready({ state: 'none', reason: 'The spending cap is used up.' })).toMatch(/Nobody reviewed all changes together\..*cap is used up/s);
  expect(ready({ state: 'asked' }, 'running')).toContain('Reviewing all changes together…');
  await language('zh-CN');
  expect(ready({ state: 'problems', cut: true })).not.toMatch(/changes together|first part/);
});

it('shows the checks as a clear report and offers Stop only while they run', async () => {
  const ready = (patch: Partial<LeadRunView>) => render(run({ phase: 'ready', branch: 'orbit/lead-1', checks: { commands: ['npm.cmd ci', 'npm.cmd run test'], saved: true }, ...patch }));
  let html = ready({});
  for (const text of ['Test the combined result', 'npm.cmd run test</textarea>', 'Run checks', 'Turn off checks', 'the workers’ code']) expect(html).toContain(text);
  const check: NonNullable<LeadRunView['check']> = { state: 'failed', at: 1, branch: 'main', commit: 'c'.repeat(40),
    steps: [{ command: 'npm.cmd ci', state: 'passed', ms: 1500 }, { command: 'npm.cmd run test', state: 'failed', ms: 300, exitCode: 1, output: '<b>1 failed</b>' }] };
  html = ready({ check });
  for (const text of ['can’t be applied', 'Passed · 1.5 s', 'exit code 1', '&lt;b&gt;1 failed&lt;/b&gt;', 'Run checks again']) expect(html).toContain(text);
  html = ready({ check: { ...check, state: 'running', steps: [{ command: 'npm.cmd ci', state: 'running' }] } });
  expect(html).toContain('Stop checks');
  expect(html).not.toContain('Run checks');
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Review changes/);
  await language('zh-CN');
  expect(ready({ check }).replace(/<[^>]*>/g, ' ')).not.toMatch(/Test|Passed|Failed|Commands|checks/);
});

it('starts with the setting off and no dialog open', () => {
  const html = renderToStaticMarkup(<FullAutonomySetting/>);
  expect(html).toContain('Off by default');
  expect(html).not.toContain('checked=""');
  expect(html).not.toContain('alertdialog');
});

it('keeps reported, unknown and reserved money apart, and never shows an unknown cost as zero', async () => {
  const use = { provider: 'openai' as const, model: 'gpt-5-mini' };
  const value = run({ phase: 'running', spentMicros: 152_500, unknownMicros: 100_000, heldMicros: 400_000, costs: [
    { kind: 'plan', ...use, count: 1, micros: 2_500, unknown: 0, unknownMicros: 0 }, { kind: 'work', ...use, count: 2, micros: 50_000, unknown: 0, unknownMicros: 0 },
    { kind: 'review', ...use, count: 1, micros: 0, unknown: 1, unknownMicros: 100_000 }, { kind: 'work', provider: 'lmstudio', model: 'local/reader-7b', count: 1, micros: 0, unknown: 0, unknownMicros: 0 }] });
  const html = render(value);
  for (const text of ['US$0.15 of US$2.00 counted, of which US$0.10 is held for unknown costs', 'US$0.40 is set aside', 'US$0.0025', '1, counted as US$0.10', 'Free on this PC', 'whoever approved the plan']) expect(html).toContain(text);
  expect(html).not.toContain('US$0.00<');
  expect(html).not.toContain('spent');
  expect(render(run({ spentMicros: 900 }))).toContain('US$0.0009 of US$2.00 spent');
  await language('zh-CN');
  expect(render(value)).not.toMatch(/Reported|Unknown|Planning|Reviews|counted|set aside/);
});

it('never calls a model free that Ollama passed on without a price', () => {
  const use = { provider: 'ollama' as const, model: 'my-model' };
  const costs = [{ kind: 'work' as const, ...use, count: 1, micros: 0, unknown: 1, unknownMicros: 0 }];
  const passed = run({ phase: 'ready', ...use, models: [use], spentMicros: 0, costs });
  for (const text of [render(passed), runRecord(passed)]) {
    expect(text).not.toContain('No cost');
    expect(text).not.toContain('Free on this PC');
    expect(text).not.toContain('counted as US$0.00');
  }
  expect(render({ ...passed, costs: [{ ...costs[0], unknown: 0 }] })).toContain('No cost');
  expect(runRecord({ ...passed, costs: [{ ...costs[0], unknown: 0 }] })).toContain('Free on this PC');
});

it('says in the owner’s language that a task left this PC, and which model answered', async () => {
  const value = run({ phase: 'running', log: [{ seq: 1, at: 1, by: 'lead', kind: 'model-raised', task: 1, detail: 'a → b', leaves: true }],
    costs: [{ kind: 'plan', provider: 'openai', model: 'gpt-5-mini', count: 2, micros: 5, unknown: 0, unknownMicros: 0, served: ['gpt-5-mini-2025', ''] }] });
  const html = render(value);
  for (const text of ['This task no longer stays on this PC.', 'gpt-5-mini-2025, Not reported', 'Save run record…']) expect(html).toContain(text);
  await language('zh-CN');
  const chinese = render(value);
  expect(chinese).toContain('此任务不再只在这台电脑上进行。');
  expect(chinese).not.toMatch(/no longer stays|Not reported|Save run record|Answered by/);
});

it('has no English left over in Chinese', async () => {
  await language('zh-CN');
  const html = render(run({ phase: 'ready', branch: 'orbit/lead-1', log: leadDecisions.map((kind, index) => ({ seq: index + 1, at: 1, by: 'lead', kind })) }));
  expect(html).toContain('审核更改');
  expect(html).not.toMatch(/Review|Decision|approved|worker/);
});

it('shows each task’s model, reason and cost before approval, and lets the owner change it', async () => {
  const models: LeadRunView['models'] = [{ provider: 'lmstudio', model: 'local/reader-7b' }, { provider: 'openai', model: 'gpt-5-mini', effort: 'high', price: { input: .25, output: 2 } }];
  const base = run();
  const mixed = run({ models, tasks: [{ ...base.tasks[0], model: 1, why: 'Touches the export code' }, base.tasks[1]] });
  let html = render(mixed);
  for (const text of ['Model for task 1', 'gpt-5-mini (High)', 'Touches the export code', 'About US$0.01 to US$0.20', 'Free on this PC', 'Tester', 'Rough cost of all tasks', 'OpenAI receives', 'LM Studio on this PC reads']) expect(html).toContain(text);
  html = render({ ...mixed, models: [models[0], { provider: 'openai', model: 'new-model' }] });
  expect(html).toContain('Cost unknown');
  expect(html).toContain('no known price');
  html = render({ ...mixed, phase: 'running', tasks: [{ ...mixed.tasks[1], number: 1, state: 'asking', raise: 1 }] });
  expect(html).toContain('This task failed twice on this PC. gpt-5-mini (High) is stronger');
  expect(html).toContain('Leave it out');
  expect(html).toContain('OpenAI would receive the task’s files');
  expect(render({ ...mixed, phase: 'ready', branch: 'orbit/lead-1' })).not.toContain('<select');
  await language('zh-CN');
  expect(render({ ...mixed, phase: 'running', tasks: [{ ...mixed.tasks[0], state: 'asking', raise: 1, switching: 0 }] })).not.toMatch(/Cost|Free|Builder|stronger|Leave|Moves/);
});

it('names the exact amounts before a capped task or the run may spend more', () => {
  const capped = (value: LeadRunView['tasks'][number]['capped']) => render(run({ phase: 'running', spentMicros: 1_800_000, tasks: [{ ...run().tasks[0], state: 'capped', capped: value }] }));
  let html = capped({ spentMicros: 900_000, capMicros: 1_000_000, raise: { addMicros: 1_000_000, runCapMicros: 3_300_000 } });
  expect(html).toContain('This task has used US$0.90 of its US$1.00. The run has used US$1.80 of US$2.00.');
  expect(html).toContain('Allow US$1.00 more and raise the run’s cap to US$3.30');
  html = capped({ spentMicros: 0, capMicros: 0, raise: { addMicros: 500_000 } });
  expect(html).toContain('Too little of the cap is left to start this task.');
  expect(html).toContain('>Allow US$0.50 more<');
  html = capped({ spentMicros: 900_000, capMicros: 1_000_000 });
  expect(html).toContain('can’t get a higher cap');
  expect(html).not.toContain('Allow US$');
});

it('shows how each worker on a task ended, with its commits, model and reason as plain text', () => {
  const base = { worker: 'w', attempt: 1, model: 0, at: 1, base: 'b'.repeat(40) };
  const attempts = leadOutcomes.map((outcome, index) => ({ ...base, worker: 'w' + index, outcome, ...(outcome === 'rejected' ? { fix: 2, reason: '<b>no title</b>' } : {}), ...(outcome === 'accepted' ? { commit: 'c'.repeat(40) } : {}) }));
  const value = run({ phase: 'ready', branch: 'orbit/lead-1' });
  value.tasks[0] = { ...value.tasks[0], state: 'done', attempts };
  const html = render(value);
  for (const text of ['Workers on this task: ' + leadOutcomes.length, 'Rejected in review', 'fix 2', '&lt;b&gt;no title&lt;/b&gt;', '<code>' + 'b'.repeat(12) + '</code> → <code>' + 'c'.repeat(12) + '</code>', 'Changed nothing']) expect(html).toContain(text);
  expect(html.match(/Workers on this task/g)).toHaveLength(1);
});

it('lists what clearing a run deletes and what stays', () => {
  const show = (closing: LeadClosing) => renderToStaticMarkup(<ClosingQuestion closing={closing} busy={false} cancel={() => {}} confirm={() => {}}/>);
  const copy = { task: 2, name: 'Reader', state: 'failed' as const, root: 'C:\\Orbit\\copy\\test' };
  const html = show({ run: 'run', branch: 'orbit/lead-1', copies: [{ ...copy, files: ['test/new.md'], more: 3 }] });
  for (const text of ['2. <bdi>Reader</bdi>', 'C:\\Orbit\\copy\\test', 'test/new.md', 'and 3 more files', 'stays on this branch', 'orbit/lead-1', 'Cancel', 'Delete copies and clear']) expect(html).toContain(text);
  const other = show({ run: 'run', copies: [copy] });
  expect(other).toContain('can’t list the changed files');
  expect(other).toContain('no branch with accepted work');
  const commit = 'c'.repeat(40);
  const race = show({ run: 'run', copies: [{ task: 1, name: 'Reader', state: 'skipped', commit, model: 'gpt-5-mini', files: ['src/new.md'] }] });
  for (const text of ['race versions aren’t in the result', 'gpt-5-mini', 'git branch kept-cccccccccccc ' + commit, 'src/new.md', 'Clear anyway']) expect(race).toContain(text);
  expect(race).not.toMatch(/workers’ copies|Delete copies/);
});

it('never shows a total as complete when a passed-on model has no known cost', () => {
  const use = { provider: 'ollama' as const, model: 'passed-on' };
  const value = run({ phase: 'running', ...use, models: [use], spentMicros: 0, costs: [] });
  expect(render(value)).not.toContain('Part of the cost is unknown');
  for (const more of [{ passedOn: ['passed-on'] }, { costs: [{ kind: 'work' as const, ...use, count: 1, micros: 0, unknown: 1, unknownMicros: 0 }] }]) expect(render({ ...value, ...more })).toMatch(/US\$0\S* of US\$2\.00\D* · Part of the cost is unknown/);
});

it('shows why a chosen version could not join, and offers the choice again even for one version', () => {
  const value = run({ phase: 'running' });
  value.tasks[0] = { ...value.tasks[0], state: 'entered', race: 1, entry: { spentMicros: 10, ms: 1000, files: 1 } };
  value.tasks.push({ ...value.tasks[0], number: 3, state: 'failed', entry: undefined });
  expect(render(value)).not.toContain('Choose a version for task 1');
  value.tasks[0].note = 'Unable to create a lock file.';
  expect(render(value)).toMatch(/Unable to create a lock file\..*Choose a version for task 1/s);
  // While Pagoda tries again by itself there is nothing to choose.
  expect(render({ ...value, tasks: value.tasks.map(task => task.entry ? { ...task, entry: { ...task.entry, saving: true as const } } : task) })).not.toContain('Choose a version for task 1');
  const paused = render({ ...value, phase: 'interrupted', problem: 'Pagoda couldn’t add the chosen version.' });
  expect(paused).toContain('This run is paused.');
  expect(paused).toContain('Pagoda couldn’t add the chosen version.');
  expect(paused).not.toContain('Pagoda closed during this run');
});

it('offers a pull request only for finished work, and says where published work is', async () => {
  const done = { phase: 'ready' as const, revision: undefined, branch: 'orbit/lead-12345678', candidate: 'b'.repeat(40) };
  const pull = { repo: 'museum/receipts', head: 'museum/receipts', branch: 'orbit/lead-12345678', commit: 'b'.repeat(40), url: 'https://github.com/museum/receipts/pull/7' };
  expect(render(run(done))).toMatch(/Pagoda shows everything that would be pushed first\..*Prepare a pull request…/s);
  for (const phase of leadPhases.filter(item => item !== 'ready')) expect(render(run({ phase }))).not.toContain('Prepare a pull request');
  const there = render(run({ ...done, pull, issue: { repo: 'museum/receipts', number: 12, title: 'Totals are wrong' } }));
  expect(there).toMatch(/From issue <bdi>museum\/receipts#12<\/bdi>.*On GitHub in museum\/receipts:.*Open pull request #7/s);
  expect(there).not.toMatch(/Prepare a pull request|Update the pull request/);
  expect(render(run({ ...done, pull: { ...pull, commit: 'c'.repeat(40) } }))).toMatch(/The finished work changed since then\..*Update the pull request…/s);
  // The push worked and the pull request didn't.
  expect(render(run({ ...done, pull: { ...pull, url: undefined } }))).toMatch(/but its pull request isn’t open yet:.*Prepare a pull request…/s);
  // The link stays when the run is over.
  expect(render(run({ phase: 'applied', revision: undefined, pull }))).toContain('Open pull request #7');
  await language('zh-CN');
  expect(render(run(done))).toContain('准备拉取请求…');
});

it('lists every project of a goal, and offers only what can be done now', async () => {
  const set: LeadSetView = { goal: 'Add a receipt column', capMicros: 3_000_000, spentMicros: 500_000, projects: [
    { number: 1, folder: 'C:\\Projects\\Receipts', phase: 'ready', branch: 'orbit/lead-1', spentMicros: 300_000, current: true },
    { number: 2, folder: 'C:\\Projects\\Labels', phase: 'failed', problem: 'No plan.', spentMicros: 200_000 },
    { number: 3, folder: 'C:\\Projects\\Kiosk', part: 'Show <b>it</b>' }] };
  const show = (patch: Partial<LeadRunView>) => renderToStaticMarkup(<LeadPanel status={{ full: false, run: run(patch), set }} keys={[]} stale={false} refresh={async () => {}}/>);
  const html = show({ phase: 'ready', branch: 'orbit/lead-1' });
  for (const text of ['Projects for this goal', 'US$0.50 of US$3.00 used across all projects.', 'Applying works for each project on its own', 'Start this project again', 'aria-label="Draft a plan: Kiosk"', 'Show &lt;b&gt;it&lt;/b&gt;', 'Clear all projects and plan another']) expect(html).toContain(text);
  expect(html.match(/>Show this run</g)).toHaveLength(1);
  expect(html).toContain('aria-current="true"><strong><bdi>Receipts');
  // While one project works, the others wait.
  const working = show({ phase: 'running' });
  expect(working).not.toContain('Start this project');
  expect(working).toMatch(/disabled="" aria-label="Show this run: Labels"/);
  expect(render(run({ phase: 'ready' }))).not.toContain('Projects for this goal');
  await language('zh-CN');
  expect(show({ phase: 'ready' })).toContain('此目标的项目');
});

it('shows what the models hear about the other projects before the plan is approved', () => {
  expect(render(run({ shot: 'The <b>total</b> shows NaN' }))).toContain('The &lt;b&gt;total&lt;/b&gt; shows NaN');
  const html = render(run({ about: ['This run changes only project 2, kiosk.', 'Project 1, <api>: not finished'] }));
  expect(html).toMatch(/The models are also told:.*project 2, kiosk\..*&lt;api&gt;: not finished.*Approve and start/s);
  expect(render(run())).not.toContain('The models are also told');
});

it('names the project of each copy and every branch that stays', () => {
  const closing: LeadClosing = { run: 'run', branch: 'orbit/lead-1', others: [{ folder: 'C:\\Kiosk', branch: 'orbit/lead-2' }], copies: [{ folder: 'C:\\Kiosk', task: 1, name: 'Add it', state: 'failed', root: 'D:\\copy', files: ['src/a.md'] }] };
  const html = renderToStaticMarkup(<ClosingQuestion closing={closing} busy={false} cancel={() => {}} confirm={() => {}}/>);
  expect(html).toMatch(/C:\\Kiosk<\/div>.*Add it.*D:\\copy.*orbit\/lead-1.*other projects stay too.*orbit\/lead-2/s);
});

it('offers guidance only while work is open, and lists what was sent', async () => {
  const notes = [{ text: 'Use <b>cents</b>' }, { text: 'Keep the header', task: 2 }];
  const html = render(run({ phase: 'running', revision: undefined, notes }));
  expect(html).toContain('Guide the work');
  expect(html).toContain('<option value="0" selected="">All unfinished tasks</option>');
  expect(html).toContain('Use &lt;b&gt;cents&lt;/b&gt;');
  expect(html).toMatch(/Task 2 · <bdi>Keep the header<\/bdi>/);
  for (const phase of leadPhases.filter(item => item !== 'running' && item !== 'interrupted')) expect(render(run({ phase }))).not.toContain('Guide the work');
  const done = run().tasks.map(task => ({ ...task, state: 'done' as const }));
  expect(render(run({ phase: 'running', tasks: done }))).not.toContain('Guide the work');
  await language('zh-CN');
  expect(render(run({ phase: 'running', notes }))).toContain('指引工作');
});

it('says what trying again keeps and that it counts toward the cap', () => {
  const failed = run().tasks.map((task, index) => ({ ...task, state: index ? 'skipped' as const : 'failed' as const }));
  expect(render(run({ phase: 'failed', tasks: failed }))).not.toContain('Try unfinished work again');
  expect(render(run({ phase: 'failed', tasks: failed, canRetry: true, approval: { by: 'owner', at: 1 } }))).toMatch(/Finished tasks stay and aren’t paid for again\..*same cap.*Try unfinished work again/s);
  expect(render(run({ phase: 'failed', tasks: [], canRetry: true }))).toContain('The lead makes a new plan for the same goal.');
});

it('offers to redo files that the owner’s branch changed too', () => {
  const ready = { phase: 'ready' as const, revision: undefined, branch: 'orbit/lead-1' };
  expect(render(run(ready))).not.toContain('Redo these on my version');
  const html = render(run({ ...ready, clash: ['src/<b>.md'] }));
  expect(html).toContain('<code>src/&lt;b&gt;.md</code>');
  expect(html).toMatch(/Your version stays\..*Redo these on my version/s);
});
