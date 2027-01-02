import type { Effort } from './preferences';
import { isLocalProvider, type ProviderKind, type WorkspaceChange } from './shared';

/**
 * planning: the lead is drafting. plan-review: waiting for one exact approval. interrupted: Pagoda closed mid-run.
 * ready: a candidate branch exists and nothing has touched the owner's branch. applied: the owner approved it on the PC.
 * Work that was undone later stays applied, with `undone`.
 */
export const leadPhases = ['planning', 'plan-review', 'running', 'interrupted', 'ready', 'failed', 'stopped', 'applied'] as const;
export type LeadPhase = (typeof leadPhases)[number];
export const leadTaskStates = ['waiting', 'asking', 'capped', 'running', 'reviewing', 'entered', 'done', 'unchanged', 'failed', 'skipped'] as const;
/** asking: two attempts failed, and the next stronger model may cost more than the task has left. The owner decides.
 * capped: the task or the run is close to its cap. The owner raises it, picks another model or leaves the task out.
 * entered: this model's version in a race is finished and waits to be compared. */
export type LeadTaskState = (typeof leadTaskStates)[number];
export const leadActors = ['owner', 'phone', 'lead', 'orbit'] as const;
export type LeadActor = (typeof leadActors)[number];

export const leadDecisions = ['goal-set', 'plan-drafted', 'plan-changes', 'plan-approved', 'plan-declined', 'worker-started', 'worker-failed',
  'worker-retry', 'result-accepted', 'result-rejected', 'result-unreviewed', 'conflict', 'edit-approved', 'question-answered',
  'task-skipped', 'interrupted', 'continued', 'stopped', 'budget-stop', 'candidate-ready', 'run-failed', 'applied',
  'autonomy-off', 'model-changed', 'model-raised', 'model-asked', 'raise-declined', 'cap-asked', 'cap-raised', 'task-stopped', 'checks-started', 'checks-passed', 'checks-failed', 'checks-off',
  'race-set', 'race-off', 'race-entered', 'race-kept', 'fix-started', 'sent-back', 'no-changes', 'undone', 'branch-pushed', 'pull-opened', 'pull-updated',
  'whole-accepted', 'whole-rejected', 'whole-unreviewed', 'steered', 'tried-again', 'updated'] as const;
export type LeadDecisionKind = (typeof leadDecisions)[number];

/** Every decision in a run, whoever made it. The detail is the reason or the affected files, never a credential or prompt. */
export interface LeadDecision { seq: number; at: number; by: LeadActor; kind: LeadDecisionKind; task?: number; detail?: string;
  /** The task moved from a model on this PC to one at a provider. */
  leaves?: true }

/** One model a run may use. Effort is the provider's own reasoning setting, where it has one. */
export interface LeadModel { provider: ProviderKind; model: string; effort?: Effort;
  /** The price the owner entered. Used only for a model whose price Pagoda doesn't know. */
  rate?: LeadPrice }
/** US dollars per million tokens. */
export interface LeadPrice { input: number; output: number }
export const leadPresets = ['cheapest', 'balanced', 'best'] as const;
export type LeadPreset = (typeof leadPresets)[number];
/** The models chosen for a project, offered again the next time. */
export interface LeadPicks extends LeadModel { models: LeadModel[]; preset: LeadPreset; maxOutputUsd?: number; localFirst?: true }
export const leadRoles = ['scout', 'build', 'test'] as const;
/** scout: reads and reports, with no tool that can change a file. */
export type LeadRole = (typeof leadRoles)[number];

/** Amounts in millionths of a dollar. `runCapMicros` is present when continuing also raises the cap for the whole run. */
export interface LeadRaise { addMicros: number; runCapMicros?: number }
/** `raise` is absent when continuing would pass the most Pagoda allows for one run. */
export interface LeadCapped { spentMicros: number; capMicros: number; raise?: LeadRaise;
  /** Replies that ended without a cost, so the task may have used more than `spentMicros`. */
  unknown?: number }

