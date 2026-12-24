import { useSyncExternalStore } from 'react';
import { subscribeLocale, localeVersion } from './locale';
import { Note } from './text';
import * as en from './locales/en';
import { message as uiText } from './locale';
import { memo, useEffect, useId, useState } from 'react';
import type { Message, ReplyUsage } from '../shared';

const valid = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const tokens = (n?: number) => valid(n) && Number.isSafeInteger(n) && n <= 1_000_000_000 ? n : undefined;
const cost = (n?: number) => valid(n) && n <= 1_000_000 ? n : undefined;
const quantity = (n: number) => n.toLocaleString('en-US');
const amount = (n: number) => n > 0 && n < .000001 ? '<0.000001' : n.toLocaleString('en-US', { maximumFractionDigits: 6 });

/** What a reply or a chat cost, or nothing when no cost is known or expected. An unknown part always says so. */
function money(usage: ReplyUsage) {
  const values: string[] = [];
  if (usage.estimatedUsd !== undefined) values.push(usage.estimatedUsd > 0 && usage.estimatedUsd < .000001
    ? uiText(en.label_est_under_us_0_000001) : uiText(en.label_est_us_0, amount(usage.estimatedUsd)));
  if (usage.credits !== undefined) values.push(uiText(en.label_0_credits, amount(usage.credits)));
  if (!usage.costUnknown) return values.join(' · ');
  return usage.estimatedUsd || usage.credits ? uiText(en.cost_part_unknown, values.join(' · ')) : uiText(en.fleet_lead_cost_unknown);
}

function label(usage: ReplyUsage, missing = uiText(en.label_usage_not_reported)) {
  const values: string[] = [];
  if (usage.total !== undefined) values.push(uiText(en.label_0_tokens, quantity(usage.total)));
  if (usage.input !== undefined) values.push(uiText(en.label_0_in, quantity(usage.input)));
  if (usage.cached) values.push(uiText(en.label_0_cached, quantity(usage.cached)));
  if (usage.output !== undefined) values.push(uiText(en.label_0_out, quantity(usage.output)));
  if (money(usage)) values.push(money(usage));
  if (usage.savedUsd) values.push(uiText(en.label_cache_saved_us_0, amount(usage.savedUsd)));
  return values.join(' · ') || missing;
}

/** The one line that stands for a whole reply or chat: its cost, or its size when no cost was reported. */
const line = (usage: ReplyUsage) => money(usage) || (usage.total !== undefined ? uiText(en.label_0_tokens, quantity(usage.total)) : label(usage, ''));

/** Saved history can hold anything, so only sane counts and amounts are kept. */
function counts({ usage: raw, usedTokens }: Message): ReplyUsage {
  return { total: tokens(raw?.total) ?? tokens(usedTokens), input: tokens(raw?.input),
    output: tokens(raw?.output), cached: tokens(raw?.cached), credits: cost(raw?.credits), estimatedUsd: cost(raw?.estimatedUsd),
    savedUsd: cost(raw?.savedUsd), ...(raw?.costUnknown === true ? { costUnknown: true } : {}) };
}

/** What a reply says about its own cost. Steps of a task and replies with nothing on screen are left to the chat's total. */
function ownCost(message: Message): ReplyUsage | undefined {
  const { status } = message, unfinished = status === 'error' || status === 'cancelled';
  if (message.role !== 'assistant' || message.notice || message.toolCalls?.length || !unfinished && (status !== 'done' || !message.text && !message.thinking && !message.picture)) return;
  const usage = counts(message);
  // A stopped or failed reply has no receipt. Its tokens alone would read as if it were free.
  return (unfinished ? money(usage) : line(usage)) ? usage : undefined;
}

/** Two significant digits below a dollar, cents from there up. */
const short = (n: number) => n >= 1 ? n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  : n.toLocaleString('en-US', { maximumSignificantDigits: 2 });

