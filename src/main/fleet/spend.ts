import { isLocalProvider, type ReplyUsage } from '../../shared';

/**
 * A turn's cost from the provider's own usage report: OpenRouter credits when reported, otherwise Orbit's estimate at
 * standard rates. A model on this PC costs nothing. Anything else is unknown, never guessed as zero.
 */
export function turnCostMicros(kind: string, usage: ReplyUsage | undefined): number | undefined {
  if (isLocalProvider(kind)) return 0;
  const usd = usage?.credits ?? usage?.estimatedUsd;
  return typeof usd === 'number' && Number.isFinite(usd) && usd >= 0 ? Math.ceil(usd * 1_000_000) : undefined;
}

export function costField(costMicros: number | undefined) {
  return costMicros === undefined ? {} : { costMicros };
}