/** What a run pays for: the lead's own requests by purpose, and the workers. */
export const leadCostKinds = ['plan', 'work', 'review', 'compare', 'answer'] as const;
export type LeadCostKind = (typeof leadCostKinds)[number];
/**
 * What one model was used for. `micros` is the reported cost. `unknown` counts requests or workers whose cost never fully
 * arrived, and `unknownMicros` is what the cap holds for them. That amount is a limit, not a bill.
 */
export interface LeadCost { kind: LeadCostKind; provider: ProviderKind; model: string; effort?: Effort; count: number; micros: number; unknown: number; unknownMicros: number;
  /** The models the replies named themselves, which can differ from the one asked for. An empty name is a reply that named none. */
  served?: string[] }

/** One paid request of the lead or a worker that was sent. `task` is absent for the plan. */
export interface LeadUnfinished { kind: LeadCostKind; provider: ProviderKind; model: string; effort?: Effort; task?: number;
  /** After a restart, what all of this task's workers had already reported. It is in the run's costs too. `unknown` means that some of it, or all, never arrived. */
  paid?: { micros: number; unknown?: true };
  /** No request was cut off: the worker was between replies. Another worker for its task still costs more. */
  idle?: true }

/** Dollars already spent. Less than a cent is still not nothing. */
export const leadSpent = (micros: number) => micros > 0 && micros < 10_000 ? (Math.max(micros, 100) / 1_000_000).toFixed(4) : (micros / 1_000_000).toFixed(2);
/** The same, never rounded down: an amount that is named because more will be spent. */
export const leadSpentUp = (micros: number) => { const step = micros < 10_000 ? 100 : 10_000; return leadSpent(Math.ceil(micros / step) * step); };

export const leadCheckStates = ['waiting', 'running', 'passed', 'failed', 'timed-out', 'stopped'] as const;
/** One command. The output is its end only, and stays on this PC. */
export interface LeadCheckStep { command: string; state: (typeof leadCheckStates)[number]; ms?: number; exitCode?: number; output?: string }
/** The owner's build and test commands, run on the exact result that applying would produce. */
export interface LeadCheckView { state: 'running' | 'passed' | 'failed' | 'stopped'; at: number; branch: string; commit: string; steps: LeadCheckStep[]; problem?: string;
  /** Files this run changed that decide what the commands do, such as tests and build files. A pass is then partly the workers' own word. */
  touched?: string[] }

/**
 * One review of everything the workers made together. It is advice: it never changes files and never stops the owner.
 * asked: under way. none: nobody reviewed the whole, and `reason` says why. `cut` means that only the first part of the change was read.
 */
export const leadWholeStates = ['asked', 'passed', 'problems', 'none'] as const;
export interface LeadWholeReview { state: (typeof leadWholeStates)[number]; reason?: string; findings?: string[]; cut?: true }

/** How one worker's work ended. unreviewed: it joined the result without a usable review. entered and not-kept: a version in a race. */
export const leadOutcomes = ['accepted', 'unreviewed', 'entered', 'not-kept', 'no-changes', 'rejected', 'conflict', 'handed-over', 'failed', 'stopped', 'interrupted'] as const;
export type LeadOutcome = (typeof leadOutcomes)[number];
/** The facts about one worker that ended. Every worker that began has exactly one. */
export interface LeadAttempt {
  /** The Fleet task that did the work. */
  worker: string;
  attempt: number;
  /** The round of fixes after a review, from 1. */
  fix?: number;
  /** Position in the run's models. */
  model: number;
  at: number;
  /** The commit the worker started from. */
  base: string;
  outcome: LeadOutcome;
  /** The commit that holds this work in the result, or in a race the finished version. */
  commit?: string;
  reason?: string;
}

/** What the owner added while the work was under way. Without `task` it is for every part that isn't finished. */
export interface LeadNote { text: string; task?: number }

