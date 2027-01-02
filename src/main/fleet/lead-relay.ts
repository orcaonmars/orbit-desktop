import type { LeadModel } from '../../fleet-lead';
import { UnreachedError } from '../provider';
import { SpendCapError } from './reply-limit';

/** Why the lead's model can't answer now, in words for the run's log, and how long to leave it alone. */
export interface LeadRest { why: string; ms: number }

const minute = 60_000, hour = 60 * minute;

/**
 * Reads a failed lead request. Undefined means that another model would not help, or must not be used as a way around the answer:
 * a stop, the spending cap, a request the provider finds wrong, or a 403, which can also mean moderation or a region.
 */
export function leadRest(error: unknown): LeadRest | undefined {
  let unbilled = false;
  for (let item = error, depth = 0; item instanceof Error && depth < 6; item = item.cause, depth++) {
    if (item instanceof SpendCapError) return;
    if (item instanceof UnreachedError) return { why: 'could not be reached', ms: minute };
    if (item.name === 'TimeoutError') return { why: 'did not answer in time', ms: 5 * minute };
    const { status, costMicros } = item as { status?: unknown; costMicros?: unknown };
    if (typeof status === 'number') {
      if (status === 429) return { why: 'reached its limit', ms: 5 * minute };
      if (status === 402) return { why: 'is out of credits', ms: hour };
      if (status === 401) return { why: 'had its API key refused', ms: hour };
      if (status >= 500 && status <= 504 && status !== 501 || status >= 520 && status <= 529) return { why: 'is not available', ms: minute };
      return;
    }
    // The pool has no key left for this provider, so nothing was sent.
    if (costMicros === 0 && item.message.startsWith('No enabled key')) unbilled = true;
  }
  return unbilled ? { why: 'has no working key', ms: minute } : undefined;
}

const name = ({ provider, model }: LeadModel) => provider + '\n' + model;

/** Which models are resting, only while Pagoda runs. A restart simply asks the first one again. */
export class LeadRests {
  #until = new Map<string, LeadRest & { at: number }>();
  constructor(private now: () => number) {}

  add(use: LeadModel, rest: LeadRest) { this.#until.set(name(use), { ...rest, at: this.now() + rest.ms }); }

  of(use: LeadModel): LeadRest | undefined {
    const rest = this.#until.get(name(use));
    if (rest && rest.at > this.now()) return rest;
    this.#until.delete(name(use));
  }
}
