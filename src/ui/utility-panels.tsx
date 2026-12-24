import * as en from './locales/en';
import { message as uiText } from './locale';
import { OrbitIndicator } from './visuals';
import type { ToolStep } from '../shared';

export function contextPercent(used?: number, limit?: number): number | undefined {
  if (!Number.isFinite(used) || !Number.isFinite(limit) || !limit || limit < 1 || !used || used < 0) return undefined;
  const percent = Math.max(1, Math.min(100, Math.round((used / limit) * 100)));
  // The color changes at half, so the number must not say 50 on one side and look like more than half on the other.
  return used / limit > .5 ? Math.max(51, percent) : percent;
}

export function contextLabel(used: number, limit: number, percent: number, summarizes: boolean) {
  return uiText(summarizes ? en.review_copy_35
    : en.review_copy_36,
  Math.round(used).toLocaleString('en-US'), Math.round(limit).toLocaleString('en-US'), percent);
}

/** How full the model's context is: quiet up to half, then in the accent, then a warning. */
export function ContextRing({ used, limit, onSummarize }: { used?: number; limit?: number; onSummarize?: () => void }) {
  const percent = contextPercent(used, limit);
  if (percent === undefined) return null;
  const quiet = percent <= 50, label = uiText(en.context_used, percent);
  const detail = quiet ? label : contextLabel(used!, limit!, percent, Boolean(onSummarize));
  const ring = <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <circle cx="8" cy="8" r="6" fill="none" stroke="var(--line)" strokeWidth="2"/>
    <circle cx="8" cy="8" r="6" fill="none" stroke={percent >= 80 ? 'var(--warning)' : quiet ? 'var(--field-line)' : 'var(--accent)'} strokeWidth="2" strokeLinecap="round"
      pathLength="100" strokeDasharray={percent + ' 100'} transform="rotate(-90 8 8)"/>
  </svg>;
  if (onSummarize && !quiet) return <button type="button" className="context-ring icon-plain" aria-label={label} title={detail} onClick={onSummarize}>{ring}</button>;
  return <span className="context-ring" role="img" tabIndex={0} aria-label={label} title={detail}>{ring}</span>;
}

export function StepStatus({ state }: { state?: ToolStep['status'] }) {
  if (state === 'running') return <OrbitIndicator size={14}/>;
  const color = state === 'approved' ? ' positive' : state && ['rejected', 'failed', 'blocked', 'interrupted'].includes(state) ? ' negative' : '';
  return <span className={'step-dot' + color} aria-hidden="true"/>;
}
