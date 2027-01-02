/** A local outline, not a set of Fleet start requests. No permissions or executable steps here. */
export type PlanPart = { name: string; scope: string; after: number[] };
export type FleetPlan = FleetPlanDraft & { folder: string };
export type FleetPlanDraft = {
  goal: string;
  tasks: PlanPart[];
  parallel: number;
  turns: number;
  minutes: number;
};

/** `usual` workers run unless the owner picks another number, and above `many` Pagoda says what that costs. */
export const planLimits = { tasks: 8, parallel: 8, usual: 3, many: 5, turns: 30, minutes: 60, goal: 1200, name: 120, scope: 180 } as const;

/** Split a change by deliverable. These are editable suggestions, never inferred access to files. */
export function proposePlan(goal: string, folder: string, slots: number): FleetPlan {
  const fix = /^(fix|correct|prevent|stop|repair)\b/i.test(goal.trim());
  return {
    goal, folder, parallel: Math.min(planLimits.usual, slots), turns: 8, minutes: 15,
    tasks: [
      { name: fix ? 'Fix the underlying cause' : 'Implement the change', scope: 'src', after: [] },
      { name: fix ? 'Reproduce the bug in a regression test' : 'Test the main path and edge cases', scope: 'test', after: [] },
      { name: fix ? 'Explain the corrected behavior' : 'Write a worked example', scope: 'docs', after: [1, 2] },
    ],
  };
}

const bounded = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;
const readable = (text: string, max: number) => typeof text === 'string' && !!text.trim() && text.length <= max &&
  !/[\p{Cc}\p{Bidi_Control}\u2028\u2029]/u.test(text);

// Lexical checks for the preview. This does not verify a repository or grant access to a scope.
const localFolder = (path: string) => readable(path, 4096) && /^(?:[a-z]:[\\/]|\/)[^\\/]/i.test(path)
  && !path.split(/[\\/]/).some(part => part === '..' || part === '.');
const relativeScope = (path: string) => readable(path, planLimits.scope) && path.split('/').every(part =>
  /^[\p{L}\p{N}_][\p{L}\p{N}\p{M}_ .-]*$/u.test(part) && !/[. ]$/.test(part) &&
  !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part));

/** A dependency points to an earlier, one-based row. This makes cycles unrepresentable in the editor. */
export function planProblem(plan: FleetPlan, slots: number): string | undefined {
  if (!readable(plan.goal, planLimits.goal)) return 'Write one goal on a single line.';
  if (!localFolder(plan.folder)) return 'Choose a local project folder.';
  return draftPlanProblem(plan, slots);
}

/**
 * Lexical validation for a saved outline without a project folder or permission.
 * Only the Fleet lead may let tasks share a folder: it checks each result against the others before combining it.
 */
export function draftPlanProblem(plan: FleetPlanDraft, slots: number, shareFolders = false, fewest = 2): string | undefined {
  if (!readable(plan.goal, planLimits.goal)) return 'Write one goal on a single line.';
  if (!Array.isArray(plan.tasks) || !bounded(plan.tasks.length, fewest, planLimits.tasks)) return 'Plan ' + fewest + ' to ' + planLimits.tasks + ' tasks.';
  if (!Number.isInteger(slots) || slots < 1) return 'Wait for Fleet to refresh its capacity.';
  const capacity = Math.min(planLimits.parallel, slots, plan.tasks.length);
  if (!bounded(plan.parallel, 1, capacity)) return capacity === 1 ? 'Fleet can run only one task at a time.' :
    `Choose 1 to ${capacity} tasks at once, within Fleet capacity.`;
  if (!bounded(plan.turns, 1, planLimits.turns)) return 'Choose 1 to 30 turns per task.';
  if (!bounded(plan.minutes, 6, planLimits.minutes)) return 'Choose 6 to 60 minutes per task.';
  const scopes: string[] = [];
  const names = new Set<string>();
  for (const [i, task] of plan.tasks.entries()) {
    if (!task || !readable(task.name, planLimits.name)) return `Give task ${i + 1} a name.`;
    const name = task.name.trim().normalize().toLowerCase();
    if (names.has(name)) return `Give task ${i + 1} a different name.`;
    names.add(name);
    if (!relativeScope(task.scope)) return `Use a relative path like src/view for task ${i + 1}.`;
    const scope = task.scope.normalize().toLowerCase() + '/';
    const overlap = scopes.findIndex(other => other.startsWith(scope) || scope.startsWith(other));
    if (overlap >= 0 && !shareFolders) return `Tasks ${overlap + 1} and ${i + 1} overlap. Choose separate paths.`;
    scopes.push(scope);
    const after = task.after;
    if (!Array.isArray(after) || after.length > i || new Set(after).size !== after.length ||
        !Array.from(after).every(n => bounded(n, 1, i))) return `Task ${i + 1} can only wait for earlier tasks.`;
  }
}

/** Plan complete waves; a task never shares a wave with anything it depends on. */
export function previewPlan(plan: FleetPlan, slots: number) {
  const error = planProblem(plan, slots);
  if (error) throw new Error(error);
  const finished = new Set<number>();
  const waves: number[][] = [];
  while (finished.size < plan.tasks.length) {
    const ready = plan.tasks.flatMap((task, index) =>
      !finished.has(index + 1) && task.after.every(n => finished.has(n)) ? [index + 1] : []);
    if (!ready.length) throw new Error('Check the task order.');
    const wave = ready.slice(0, plan.parallel);
    waves.push(wave);
    for (const number of wave) finished.add(number);
  }
  const count = plan.tasks.length;
  const budget = `${count} Git copies · ${count * plan.turns} turns · ${count * plan.minutes} minutes across all tasks`;
  const limits = `Up to ${plan.parallel} at once. Each gets ${plan.turns} ${plan.turns === 1 ? 'turn' : 'turns'} and ${plan.minutes} minutes.`;
  // Do not include the machine's folder name in a copied outline.
  const text = [plan.goal, budget, limits, ...waves.flatMap((wave, index) => ['Step ' + (index + 1), ...wave.map(n => {
    const { name, scope, after } = plan.tasks[n - 1];
    return `${n}. ${name} [${scope}]` + (after.length ? ' after ' + after.join(', ') : '');
  })])].join('\n');
  return { waves, budget, limits, text };
}