export interface LeadTaskView {
  number: number;
  name: string;
  scope: string;
  after: number[];
  state: LeadTaskState;
  attempt: number;
  note?: string;
  paths?: string[];
  role: LeadRole;
  /** Position in the run's models, from 0. */
  model: number;
  /** Why the lead chose this model. Absent when the owner chose it. */
  why?: string;
  /** What finished means for this task, as the worker and reviewer are told. */
  done?: string[];
  /** The model this worker moves to when its current reply ends. */
  switching?: number;
  /** The stronger model the lead asks to use. Present only while asking. */
  raise?: number;
  /** What the task has used, and what continuing would add. Present only while capped. */
  capped?: LeadCapped;
  /** In a race, the number of the first task that does this same work. The others use different models, and one version is kept. */
  race?: number;
  /** What this model's version took. `unknown` means part of its cost never arrived, `saving` that a version of this race is being chosen or added now. Present while a race waits for a choice. */
  entry?: { spentMicros: number; unknown?: true; saving?: true; ms: number; files: number; check?: LeadCheckView };
  /** The finished result is being changed because the owner asked. If that fails, the result stays as it was. */
  again?: true;
  /** Workers that ended, oldest first. */
  attempts?: LeadAttempt[];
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
  /** The lead's own model. Workers use `models`. */
  provider: ProviderKind;
  model: string;
  effort?: Effort;
  models: (LeadModel & { price?: LeadPrice })[];
  preset: LeadPreset;
  capMicros: number;
  /** The owner's own limit for each worker, inside the run's cap. */
  workerCapMicros?: number;
  /** Everything counted against the cap so far: reported costs, and what is held for unknown ones. */
  spentMicros: number;
  /** The part of `spentMicros` whose real cost is unknown. */
  unknownMicros?: number;
  /** Set aside for work that is under way, and not spent yet. */
  heldMicros?: number;
  /** Absent for a run that an older version of Pagoda saved. */
  costs?: LeadCost[];
  /** Ollama models that turned out to run on Ollama's own servers during this run. */
  passedOn?: string[];
  /** Paid work that was not finished when Pagoda closed. Sending a request again may be billed a second time, and another worker costs more. */
  unfinished?: LeadUnfinished[];
  parallel: number;
  turns: number;
  minutes: number;
  tasks: LeadTaskView[];
  /** Identifies one exact plan. An approval for any other revision is refused. */
  revision?: string;
  /** Who approved the plan that is running, and when. */
  approval?: { by: LeadActor; at: number };
  /** This run was started in Full autonomy and it is still on. */
  full: boolean;
  /** What the models were told about the goal's other projects, exactly. */
  about?: string[];
  /** The owner's guidance so far, oldest first. */
  notes?: LeadNote[];
  /** Files the owner's branch changed too, up to 50, found by the last review. The finished work can't be applied until a worker redid them. */
  clash?: string[];
  /** What a model saw in the screenshot this goal came with. Every model of the run is told this, and none gets the picture. */
  shot?: string;
  /** The run ended with parts that failed, were skipped or were never planned, and can go on from the work it has. */
  canRetry?: true;
  branch?: string;
  candidate?: string;
  /** Commands to test the combined result with. `saved` means the owner chose them, so applying needs them to pass. */
  /** `auto`: the owner allowed these commands to run by themselves before each result joins. */
  checks?: { commands: string[]; saved: boolean; auto?: true };
  /** The commands that run by themselves on each result before it joins, when the owner allowed them for this project. */
  autoChecks?: string[];
  check?: LeadCheckView;
  /** Absent when only one task changed files, because its own review already saw everything. */
  whole?: LeadWholeReview;
  problem?: string;
  /** Pagoda knows exactly what it applied, so the owner can undo it. */
  canUndo?: true;
  /** The commit on the owner's branch that took the applied work out again. */
  undone?: string;
  /** The GitHub issue the goal came from. */
  issue?: LeadIssueRow & { repo: string };
  /** What the owner published. `url` is absent when the branch is on GitHub and its pull request isn't open yet. */
  pull?: LeadPull;
  log: LeadDecision[];
  createdAt: number;
}

/** Totals for one model at one kind of task on this PC. `wins` counts the races where its version was kept, `unknown` the times its cost never fully arrived. */
export interface LeadScore extends LeadModel { role: LeadRole; accepted: number; failed: number; wins: number; races: number; spentMicros: number; ms: number; unknown?: number }

