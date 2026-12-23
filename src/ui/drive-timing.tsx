import * as en from './locales/en';
import { message as uiText } from './locale';
import { AdvancedGroup } from './advanced';
import type { DriveTiming } from '../drive-types';

const phases = {
  observation: en.l10n_read_the_window, planning: en.l10n_plan_including_any_model_wait, display: en.l10n_show_the_proposal,
  approval: en.l10n_local_approval, execution: en.l10n_native_action, settle: en.l10n_settle_after_input,
} as const satisfies Record<keyof DriveTiming['stages'], string>;
const timeText = (milliseconds: number) => milliseconds >= 1000 ? (milliseconds / 1000).toFixed(1) + ' s'
  : Math.round(milliseconds) + ' ms';

export function DriveTimingPanel({ timing }: { timing: DriveTiming }) {
  return <AdvancedGroup title={<>{uiText(en.last_session_timing)}{timeText(timing.total)}</>}>
    <p className="muted">{timing.completed} {timing.completed === 1 ? uiText(en.step_3e64cc) : uiText(en.steps)}{uiText(en.completed_includes_pauses_in_the_total_timings_stay_in)}</p>
    <dl className="form-grid" aria-label={uiText(en.last_session_phases)}>
      {Object.entries(phases).map(([key, label]) => {
        const time = timing.stages[key as keyof typeof phases];
        return <div key={key}><dt>{uiText(label)}</dt><dd>{time > 0 ? timeText(time) : uiText(en.not_measured)}</dd></div>;
      })}
    </dl>
  </AdvancedGroup>;
}
