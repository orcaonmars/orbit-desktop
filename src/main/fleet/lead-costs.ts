import type { LeadCost, LeadCostKind, LeadModel } from '../../fleet-lead';
import { leadCostKinds, leadLimits } from '../../fleet-lead';
import { readLeadModel, sameModel } from './lead-models';

const whole = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Add the name a reply gave for its model. Undefined means it gave none, which is kept as an empty name. */
export function addServed(list: string[] = [], name?: string): string[] {
  const value = (name ?? '').replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 200);
  return list.includes(value) || list.length >= leadLimits.served ? list : [...list, value];
}

export const readServed = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length <= leadLimits.served && value.every(item => typeof item === 'string' && item.length <= 200);

/**
 * Add one settled request or worker to a run's costs. `micros` is what the provider reported. `unknown` is what the cap
 * still holds because no cost arrived; undefined when the cost is known. The two are never added into one figure here.
 */
export function addCost(list: LeadCost[], kind: LeadCostKind, { provider, model, effort }: LeadModel, micros: number, unknown?: number, served?: string[]): LeadCost[] {
  const use = { provider, model, ...(effort ? { effort } : {}) };
  const old = list.find(item => item.kind === kind && sameModel(item, use)) ?? { kind, ...use, count: 0, micros: 0, unknown: 0, unknownMicros: 0 };
  const names = served?.reduce(addServed, old.served);
  return [...list.filter(item => item !== old), { ...old, ...(names ? { served: names } : {}), count: old.count + 1, micros: old.micros + micros,
    ...(unknown === undefined ? {} : { unknown: old.unknown + 1, unknownMicros: old.unknownMicros + unknown }) }];
}

/** Saved costs, or nothing when any row is damaged: a partial list would look like a smaller bill. */
export function readCosts(value: unknown): LeadCost[] | undefined {
  if (!Array.isArray(value) || value.length > 100) return;
  try {
    return value.map(item => {
      const { kind, count, micros, unknown, unknownMicros, served } = item as LeadCost;
      if (!leadCostKinds.includes(kind) || ![count, micros, unknown, unknownMicros].every(whole) || served !== undefined && !readServed(served)) throw new Error('Damaged costs.');
      return { kind, ...readLeadModel({ provider: item.provider, model: item.model, effort: item.effort }), count, micros, unknown, unknownMicros, ...(served ? { served } : {}) };
    });
  } catch { return; }
}
