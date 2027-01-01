import * as en from './locales/en';
import { dateLocale, message as uiText } from './locale';
import { rich } from './text';
import type { RelayReason, RelayReceipt, RelaySwitch } from '../relay';

export const relayWhy = {
  rate: en.relay_why_rate, credits: en.relay_why_credits, quota: en.relay_why_quota,
  outage: en.relay_why_outage, context: en.relay_why_context, auth: en.relay_why_auth,
} as const satisfies Record<RelayReason, string>;

/** Says who answers now and why, in the same words under a reply, while it is written and in Settings. */
export function RelayWhy({ from, to, reason }: { from: string; to: string; reason: RelayReason }) {
  return <>{rich(relayWhy[reason], <bdi>{to}</bdi>, <bdi>{from}</bdi>)}</>;
}

/** Nobody approved this text at the time, so it says what went along instead of what was approved. */
export function RelayNote({ receipt, live }: { receipt: RelayReceipt; live?: boolean }) {
  return receipt.auto && <><RelayWhy from={receipt.from} to={receipt.to} reason={receipt.auto}/>{!live && <><br/>
    <bdi>{receipt.model}</bdi> · <bdi>{receipt.host}</bdi> · {uiText(en.relay_auto_tokens, receipt.carried.toLocaleString())}
    {receipt.cache && ' ' + uiText(en.l10n_five_minute_cache_requested)}</>}</>;
}

export function RelayLog({ log }: { log: readonly RelaySwitch[] }) {
  if (!log.length) return <p className="muted">{uiText(en.relay_recent_none)}</p>;
  const time = new Intl.DateTimeFormat(dateLocale(), { dateStyle: 'medium', timeStyle: 'short' });
  return <ul className="relay-log">{log.map((item, index) => <li key={index}>
    <span><RelayWhy {...item}/></span><span className="muted"><time dateTime={new Date(item.at).toISOString()}>{time.format(item.at)}</time> · <bdi>{item.model}</bdi></span>
  </li>)}</ul>;
}
