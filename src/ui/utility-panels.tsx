import * as en from './locales/en';
import { message as uiText } from './locale';
import { shortCount } from './short-count';
import { OrbitIndicator } from './visuals';
import type { ToolStep } from '../shared';

export function contextPercent(used?: number, limit?: number): number | undefined {
  if (!Number.isFinite(used) || !Number.isFinite(limit) || !limit || limit < 1 || !used || used < 0) return undefined;
  return Math.max(1, Math.min(100, Math.round((used / limit) * 100)));
}

/** Nothing to look at until half is used. The last fifth is a warning, and the last tenth asks what to do. */
export const contextNearlyFull = 90;

/** How full the model's context is. It never moves or takes the accent, since it is not progress. */
export function ContextRing({ used, limit, onSummarize }: { used?: number; limit?: number; onSummarize?: () => void }) {
  const percent = contextPercent(used, limit);
  if (percent === undefined || percent < 50) return null;
  const label = uiText(en.context_used, percent), amount = uiText(en.context_amount, shortCount(used!), shortCount(limit!));
  const tone = percent >= contextNearlyFull ? ' negative' : percent >= 80 ? ' warning' : '';
  const inside = <><svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <circle cx="8" cy="8" r="6" fill="none" stroke="var(--line)" strokeWidth="2"/>
    <circle cx="8" cy="8" r="6" fill="none" stroke={tone ? 'currentColor' : 'var(--field-line)'} strokeWidth="2" strokeLinecap="round"
      pathLength="100" strokeDasharray={percent + ' 100'} transform="rotate(-90 8 8)"/>
  </svg><span aria-hidden="true">{percent}%</span></>;
  if (onSummarize) return <button type="button" className={'context-ring' + tone} aria-label={label} title={uiText(en.context_summarize, amount)} onClick={onSummarize}>{inside}</button>;
  return <span className={'context-ring' + tone} role="img" tabIndex={0} aria-label={label} title={amount}>{inside}</span>;
}

/** Above the message box when little room is left. Pagoda does nothing by itself here. */
export function ContextFull({ loaded, summarize, apart }: {
  /** Set when a local server loaded less than the next message needs, so it would drop the start of the chat. */
  loaded?: number; summarize: () => void; apart?: () => void;
}) {
  return <div className="edit-offer" role="status"><p>{loaded ? uiText(en.context_cut, shortCount(loaded)) : uiText(en.context_full)}</p><div>
    <button type="button" className="secondary" onClick={summarize}>{uiText(en.context_full_summarize)}</button>
    {apart && <button type="button" className="secondary" onClick={apart}>{uiText(en.context_full_apart)}</button>}
  </div></div>;
}

export function StepStatus({ state, quiet }: { state?: ToolStep['status']; quiet?: boolean }) {
  if (state === 'running') return <OrbitIndicator size={14}/>;
  const color = quiet ? '' : state === 'approved' ? ' positive' : state && ['rejected', 'failed', 'blocked', 'interrupted'].includes(state) ? ' negative' : '';
  return <span className={'step-dot' + color} aria-hidden="true"/>;
}
