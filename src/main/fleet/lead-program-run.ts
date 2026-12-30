import { realpath } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { budgetRemainingMs, type FleetAgentChoice, type FleetTask } from '../../fleet-types';
import { nativeLanguage } from '../native-text';
import { claudeId } from './agents';
import { projectGit } from './goal-review';
import { programHandoffInstruction, readProgramHandoff } from './lead-program-handoff';
import type { AgentEnd, runAgent } from './agent-run';

export const spendNotApproved = () => nativeLanguage() === 'zh-CN' ? '本次启动未获得单独的费用授权。' : 'Separate spending approval was not granted for this start.';
export const invalidReport = () => nativeLanguage() === 'zh-CN' ? '程序未提交符合要求的任务交接报告。' : 'The program did not return a valid handoff for this task.';

/** Plan against ACP when the installed family has an adapter. Never silently swap the program or its payer after planning. */
export function leadPrograms(catalog: FleetAgentChoice[]) {
  // Duplicate IDs cannot be resolved to a single consented launch command.
  const ids = new Set<string>(), duplicates = new Set<string>();
  for (const choice of catalog) { if (ids.has(choice.id)) duplicates.add(choice.id); ids.add(choice.id); }
  const unique = catalog.filter(choice => !duplicates.has(choice.id));
  const adapter = unique.some(choice => choice.id === 'claude-acp' && choice.found);
  return unique.filter(choice => choice.found && ((!adapter && !duplicates.has('claude-acp')) || choice.id !== claudeId));
}

/** ID and label come from the approved plan. Payer comes only from the current installation catalog. */
export function installedWorker(catalog: FleetAgentChoice[], planned: NonNullable<FleetTask['agent']>) {
  return leadPrograms(catalog).find(choice => choice.id === planned.id && choice.name === planned.name);
}

/** Pin owner guidance present at launch, including notes added while the spending prompt is open. */
export const programBrief = (spec: string, task: Pick<FleetTask, 'steered' | 'guidance'>) =>
  JSON.stringify([spec, task.steered ?? [], task.guidance ?? []]);

/** Only the detached copy prepared from the approved base, not another checkout with the same content. */
export async function programCopy(task: FleetTask, data: string) {
  const g = task.group;
  if (!g?.lead || g.readOnly || !g.commit || !g.source || task.worktree || !task.workspace || !task.workspaceId || !g.scope) return;
  const parts = g.scope.split('/');
  if (parts.some(p => !p || p === '.' || p === '..' || p.includes('\\'))) return;
  const root = resolve(task.workspace, ...parts.map(() => '..'));
  const base = join(await realpath(data), 'fleet-lead-' + g.id), copy = relative(base, root).split(sep);
  if (copy.length !== 2 || !new RegExp('^task-' + g.number + '-[a-zA-Z0-9]+$').test(copy[0]) || copy[1] !== 'copy'
    || relative(root, await realpath(root)) || relative(join(root, ...parts), await realpath(task.workspace))) return;
  const git = projectGit(root, true);
  const [tip, common, branch, listed] = await Promise.all([
    git(['rev-parse', '--verify', 'HEAD^{commit}']), git(['rev-parse', '--git-common-dir']), git(['rev-parse', '--abbrev-ref', 'HEAD']),
    projectGit(g.source)(['worktree', 'list', '--porcelain', '-z']),
  ]);
  if (tip.trim() !== g.commit || branch.trim() !== 'HEAD' || relative(await realpath(resolve(root, common.trim())), await realpath(join(g.source, '.git')))) return;
  const records = listed.split('\0\0').map(block => block.split('\0'));
  if (!records.some(lines => lines.includes('detached') && lines.includes('HEAD ' + g.commit) && lines.some(line => line.startsWith('worktree ') && !relative(line.slice(9), root)))) return;
  return root;
}

/** Same brief and transport as a standalone worker; only this attempt's final turn can report completion. */
export async function runLeadProgram(run: typeof runAgent, args: Parameters<typeof runAgent>[0]): Promise<AgentEnd> {
  const { task, hooks } = args;
  const instruction = programHandoffInstruction(task.id);
  // Some programs send prose or progress forever and never end the turn. A busy stream isn't extra budget.
  const timedOut = new AbortController();
  const remaining = budgetRemainingMs(task) ?? 30 * 60_000;
  const timeout = () => nativeLanguage() === 'zh-CN' ? '程序未在时限内提交任务报告。' : 'The program did not finish its handoff before the time limit.';
  if (remaining <= 0) return { text: '', problem: timeout() };
  const timer = setTimeout(() => timedOut.abort(), remaining);
  timer.unref();
  let result: AgentEnd;
  try {
    result = await run({ ...args, signal: AbortSignal.any([args.signal, timedOut.signal]), task: { ...task, goal: task.goal + '\n\n' + instruction },
      hooks: { ...hooks, guidance: () => { const next = hooks.guidance(); return next && next + '\n\n' + instruction; },
        // Earlier responses cannot complete a later instruction.
        onGuidance: () => async () => {} } });
  } catch (error) {
    if (!timedOut.signal.aborted || args.signal.aborted) throw error;
    return { text: '', problem: timeout() };
  } finally { clearTimeout(timer); }
  if (timedOut.signal.aborted) return { text: '', problem: timeout() };
  if (result.problem) return { text: '', problem: result.problem };
  const handoff = readProgramHandoff(result.text, task.id);
  if (!handoff) return { text: '', problem: invalidReport() };
  return handoff.status === 'done' ? { text: handoff.summary } : { text: '', problem: handoff.summary };
}
