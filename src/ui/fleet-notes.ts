import { currentName } from '../old-name';
import * as en from './locales/en';
import { message as uiText, translatedIssue } from './locale';

/** 12,400 as 12.4K. */
export const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

const FLEET_NOTES = [
  en.l10n_paused_by_the_owner, en.l10n_stopped_by_the_owner_saved_progress_is_kept, en.l10n_orbit_closed_while_this_task_was_running_resume,
  en.flow_copy_32, en.l10n_orbit_could_not_save_the_checkpoint_the_step_did, en.l10n_running_the_approved_step,
  en.l10n_the_goal_is_complete, en.l10n_this_key_is_rate_limited_trying_another_key, en.l10n_the_model_reported_the_goal_as_complete,
  en.l10n_the_last_three_replies_repeat_each_other, en.l10n_the_last_two_replies_do_not_mention_the_goal,
  en.l10n_the_provider_rejected_this_key_check_it_then_cho, en.l10n_this_key_is_out_of_credit_add_credit_with_the_pr,
  en.l10n_the_task_didn_t_finish, en.fleet_spend_cap_reached, en.fleet_spend_unpriced, en.fleet_agent_finished,
] as const;
const AGENT_NOTES = [en.fleet_agent_error_crash, en.fleet_agent_error_start, en.fleet_agent_error_size, en.fleet_agent_error_read, en.fleet_agent_error_sign_in, en.fleet_agent_error_version,
  en.fleet_agent_error_old, en.fleet_agent_error_mode, en.fleet_agent_error_failed] as const;
/** Why an agent ended, with its own name in the sentence. */
export const localAgentNote = (text: string, name: string) => {
  const found = AGENT_NOTES.find(value => value.replaceAll('{0}', () => name) === text);
  return found ? uiText(found, name) : text;
};
/** Fleet writes these notes in English. Only whole sentences Pagoda wrote are translated; anything else stays verbatim. */
export function localFleetNote(text: string): string {
  const now = currentName(text), fixed = FLEET_NOTES.find(value => value === now);
  if (fixed) return uiText(fixed);
  const stalled = /^No reply for (\d+) seconds\. Retrying with the checkpoint\.$/.exec(text);
  if (stalled) return uiText(en.l10n_no_response_for_0_seconds_retrying_with_the_chec, stalled[1]);
  const resting = /^All keys are resting\. The next one is free in (\d+) seconds\.$/.exec(text);
  if (resting) return uiText(en.l10n_all_keys_are_resting_the_next_one_is_free_in_0_s, resting[1]);
  const link = /^(?:Orbit|Pagoda) stopped at a link that leads out of this task’s copy: (.+)$/su.exec(text);
  if (link) return uiText(en.fleet_link_outside, link[1]);
  return translatedIssue(text);
}
