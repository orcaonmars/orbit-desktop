import type { Message, RunStep, Thread, ToolStep } from '../shared';

/** The step a run is at, for the line above the message box. What it writes stays out of it. */
export function runStep(steps: readonly ToolStep[], step: ToolStep, ended?: number): RunStep {
  const at = steps.indexOf(step);
  const { text: _text, find: _find, replace: _replace, ...params } = step.params;
  let count = 1;
  while (step.name === 'read_file' && steps[at - count]?.name === 'read_file' && steps[at - count].turn === step.turn) count++;
  return { name: step.name, params, count, ended };
}

/** Below this a turn says nothing about its length. */
export const workedFrom = 10_000;

/**
 * Puts the work of a turn so far on its newest reply, or keeps it with the task while a step waits for the owner.
 * `before` is the reply that had it until now.
 */
export function countWork(thread: Thread, ms: number, before?: Message) {
  delete before?.workedMs;
  delete thread.workedMs;
  if (thread.steps?.some(step => step.status === 'pending')) { thread.workedMs = Math.round(ms); return; }
  const last = thread.messages.at(-1);
  if (last?.role !== 'assistant' || last.status === 'streaming' || ms < workedFrom) return;
  last.workedMs = Math.round(ms);
  return last;
}
