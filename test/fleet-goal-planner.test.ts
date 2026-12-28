import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { planProblem, previewPlan } from '../src/fleet-plan';
import { draftGoalPlan, readPlannerReply } from '../src/main/fleet/goal-planner';

vi.mock('electron', () => ({ safeStorage: {} }));

let directory: string;
let root: string;
const model = 'local/reader-7b';
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const folders = ['docs', 'src', 'src/export', 'test'];

beforeEach(async () => {
  directory = await realpath(await mkdtemp(join(tmpdir(), 'orbit-goal-plan-')));
  root = join(directory, 'Receipts');
  await mkdir(join(root, 'src', 'export'), { recursive: true });
  await mkdir(join(root, 'test'));
  await mkdir(join(root, 'docs'));
  await mkdir(join(root, '.github'));
  await writeFile(join(root, 'src', 'export', 'csv.ts'), 'export const secretValue = "do not send";\n');
  await writeFile(join(root, 'test', 'csv.test.ts'), 'test\n');
  await writeFile(join(root, 'docs', 'readme.md'), 'docs\n');
  await writeFile(join(root, '.github', 'ci.yml'), 'ci\n');
  git('init', '--quiet', '--initial-branch=main');
  git('config', 'user.name', 'Orcaonmars');
  git('config', 'user.email', '338427511+orcaonmars@users.noreply.github.com');
  git('add', '-A');
  git('commit', '--quiet', '-m', 'First');
});
afterEach(async () => { await rm(directory, { recursive: true, force: true, maxRetries: 5 }); });

const reply = (tasks: unknown) => '```json\n' + JSON.stringify({ tasks }) + '\n```';

it('reads a model plan with dependencies and orders it into waves', () => {
  const tasks = readPlannerReply(reply([
    { name: 'Add the CSV writer', folder: 'src/export', after: [] },
    { name: 'Test the writer', folder: './test/', after: [1] },
    { name: 'Document the export', folder: 'docs', after: [1, 2] },
  ]), folders);
  expect(tasks).toEqual([
    { name: 'Add the CSV writer', scope: 'src/export', after: [] },
    { name: 'Test the writer', scope: 'test', after: [1] },
    { name: 'Document the export', scope: 'docs', after: [1, 2] },
  ]);
  const plan = { goal: 'Export receipts', folder: 'C:\\work', tasks, parallel: 2, turns: 8, minutes: 15 };
  expect(planProblem(plan, 2)).toBeUndefined();
  expect(previewPlan(plan, 2).waves).toEqual([[1], [2], [3]]);
});

it('refuses a plan it would have to guess at', () => {
  const ok = { name: 'Write it', folder: 'src', after: [] };
  expect(() => readPlannerReply('Sure! Here is a plan.', folders)).toThrow(/no JSON/);
  expect(() => readPlannerReply(reply([ok]), folders)).toThrow(/2 to 8/);
  // Only the Fleet lead may keep a goal as one task.
  expect(readPlannerReply(reply([ok]), folders, 1)).toEqual([{ name: 'Write it', scope: 'src', after: [] }]);
  expect(() => readPlannerReply(reply([]), folders, 1)).toThrow(/1 to 8/);
  expect(() => readPlannerReply(reply([ok, { name: 'Elsewhere', folder: '../outside', after: [] }]), folders)).toThrow(/isn’t in the project/);
  expect(() => readPlannerReply(reply([{ ...ok, after: [2] }, { name: 'Later', folder: 'test', after: [] }]), folders)).toThrow(/earlier tasks/);
  expect(() => readPlannerReply(reply([ok, { name: '', folder: 'test', after: [] }]), folders)).toThrow(/no name/);
});

it('sends the goal and folder names to the loaded local model, never file contents, and returns an editable draft', async () => {
  const requests: { url: string; body: string }[] = [];
  const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(url), body: String(init?.body) });
    return new Response(JSON.stringify({ choices: [{ message: { content: reply([
      { name: 'Add the CSV writer', folder: 'src/export', after: [] },
      { name: 'Test the writer', folder: 'test', after: [1] },
    ]) } }] }));
  }) as unknown as typeof fetch;
  const plan = await draftGoalPlan({ goal: 'Export receipts as CSV', folder: root, model },
    { selected: root, slots: 3, models: async () => [model], fetcher });
  expect(plan).toEqual({ goal: 'Export receipts as CSV', folder: root, parallel: 2, turns: 8, minutes: 15, tasks: [
    { name: 'Add the CSV writer', scope: 'src/export', after: [] },
    { name: 'Test the writer', scope: 'test', after: [1] },
  ] });
  expect(requests).toHaveLength(1);
  expect(requests[0].url).toBe('http://127.0.0.1:1234/v1/chat/completions');
  const body = JSON.parse(requests[0].body);
  expect(body.model).toBe(model);
  const prompt = body.messages.map((message: { content: string }) => message.content).join('\n');
  expect(prompt).toContain('src/export');
  expect(prompt).not.toContain('secretValue');
  expect(prompt).not.toContain('csv.ts');
  expect(prompt).not.toContain('.github');
  expect(git('status', '--porcelain')).toBe('');
});

it('needs the picked folder and a loaded local model before contacting anything', async () => {
  const fetcher = vi.fn() as unknown as typeof fetch;
  const input = { goal: 'Export receipts', folder: root, model };
  await expect(draftGoalPlan(input, { selected: undefined, slots: 2, models: async () => [model], fetcher })).rejects.toThrow(/folder again/);
  await expect(draftGoalPlan(input, { selected: root, slots: 2, models: async () => [], fetcher })).rejects.toThrow(/loaded in LM Studio/);
  await expect(draftGoalPlan({ ...input, model: 'gpt-cloud' }, { selected: root, slots: 2, models: async () => ['gpt-cloud'], fetcher }))
    .rejects.toThrow(/installed local model/);
  await expect(draftGoalPlan({ ...input, goal: 'two\nlines' }, { selected: root, slots: 2, models: async () => [model], fetcher }))
    .rejects.toThrow(/single line/);
  expect(fetcher).not.toHaveBeenCalled();
});