/** One project of a goal that spans several. The fields after `part` are about its run, and absent until it starts. */
export interface LeadProjectView { number: number; folder: string; part?: string;
  phase?: LeadPhase; undone?: true; branch?: string; problem?: string; spentMicros?: number;
  /** Its run is the one on view, and the only one that can be working. */
  current?: true }
/** One cap covers all projects. `spentMicros` includes runs that were started again. */
export interface LeadSetView { goal: string; capMicros: number; spentMicros: number; projects: LeadProjectView[] }

export interface LeadStatus { full: boolean; run?: LeadRunView; set?: LeadSetView; picks?: Record<string, LeadPicks>; scores?: LeadScore[] }

export interface LeadIssueRow { number: number; title: string }
/** An issue as a goal the owner can still change. `cut` means that only its first part fits. */
export interface LeadIssue extends LeadIssueRow { repo: string; goal: string; cut?: true }
/** `commit` is the finished result that is on GitHub, in `branch` of the repository `head`. */
export interface LeadPull { repo: string; head: string; branch: string; commit: string; url?: string }

/** What the owner sees before a finished branch is pushed. The id works once and expires. */
export interface LeadPullReview {
  id: string;
  /** Where the pull request goes, as owner/name, and who can read it. */
  repo: string;
  visibility: 'public' | 'private' | 'internal';
  /** The project's own copy of that repository, when the branch is pushed there. */
  fork?: string;
  base: string;
  branch: string;
  commit: string;
  files: { path: string; change?: WorkspaceChange }[];
  /** Files that only earlier commits touched. Their older text is published too. */
  earlier: string[];
  /** Files whose names are typical for keys and passwords. */
  secrets: string[];
  /** The owner's own commits that aren't on GitHub yet and would go along. */
  own: { commit: string; subject: string }[];
  commits: number;
  /** Names and email addresses in these commits. */
  authors: string[];
  title: string;
  body: string;
  /** An open pull request for this branch. It gets the new commits, and its text stays. */
  update?: string;
  tested: LeadApplyReview['tested'];
  expires: number;
}

export interface LeadStartInput extends LeadModel { goal: string; folder: string; capUsd: number;
  /** What this project does for the goal. Only with `others`. */
  part?: string;
  /** More projects for the same goal. Nothing starts there until the owner starts it. */
  others?: { folder: string; part?: string }[];
  /** The number of the issue that was read last for this folder. */
  issue?: number;
  /** The most one worker may use before Pagoda asks. Without it, workers share the run's cap. */
  workerCapUsd?: number;
  /** Models the workers may use. Empty means the lead's own model. */
  models?: LeadModel[]; preset?: LeadPreset;
  /** Prefer the listed models on this PC for scouting, tests and documentation. */
  localFirst?: boolean;
  /** The most a worker's model may cost per million output tokens. */
  maxOutputUsd?: number }

/** Start one more project of the goal. `capUsd` is a new cap for all projects together. */
export interface LeadNextInput { project: number; part?: string; capUsd?: number;
  /** A project whose run failed or was stopped starts again. This is that run, from the closing question. */
  clear?: string }

/** One model's version of a raced task, with everything it changed. */
export interface LeadRaceEntry { task: number; files: { path: string; change?: WorkspaceChange }[] }

/** What clearing a finished run deletes and keeps. Only copies that hold changed files are listed. */
export interface LeadClosing {
  run: string;
  /** `files` is absent when the work couldn't be read. A finished race version has no folder any more, only its commit. */
  copies: { task: number; name: string; state: LeadTaskState; root?: string; commit?: string; model?: string; files?: string[]; more?: number;
    /** The project, when the goal spans several. */
    folder?: string }[];
  /** The branch with the accepted work. It stays. */
  branch?: string;
  /** The branches of the goal's other projects. They stay too. */
  others?: { folder: string; branch: string }[];
}

