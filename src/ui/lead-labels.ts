import * as en from './locales/en';
import { leadSpent } from '../fleet-lead';
import type { LeadCheckStep, LeadCostKind, LeadDecision, LeadDecisionKind, LeadOutcome, LeadPhase, LeadPreset, LeadRole, LeadRunView, LeadTaskState } from '../fleet-lead';
import type { Effort } from '../preferences';

export const phases = {
  planning: en.fleet_lead_planning, 'plan-review': en.fleet_lead_plan_review, running: en.fleet_lead_running, interrupted: en.fleet_lead_interrupted,
  ready: en.fleet_lead_ready, failed: en.fleet_lead_failed, stopped: en.fleet_lead_stopped, applied: en.fleet_lead_applied,
} as const satisfies Record<LeadPhase, string>;

/** A run that has a problem while it waits was paused by Pagoda, not by closing. */
export const phaseText = (run: LeadRunView) => run.undone ? en.fleet_lead_undone : run.phase === 'interrupted' && run.problem ? en.fleet_lead_paused : phases[run.phase];

export const taskStates = {
  waiting: en.fleet_lead_task_waiting, asking: en.fleet_lead_task_asking, capped: en.fleet_lead_task_capped, running: en.fleet_lead_task_running, reviewing: en.fleet_lead_task_reviewing, entered: en.fleet_lead_task_entered, done: en.fleet_lead_task_done,
  unchanged: en.fleet_lead_task_unchanged, failed: en.fleet_lead_task_failed, skipped: en.fleet_lead_task_skipped,
} as const satisfies Record<LeadTaskState, string>;

export const outcomes = {
  accepted: en.fleet_lead_scores_accepted, unreviewed: en.fleet_lead_outcome_unreviewed, entered: en.fleet_lead_outcome_entered, 'not-kept': en.fleet_lead_outcome_not_kept, 'no-changes': en.fleet_lead_outcome_no_changes,
  rejected: en.fleet_lead_outcome_rejected, conflict: en.fleet_lead_outcome_conflict, 'handed-over': en.fleet_lead_outcome_handed_over, failed: en.fleet_lead_outcome_failed, stopped: en.fleet_lead_outcome_stopped, interrupted: en.fleet_lead_outcome_interrupted,
} as const satisfies Record<LeadOutcome, string>;

export const actors = {
  owner: en.fleet_lead_by_owner, phone: en.fleet_lead_by_phone, lead: en.fleet_lead_by_lead, orbit: en.fleet_lead_by_orbit,
} as const satisfies Record<LeadDecision['by'], string>;

export const decisions = {
  'goal-set': en.fleet_lead_log_goal_set, 'plan-drafted': en.fleet_lead_log_plan_drafted, 'plan-changes': en.fleet_lead_log_plan_changes,
  'plan-approved': en.fleet_lead_log_plan_approved, 'plan-declined': en.fleet_lead_log_plan_declined, 'worker-started': en.fleet_lead_log_worker_started,
  'worker-failed': en.fleet_lead_log_worker_failed, 'worker-retry': en.fleet_lead_log_worker_retry, 'result-accepted': en.fleet_lead_log_result_accepted,
  'result-rejected': en.fleet_lead_log_result_rejected, 'result-unreviewed': en.fleet_lead_log_result_unreviewed, conflict: en.fleet_lead_log_conflict,
  'edit-approved': en.fleet_lead_log_edit_approved, 'question-answered': en.fleet_lead_log_question_answered, 'task-skipped': en.fleet_lead_log_task_skipped,
  interrupted: en.fleet_lead_log_interrupted, continued: en.fleet_lead_log_continued, stopped: en.fleet_lead_log_stopped,
  'budget-stop': en.fleet_lead_log_budget_stop, 'candidate-ready': en.fleet_lead_log_candidate_ready, 'run-failed': en.fleet_lead_log_run_failed,
  applied: en.fleet_lead_log_applied, 'autonomy-off': en.fleet_lead_log_autonomy_off, 'model-changed': en.fleet_lead_log_model_changed,
  'model-raised': en.fleet_lead_log_model_raised, 'model-asked': en.fleet_lead_log_model_asked, 'raise-declined': en.fleet_lead_log_raise_declined,
  'cap-asked': en.fleet_lead_log_cap_asked, 'cap-raised': en.fleet_lead_log_cap_raised, 'task-stopped': en.fleet_lead_log_task_stopped,
  'checks-started': en.fleet_lead_log_checks_started, 'checks-passed': en.fleet_lead_log_checks_passed, 'checks-failed': en.fleet_lead_log_checks_failed, 'checks-off': en.fleet_lead_log_checks_off,
  'race-set': en.fleet_lead_log_race_set, 'race-off': en.fleet_lead_log_race_off, 'race-entered': en.fleet_lead_log_race_entered, 'race-kept': en.fleet_lead_log_race_kept,
  'fix-started': en.fleet_lead_log_fix_started, 'sent-back': en.fleet_lead_log_sent_back, 'no-changes': en.fleet_lead_log_no_changes, undone: en.fleet_lead_log_undone,
  'branch-pushed': en.fleet_lead_log_branch_pushed, 'pull-opened': en.fleet_lead_log_pull_opened, 'pull-updated': en.fleet_lead_log_pull_updated,
  'whole-accepted': en.fleet_lead_log_whole_accepted, 'whole-rejected': en.fleet_lead_log_whole_rejected, 'whole-unreviewed': en.fleet_lead_log_whole_unreviewed,
  steered: en.fleet_lead_log_steered, 'tried-again': en.fleet_lead_log_tried_again, updated: en.fleet_lead_log_updated,
} as const satisfies Record<LeadDecisionKind, string>;

export const checkStates = {
  waiting: en.fleet_lead_check_waiting, running: en.fleet_lead_check_running, passed: en.fleet_lead_check_passed, failed: en.fleet_lead_check_failed,
  'timed-out': en.fleet_lead_check_timed_out, stopped: en.fleet_lead_check_stopped,
} as const satisfies Record<LeadCheckStep['state'], string>;
export const roles = { scout: en.fleet_lead_role_scout, build: en.fleet_lead_role_build, test: en.fleet_lead_role_test } as const satisfies Record<LeadRole, string>;
export const presetNames = { cheapest: en.fleet_lead_preset_cheapest, balanced: en.fleet_lead_preset_balanced, best: en.fleet_lead_preset_best } as const satisfies Record<LeadPreset, string>;
export const effortNames = { low: en.reasoning_low, medium: en.reasoning_medium, high: en.reasoning_high } as const satisfies Record<Effort, string>;

export const usd = (micros: number) => (micros / 1_000_000).toFixed(2);
export const spent = leadSpent;
export const costKinds = { plan: en.fleet_lead_cost_plan, work: en.fleet_lead_cost_work, review: en.fleet_lead_cost_review, compare: en.fleet_lead_cost_compare, answer: en.fleet_lead_cost_answer } as const satisfies Record<LeadCostKind, string>;