function time(ms?: number) {
  if (!valid(ms) || ms > 86_400_000) return;
  // Rounded first, so 59.96 seconds is a minute and not "60.0 s".
  const tenths = Math.round(ms / 100), seconds = Math.round(tenths / 10);
  return tenths < 600 ? uiText(en.s, (tenths / 10).toFixed(1)) : uiText(en.fleet_lead_race_minutes, Math.floor(seconds / 60), seconds % 60);
}

/** "Gemini 2.5 Flash · 7,200 tokens · $0.004 · 3.1 s" for the newest reply. What isn't known is left out, except a cost that was expected. */
function telemetry(message: Message, usage: ReplyUsage) {
  if (message.role !== 'assistant' || message.notice || message.toolCalls?.length || message.status !== 'done') return;
  const spent = usage.costUnknown ? money(usage) : [usage.estimatedUsd !== undefined && '$' + short(usage.estimatedUsd),
    usage.credits !== undefined && uiText(en.label_0_credits, short(usage.credits))].filter(Boolean).join(' · ');
  const facts = [usage.total !== undefined && uiText(en.label_0_tokens, quantity(usage.total)), spent, time(message.replyMs)].filter(Boolean);
  return facts.length ? [message.model, ...facts].filter(Boolean).join(' · ') : undefined;
}

/** One quiet line under a reply. Hover or keyboard focus opens the rest, and Escape closes it. */
export const ReplyCost = memo(function ReplyCost({ message, last }: { message: Message; last?: boolean }) {
  useSyncExternalStore(subscribeLocale, localeVersion, localeVersion);
  const [open, setOpen] = useState(false);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', close, true);
    return () => document.removeEventListener('keydown', close, true);
  }, [open]);
  const usage = ownCost(message), all = last ? telemetry(message, counts(message)) : undefined;
  const look = 'reply-cost' + (all ? ' telemetry' : '');
  if (!usage) return all ? <div className={look}>{all}</div> : null;
  const shown = all ?? line(usage), full = label(usage);
  // The empty title keeps the reply's own tooltip, its model name, from covering this one.
  return <div className={look} title="">
    <span onMouseEnter={() => setOpen(true)} onMouseLeave={event => { if (!event.currentTarget.contains(document.activeElement)) setOpen(false); }}>
      <button type="button" aria-describedby={id} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onClick={() => setOpen(true)}>{shown}</button>
      <span className="reply-cost-details" role="tooltip" id={id} hidden={!open}>
        {full !== shown && <span>{full}</span>}
        <span className="muted">{uiText(usage.costUnknown ? en.reply_cost_unknown : usage.credits !== undefined ? en.reply_cost_credits
          : usage.estimatedUsd !== undefined ? en.reply_cost_estimate : en.reply_cost_missing)}</span>
      </span>
    </span>
  </div>;
});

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
    const usage = counts(item);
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
  // One reply, and its own line already says all of it.
  if (completed + unfinished === 1 && messages.some(ownCost)) return null;
  return <details className="chat-usage">
    <summary>{uiText(en.chat_total, line(totals))}</summary>
    <p>{label(totals)}</p>
    {completed > 0 && <p>{uiText(en.current_branch_completed_replies_only_token_totals_for_of, counted, completed, priced, completed)}</p>}
    {unfinished > 0 && <p>{uiText(en.usage_unfinished)}</p>}
    <Note className="">{uiText(en.credits_come_from_the_provider_dollar_estimates_use_standard)}</Note>
    <ol reversed start={completed} tabIndex={0} aria-label={uiText(en.usage)}>{rows.map(({ model, provider, usage }, index) =>
      <li key={completed - index}><strong>{model}</strong>{provider && <small>{provider} ·</small>}<span>{label(usage)}</span></li>)}</ol>
    {completed > rows.length && <p>{uiText(en.showing_the_latest_30_replies_totals_include_all_reports)}</p>}
  </details>;
});
