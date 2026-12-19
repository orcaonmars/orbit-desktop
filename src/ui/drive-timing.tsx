import * as en from './locales/en';
import { message as uiText } from './locale';
import type { DriveTiming } from '../drive-types';

const phases: Record<keyof DriveTiming['stages'], string> = {
  observation: 'Read the window', planning: 'Plan (including any model wait)', display: 'Show the proposal',
  approval: 'Local approval', execution: 'Native action', settle: 'Settle after input',
};
const timeText = (milliseconds: number) => milliseconds >= 1000 ? (milliseconds / 1000).toFixed(1) + ' s'
  : Math.round(milliseconds) + ' ms';

export function DriveTimingPanel({ timing }: { timing: DriveTiming }) {
  return <details className="quick-settings">
    <summary>{uiText(en.last_session_timing)}{timeText(timing.total)}</summary>
    <p className="muted">{timing.completed} {timing.completed === 1 ? uiText(en.step_3e64cc) : uiText(en.steps)}{uiText(en.completed_includes_pauses_in_the_total_timings_stay_in)}</p>
    <dl className="form-grid" aria-label={uiText(en.last_session_phases)}>
      {Object.entries(phases).map(([key, label]) => {
        const time = timing.stages[key as keyof typeof phases];
        return <div key={key}><dt>{label}</dt><dd>{time > 0 ? timeText(time) : uiText(en.not_measured)}</dd></div>;
      })}
    </dl>
  </details>;
}
