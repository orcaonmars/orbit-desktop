import type { Thread } from './shared';

/** What a longer piece of work is for. Accepting a plan sets it, and finishing the work drops it. */
export interface TaskGoal {
  text: string;
  /** Time worked on it so far, without waits for the owner. */
  ms: number;
}
export const goalLength = 200;

export const validGoal = (value: unknown): value is TaskGoal => {
  const { text, ms } = (value ?? {}) as Partial<TaskGoal>;
  return typeof text === 'string' && text.trim() !== '' && text.length <= goalLength && typeof ms === 'number' && Number.isFinite(ms) && ms >= 0;
};

/** Working, waiting for the owner's answer, or held: stopped, failed, or at a limit that needs a new go-ahead. */
export function goalState(thread: Pick<Thread, 'messages' | 'steps'>, running: boolean): 'working' | 'waiting' | 'paused' {
  if (running) return 'working';
  if (thread.steps?.some(step => step.status === 'pending')) return 'waiting';
  const last = thread.messages.at(-1);
  return last?.status === 'cancelled' || last?.status === 'error' || thread.messages.slice(-2).some(message => message.pausedAtLimit) ? 'paused' : 'waiting';
}

/** The work is over when the task says so, or when nothing on its checklist is left and no step waits. */
export const goalReached = (thread: Pick<Thread, 'finished' | 'todos' | 'steps'>) => Boolean(thread.finished) ||
  Boolean(thread.todos?.length) && thread.todos!.every(todo => todo.state === 'done') && !thread.steps?.some(step => step.status === 'pending' || step.status === 'running');
