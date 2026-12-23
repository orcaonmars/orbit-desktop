import { useSyncExternalStore } from 'react';
import { subscribeLocale, localeVersion } from './locale';
import * as en from './locales/en';
import { message as uiText } from './locale';
import { memo } from 'react';
import type { Message, ReplyUsage } from '../shared';

const valid = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const tokens = (n?: number) => valid(n) && Number.isSafeInteger(n) && n <= 1_000_000_000 ? n : undefined;
const cost = (n?: number) => valid(n) && n <= 1_000_000 ? n : undefined;
const quantity = (n: number) => n.toLocaleString('en-US');
const amount = (n: number) => n > 0 && n < .000001 ? '<0.000001' : n.toLocaleString('en-US', { maximumFractionDigits: 6 });

function label(usage: ReplyUsage, missing = uiText(en.label_usage_not_reported)) {
  const values: string[] = [];
  if (usage.total !== undefined) values.push(uiText(en.label_0_tokens, quantity(usage.total)));
  if (usage.input !== undefined) values.push(uiText(en.label_0_in, quantity(usage.input)));
  if (usage.cached) values.push(uiText(en.label_0_cached, quantity(usage.cached)));
  if (usage.output !== undefined) values.push(uiText(en.label_0_out, quantity(usage.output)));
  if (usage.estimatedUsd !== undefined) values.push(usage.estimatedUsd > 0 && usage.estimatedUsd < .000001
    ? uiText(en.label_est_under_us_0_000001) : uiText(en.label_est_us_0, amount(usage.estimatedUsd)));
  if (usage.credits !== undefined) values.push(uiText(en.label_0_credits, amount(usage.credits)));
  if (usage.costUnknown) values.push(uiText(en.fleet_lead_cost_unknown));
  if (usage.savedUsd) values.push(uiText(en.label_cache_saved_us_0, amount(usage.savedUsd)));
  return values.join(' · ') || missing;
}

/** The selected path only. Never add the context ring, retries on another branch or a summary twice. */
export function usageSummary(messages: readonly Message[]) {
  const rows: { model: string; provider?: string; usage: ReplyUsage }[] = [];
  const totals: ReplyUsage = {};
  let priced = 0, counted = 0, completed = 0, unfinished = 0;
  for (let index = messages.length - 1; index >= 0; index--) {
    const item = messages[index];
    // Stopped or failed on a hosted service: no receipt, so its cost is unknown rather than nothing.
    if (item.role === 'assistant' && (item.status === 'error' || item.status === 'cancelled') && item.usage?.costUnknown === true) {
      unfinished++;
      totals.costUnknown = true;
    }
    if (item.role !== 'assistant' || item.status !== 'done' || item.notice ||
      (item.usage === undefined && item.usedTokens === undefined)) continue;
    const raw = item.usage;
    const usage: ReplyUsage = { total: tokens(raw?.total) ?? tokens(item.usedTokens), input: tokens(raw?.input),
      output: tokens(raw?.output), cached: tokens(raw?.cached), credits: cost(raw?.credits), estimatedUsd: cost(raw?.estimatedUsd),
      savedUsd: cost(raw?.savedUsd), ...(raw?.costUnknown === true ? { costUnknown: true } : {}) };
    if (usage.costUnknown) totals.costUnknown = true;
    if (usage.total !== undefined) { counted++; totals.total = (totals.total ?? 0) + usage.total; }
    if (usage.credits !== undefined) { priced++; totals.credits = (totals.credits ?? 0) + usage.credits; }
    else if (usage.estimatedUsd !== undefined) { priced++; totals.estimatedUsd = (totals.estimatedUsd ?? 0) + usage.estimatedUsd; }
    if (usage.savedUsd) totals.savedUsd = (totals.savedUsd ?? 0) + usage.savedUsd;
    completed++;
    const provider = typeof item.provider === 'string' && item.provider.trim() ? item.provider.trim().slice(0, 80) : undefined;
    if (rows.length < 30) rows.push({ model: typeof item.model === 'string' && item.model || uiText(en.reply), provider, usage });
  }
  return { rows, totals, priced, counted, completed, unfinished };
}

export const ChatUsage = memo(function ChatUsage({ messages }: { messages: readonly Message[] }) {
  useSyncExternalStore(subscribeLocale, localeVersion, localeVersion);
  const { rows, totals, priced, counted, completed, unfinished } = usageSummary(messages);
  // Nothing counted and nothing priced (a local model that reports no usage): no panel to open.
  if (!unfinished && !rows.length || (!counted && !priced && !totals.savedUsd && !totals.costUnknown)) return null;
  return <details className="chat-usage">
    <summary>{uiText(en.usage)}{label(totals, uiText(en.label_no_totals_reported))}</summary>
    {completed > 0 && <p>{uiText(en.current_branch_completed_replies_only_token_totals_for_of, counted, completed, priced, completed)}</p>}
    {unfinished > 0 && <p>{uiText(en.usage_unfinished)}</p>}
    <p>{uiText(en.credits_come_from_the_provider_dollar_estimates_use_standard)}</p>
    <ol reversed start={completed} tabIndex={0} aria-label={uiText(en.usage)}>{rows.map(({ model, provider, usage }, index) =>
      <li key={completed - index}><strong>{model}</strong>{provider && <small>{provider} ·</small>}<span>{label(usage)}</span></li>)}</ol>
    {completed > rows.length && <p>{uiText(en.showing_the_latest_30_replies_totals_include_all_reports)}</p>}
  </details>;
});