/** A task the owner should look at before applying: it has no finished work in the result, or a task it built on changed later. */
export interface LeadOpenTask { task: number; name: string; state: LeadTaskState; outdatedBy?: number }

/** What the owner sees before the final apply. The id works once and expires. */
export interface LeadApplyReview {
  id: string;
  branch: string;
  from: string;
  to: string;
  /** The owner's branch gained commits after the plan was reviewed. */
  moved: boolean;
  files: { path: string; change?: WorkspaceChange }[];
  /** needed: this project has checks, and they have not passed on this exact result. off: it has none. */
  tested: 'passed' | 'needed' | 'off';
  /** Files this run changed that the owner's checks rely on. Empty when none were found, or there are no checks. */
  touched: string[];
  /** Empty when every task of the plan is in this result. */
  open: LeadOpenTask[];
  whole?: LeadWholeReview;
  expires: number;
}

/** What the owner sees before applied work is taken out again. The id works once and expires. */
export interface LeadUndoReview {
  id: string;
  branch: string;
  from: string;
  /** The new commit that undoes the work. It isn't on the branch yet. */
  to: string;
  files: { path: string; change?: WorkspaceChange }[];
  /** Applied files that later commits touched too. Their other changes stay. */
  later: string[];
  expires: number;
}

/** The most a price may be, in US dollars per million tokens. */
export const maxLeadRate = 10_000;
export const validRate = (rate?: LeadPrice) => Boolean(rate && [rate.input, rate.output].every(item => Number.isFinite(item) && item >= 0 && item <= maxLeadRate));

export const leadLimits = { turns: 20, minutes: 30, parallel: 3, log: 300, note: 1000, reviewMs: 5 * 60_000, models: 6, picks: 20, why: 160, capAsk: 0.85,
  served: 5, tasks: 12, racers: 3, fixes: 2, findings: 5, attempts: 20, sendBack: 1000, comment: 500, steer: 500, steerAll: 3000, scores: 60, scoreFrom: 3, done: 3, doneLength: 200, checks: 8, checkMs: 20 * 60_000, checkOutput: 4000, pullTitle: 256, pullBody: 20_000, projects: 4, part: 500, shot: 1500 } as const;

export const leadActive = (phase: LeadPhase) => phase === 'planning' || phase === 'plan-review' || phase === 'running' || phase === 'interrupted';

/** Whether Ollama passed this model on to its own servers during the run, so it isn't free after all and nobody knows its price. */
export const leadPassedOn = (run: Pick<LeadRunView, 'costs' | 'passedOn'>, use: LeadModel) => isLocalProvider(use.provider)
  && Boolean((use.provider === 'ollama' && run.passedOn?.includes(use.model)) || run.costs?.some(item => item.unknown && item.provider === use.provider && item.model === use.model));

/** Part of the cost is unknown, and no amount is held for it. The spent total alone would look complete. */
export const leadCostOpen = (run: Pick<LeadRunView, 'costs' | 'passedOn'>) => Boolean(run.passedOn?.length || run.costs?.some(item => item.unknown && !item.unknownMicros));

/** Whether anything in this run can cost money. */
export const leadPaid = (run: Pick<LeadRunView, 'provider' | 'models' | 'costs' | 'passedOn'>) => !isLocalProvider(run.provider) || run.models.some(item => !isLocalProvider(item.provider))
  // Ollama can pass a model on to its own servers.
  || Boolean(run.passedOn?.length || run.costs?.some(item => item.unknown));

/**
 * A rough cost range for one worker in millionths of a dollar: from a few short replies to every allowed turn with a full context.
 * Undefined when the price is unknown. It is a guide. The spending cap is what holds.
 */
export function leadEstimate({ provider, price }: LeadModel & { price?: LeadPrice }, turns: number): [low: number, high: number] | undefined {
  if (isLocalProvider(provider)) return [0, 0];
  if (!price) return;
  const cost = (replies: number, input: number, output: number) => Math.ceil(replies * (input * price.input + output * price.output));
  return [cost(Math.min(3, turns), 6_000, 800), cost(turns, 24_000, 2_000)];
}
