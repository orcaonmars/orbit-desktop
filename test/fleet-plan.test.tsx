import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { draftPlanProblem, planProblem, previewPlan, proposePlan } from '../src/fleet-plan';
import { FleetPlanEditor } from '../src/ui/fleet-plan';

const goal = 'Export the selected receipts as CSV';
const folder = 'D:\\Projects\\Sample';
const draft = () => proposePlan(goal, folder, 4);

it('starts with a local goal, not a task launcher or an implicit workspace', () => {
  const html = renderToStaticMarkup(<FleetPlanEditor active slots={4}/>);
  expect(html).toContain('Plan a goal');
  expect(html).toContain('Choose folder');
  expect(html).toContain('disabled="">Draft plan');
  expect(html).not.toMatch(/Start task|Approve|permission|Copy plan/);
  expect(renderToStaticMarkup(<FleetPlanEditor active={false} slots={4}/>)).toBe('');
});

it('splits one change into two independent parts and a dependent part with finite limits', () => {
  const plan = draft();
  const previous = structuredClone(plan);
  const view = previewPlan(plan, 4);
  expect(view.waves).toEqual([[1, 2], [3]]);
  expect(view.budget).toContain('3 Git copies · 24 turns · 45 minutes');
  expect(view.text).toContain(goal);
  expect(view.text).not.toContain(folder);
  expect(view.text).toContain('[docs] after 1, 2');
  expect(plan).toEqual(previous);
  expect(previewPlan(proposePlan(goal, folder, 1), 1).waves).toEqual([[1], [2], [3]]);
  expect(() => previewPlan(plan, 1)).toThrow(/one task/);
  expect(() => previewPlan(plan, 0)).toThrow(/capacity/);
});

it('respects edited dependencies, names and budget when re-previewing', () => {
  const plan = draft();
  const earlier = previewPlan(plan, 4);
  plan.tasks[1] = { name: 'Check export quoting', scope: 'spec', after: [1] };
  plan.turns = 5;
  expect(previewPlan(plan, 4)).toMatchObject({ waves: [[1], [2], [3]], text: expect.stringContaining('Check export quoting [spec] after 1') });
  expect(earlier.waves).toEqual([[1, 2], [3]]);
  expect(earlier.text).not.toContain('Check export quoting');
  expect(previewPlan(plan, 4).budget).toContain('15 turns');
});

it('rejects duplicate names, cycles, dangling or repeated dependencies, and overlapping scopes', () => {
  for (const patch of [{ name: '  ' }, { name: draft().tasks[0].name.toUpperCase() }, { after: [1, 1] },
    { after: [3] }, { after: [2] }, { after: [0] }, { after: [0.5] }, { scope: 'Src' }, { scope: 'src/components' }]) {
    const plan = draft();
    Object.assign(plan.tasks[1], patch);
    expect(() => previewPlan(plan, 4)).toThrow();
  }
  const plan = draft();
  plan.tasks[0].scope = 'src/UI';
  plan.tasks[1].scope = 'src';
  expect(planProblem(plan, 3)).toMatch(/overlap/);
  plan.tasks[1].scope = 'src/UI-kit';
  expect(planProblem(plan, 3)).toBeUndefined();
});

it('does not accept network locations, ambiguous names, absolute paths or hidden controls', () => {
  for (const path of ['', '/', '//server/demo', '\\\\server\\demo', 'D:\\', 'https://example.org', '../repo']) {
    expect(() => previewPlan({ ...draft(), folder: path }, 4)).toThrow(/folder/);
  }
  for (const path of ['..', '/main', 'a//b', '.git', 'CON', 'nul.txt', 'D:code', 'src/*', 'src/../x', 'a\\b', 'a\u202eb', 'aux.', 'src ']) {
    const plan = draft();
    plan.tasks[0].scope = path;
    expect(planProblem(plan, 3)).toMatch(/relative path/);
  }
});

it('refuses invalid task counts or unbounded budgets rather than silently clamping', () => {
  const plan = draft();
  for (const patch of [{ tasks: plan.tasks.slice(0, 1) }, { tasks: Array(9).fill(plan.tasks[0]) }, { turns: Infinity },
    { turns: 0 }, { turns: 31 }, { minutes: 0 }, { minutes: 60.1 }, { minutes: 5 }, { parallel: 0 }, { parallel: 4 },
    { goal: '' }, { goal: 'a\nb' }, { goal: 'x'.repeat(1201) }]) {
    expect(() => previewPlan({ ...plan, ...patch }, 4)).toThrow();
  }
});

it('runs three tasks at once unless asked otherwise, and eight at most', () => {
  expect(proposePlan('Add an export', folder, 8).parallel).toBe(3);
  expect(proposePlan('Add an export', folder, 1).parallel).toBe(1);
  const tasks = Array.from({ length: 8 }, (_, index) => ({ name: 'Part ' + index, scope: 'part-' + index, after: [] })), plan = { ...draft(), tasks, parallel: 8 };
  expect(previewPlan(plan, 50).waves).toEqual([[1, 2, 3, 4, 5, 6, 7, 8]]);
  expect(planProblem({ ...plan, parallel: 9 }, 50)).toContain('Choose 1 to 8 tasks at once');
  expect(planProblem({ ...plan, tasks: [...tasks, { name: 'Part 9', scope: 'part-9', after: [] }] }, 50)).toBe('Plan 2 to 8 tasks.');
  expect(planProblem({ ...plan, tasks: tasks.slice(0, 1), parallel: 1 }, 50)).toBe('Plan 2 to 8 tasks.');
  expect(draftPlanProblem({ ...plan, tasks: tasks.slice(0, 1), parallel: 1 }, 50, true, 1)).toBeUndefined();
  // Each file has one worker: a second task in the same folder is refused, however many run.
  expect(planProblem({ ...plan, tasks: tasks.map((task, index) => index === 7 ? { ...task, scope: 'part-0/deep' } : task) }, 50)).toMatch(/overlap/);
});

it('distinguishes a repair from a feature when drafting the test assignment', () => {
  const repair = proposePlan('Fix the CSV column order', folder, 8);
  expect(repair.tasks[1].name).toMatch(/regression test/);
  expect(repair.tasks[1].name).not.toEqual(draft().tasks[1].name);
  expect(previewPlan(repair, 8).text).toContain('Fix the CSV column order');
});
