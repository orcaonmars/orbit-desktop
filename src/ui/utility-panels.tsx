import { OrbitIndicator } from './visuals';
import type { ToolStep } from '../shared';

export function contextPercent(used?: number, limit?: number): number | undefined {
  if (!Number.isFinite(used) || !Number.isFinite(limit) || !limit || limit < 1 || used === undefined || used / limit <= .5) return undefined;
  return Math.max(51, Math.min(100, Math.round((used / limit) * 100)));
}

export function contextLabel(used: number, limit: number, percent: number, summarizes: boolean) {
  const counts = 'About ' + Math.round(used).toLocaleString('en-US') + ' of ' + Math.round(limit).toLocaleString('en-US') + ' tokens used (' + percent + '%).';
  return counts + (summarizes ? ' Orbit summarizes older work at 80%. Select to summarize now.' : ' Older messages may be left out.');
}

export function ContextRing({ used, limit, onSummarize }: { used?: number; limit?: number; onSummarize?: () => void }) {
  const percent = contextPercent(used, limit);
  if (percent === undefined) return null;
  const label = contextLabel(used!, limit!, percent, Boolean(onSummarize));
  const ring = <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <circle cx="8" cy="8" r="6" fill="none" stroke="var(--line)" strokeWidth="2"/>
    <circle cx="8" cy="8" r="6" fill="none" stroke={percent >= 80 ? 'var(--warning, var(--accent))' : 'var(--accent)'} strokeWidth="2" strokeLinecap="round"
      pathLength="100" strokeDasharray={percent + ' 100'} transform="rotate(-90 8 8)"/>
  </svg>;
  if (onSummarize) return <button type="button" className="context-ring icon-plain" aria-label={label} title={label} onClick={onSummarize}>{ring}</button>;
  return <span className="context-ring" role="img" tabIndex={0} aria-label={label} title={label}>{ring}</span>;
}

export function StepStatus({ state }: { state?: ToolStep['status'] }) {
  if (state === 'running') return <OrbitIndicator size={14}/>;
  const color = state === 'approved' ? ' positive' : state && ['rejected', 'failed', 'blocked', 'interrupted'].includes(state) ? ' negative' : '';
  return <span className={'step-dot' + color} aria-hidden="true"/>;
}
