import type { ProviderKind, WorkspaceChange } from './shared';

/**
 * planning: the lead is drafting. plan-review: waiting for one exact approval. interrupted: Orbit closed mid-run.
 * ready: a candidate branch exists and nothing has touched the owner's branch. applied: the owner approved it on the PC.
 */
export const leadPhases = ['planning', 'plan-review', 'running', 'interrupted', 'ready', 'failed', 'stopped', 'applied'] as const;
export type LeadPhase = (typeof leadPhases)[number];
export const leadTaskStates = ['waiting', 'running', 'reviewing', 'done', 'unchanged', 'failed', 'skipped'] as const;
export type LeadTaskState = (typeof leadTaskStates)[number];
export const leadActors = ['owner', 'phone', 'lead', 'orbit'] as const;
export type LeadActor = (typeof leadActors)[number];

export const leadDecisions = ['goal-set', 'plan-drafted', 'plan-changes', 'plan-approved', 'plan-declined', 'worker-started', 'worker-failed',
  'worker-retry', 'result-accepted', 'result-rejected', 'result-unreviewed', 'conflict', 'edit-approved', 'question-answered',
  'task-skipped', 'interrupted', 'continued', 'stopped', 'budget-stop', 'candidate-ready', 'run-failed', 'applied',
  'autonomy-off'] as const;
export type LeadDecisionKind = (typeof leadDecisions)[number];

/** Every decision in a run, whoever made it. The detail is the reason or the affected files, never a credential or prompt. */
export interface LeadDecision { seq: number; at: number; by: LeadActor; kind: LeadDecisionKind; task?: number; detail?: string }

export interface LeadTaskView {
  number: number;
  name: string;
  scope: string;
  after: number[];
  state: LeadTaskState;
  attempt: number;
  note?: string;
  paths?: string[];
  /** The Fleet task doing this work now, if any. */
  taskId?: string;
}

export interface LeadRunView {
  id: string;
  phase: LeadPhase;
  goal: string;
  folder: string;
  /** The exact commit the plan was reviewed against. Every result starts here. */
  commit: string;
  provider: ProviderKind;
  model: string;
  capMicros: number;
  spentMicros: number;
  parallel: number;
  turns: number;
  minutes: number;
  tasks: LeadTaskView[];
  /** Identifies one exact plan. An approval for any other revision is refused. */
  revision?: string;
  /** This run was started in Full autonomy and it is still on. */
  full: boolean;
  branch?: string;
  candidate?: string;
  problem?: string;
  log: LeadDecision[];
  createdAt: number;
}

export interface LeadStatus { full: boolean; run?: LeadRunView }

export interface LeadStartInput { goal: string; folder: string; provider: ProviderKind; model: string; capUsd: number }

/** What the owner sees before the final apply. The id works once and expires. */
export interface LeadApplyReview {
  id: string;
  branch: string;
  from: string;
  to: string;
  /** The owner's branch gained commits after the plan was reviewed. */
  moved: boolean;
  files: { path: string; change?: WorkspaceChange }[];
  expires: number;
}

export const leadLimits = { turns: 20, minutes: 30, parallel: 2, log: 300, note: 1000, reviewMs: 5 * 60_000 } as const;

export const leadActive = (phase: LeadPhase) => phase === 'planning' || phase === 'plan-review' || phase === 'running' || phase === 'interrupted';
