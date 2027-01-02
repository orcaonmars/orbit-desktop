import type { LeadPrice } from '../../fleet-lead';
import { isLocalProvider, type ReplyUsage } from '../../shared';
import { UnreachedError } from '../provider';

/**
 * A turn's cost from the provider's own usage report: OpenRouter credits when reported, otherwise Pagoda's estimate at
 * standard rates, otherwise the price the owner entered. Cached input counts in full at that price, so it is never too low.
 * A model on this PC costs nothing, unless Ollama passes its requests on (`away`). Anything else is unknown, never guessed as zero.
 */
export function turnCostMicros(kind: string, usage: ReplyUsage | undefined, rate?: LeadPrice, away = false): number | undefined {
  if (isLocalProvider(kind) && !away) return 0;
  const own = rate && usage?.input !== undefined && usage.output !== undefined ? (usage.input * rate.input + usage.output * rate.output) / 1_000_000 : undefined;
  const usd = usage?.credits ?? usage?.estimatedUsd ?? own;
  return typeof usd === 'number' && Number.isFinite(usd) && usd >= 0 ? Math.ceil(usd * 1_000_000) : undefined;
}

/**
 * The provider was never reached or clearly turned this request away, so there is no bill: a 4xx answer, or 503 and 529 for a busy service.
 * After 408, 499 or any other 5xx the provider may already have done the work, so that cost stays unknown.
 */
export function refused(error: unknown): boolean {
  if (error instanceof UnreachedError) return true;
  const { status, interrupted } = (error ?? {}) as { status?: unknown; interrupted?: unknown };
  if (typeof status !== 'number' || interrupted === true) return false;
  return status === 503 || status === 529 || (status >= 400 && status < 500 && status !== 408 && status !== 499);
}

export function costField(costMicros: number | undefined) {
  return costMicros === undefined ? {} : { costMicros };
}
