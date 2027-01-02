import { isCloudModel } from './cloud-model';
import { presets, requiresProviderKey, requiresWebSearch, type Connection } from './shared';

/** Public destination snapshot. Never copy authentication, a key hint, or arbitrary saved fields. */
export type RelayTarget = Pick<Connection, 'id' | 'name' | 'kind' | 'model' | 'url' | 'contextTokens'>;
export type RelayCarry = 'light' | 'balanced' | 'full';
/** The owner's standing yes to switch without a question. Without a daily amount, nothing that can cost money is used. */
export type RelayAuto = { pcOnly?: true; dailyUsd?: number };
export type RelayRoute = { enabled: true; carry: RelayCarry; order: RelayTarget[]; cache?: true; auto?: RelayAuto };
export const relayReasonNames = ['rate', 'credits', 'quota', 'outage', 'context', 'auth'] as const;
export type RelayReason = typeof relayReasonNames[number];
export type RelayReceipt = {
  from: string; to: string; host: string; model: string; carried: number; full: number; cache?: true;
  /** Set when Pagoda switched by itself. A switch the owner reviewed has none. */
  auto?: RelayReason;
};
/** One automatic switch, for the list in Settings. Names only, never any text of the chat. */
export type RelaySwitch = { at: number; from: string; to: string; model: string; reason: RelayReason };
/** What models Pagoda switched to by itself have cost on one local day. */
/** `held` is what the requests of running replies cost at least. */
export type RelaySpent = { day: string; usd: number; held?: number };
export const relayLogKept = 50;
export const relayDailyUsd = { min: 0.1, max: 100, usual: 1 } as const;
export type RelayPreview = {
  from: RelayTarget; to: RelayTarget; reason: string; carry: RelayCarry; continuing: boolean;
  system: string; messages: { role: 'assistant' | 'user'; text: string }[];
  carried: number; full: number; summarized: number; photoCount?: number; cache?: true;
};
export type RelayReview = { chat: string; token: string; share: RelayPreview };
export { afterRelayEdit } from './relay-edit';
export const maxRelayTargets = 5;
const local = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Never add explicit cache writes to a custom server or an arbitrary gateway model. */
export function relayCache(target?: RelayTarget) {
  if (target?.kind === 'anthropic' && target.url === presets.anthropic.url) return 'messages';
  if (target?.kind === 'openrouter' && target.url === presets.openrouter.url &&
      /^anthropic\/[a-z0-9][a-z0-9.-]*$/.test(target.model)) return 'gateway';
}

/** Whether a target answers on this PC. Ollama passes its cloud models on, so the address alone is not enough. */
export function relayOnThisPc(target: Pick<RelayTarget, 'kind' | 'model' | 'url'>) {
  return local.has(new URL(target.url).hostname) && !isCloudModel(target.kind, target.model);
}

/** Pagoda can't see a provider's free tier, so a hosted model counts as paid unless its own name says that it is free. */
export function relayMayCost(target: Pick<RelayTarget, 'kind' | 'model' | 'url'>) {
  return !relayOnThisPc(target) && !(target.kind === 'openrouter' && target.url === presets.openrouter.url && target.model.endsWith(':free'));
}

/** Whether the owner's own limits allow this target at all, whatever has been spent. */
export function relayAllows(auto: RelayAuto, target: Pick<RelayTarget, 'kind' | 'model' | 'url'>) {
  return !(auto.pcOnly && !relayOnThisPc(target)) && !(auto.dailyUsd === undefined && relayMayCost(target));
}

function relayAuto(input: unknown): RelayAuto | undefined {
  const { pcOnly, dailyUsd } = (input && typeof input === 'object' && !Array.isArray(input) ? input : { pcOnly: null }) as { pcOnly?: unknown; dailyUsd?: unknown };
  if (pcOnly !== undefined && pcOnly !== true) return;
  if (dailyUsd !== undefined && !(typeof dailyUsd === 'number' && dailyUsd >= relayDailyUsd.min && dailyUsd <= relayDailyUsd.max)) return;
  return { ...(pcOnly ? { pcOnly } : {}), ...(dailyUsd !== undefined ? { dailyUsd } : {}) };
}

/** A different model, account, port or path is not a different service. */
export function relayService(target: RelayTarget) {
  const host = new URL(target.url).hostname;
  return local.has(host) ? 'loopback' : host;
}

export function relayTarget(saved: Connection): RelayTarget | undefined {
  const { id, name, kind, model, url, contextTokens } = saved;
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id) || /^(?:phone-identity$|fleet-)/i.test(id) ||
      !name || name.length > 80 || !model || model.length > 256 || name.trim() !== name ||
      model.trim() !== model || /[\p{Cc}\p{Cf}]/u.test(name + model) ||
      !Object.hasOwn(presets, kind) || kind === 'codex' || saved.webSearch || requiresWebSearch(kind, model) ||
      (requiresProviderKey(kind) && !saved.keyMask) ||
      (contextTokens !== undefined && (!Number.isSafeInteger(contextTokens) || contextTokens < 1 || contextTokens > 1_000_000_000))) return;
  if (kind !== 'custom' && url !== presets[kind].url) return;
  try {
    const address = new URL(url);
    // Use only the exact canonical base the owner reviewed. Keep credentials and opaque keys in paths out.
    if (url.length > 2048 || address.href.replace(/\/+$/, '') !== url || address.port === '0' ||
        address.hostname.endsWith('.') || address.username || address.password || /[?#@\\]/.test(url) ||
        (address.protocol !== 'https:' && !(address.protocol === 'http:' && local.has(address.hostname))) ||
        (kind === 'custom' && !/^\/(?:api(?:\/v1)?|v1(?:beta)?(?:\/openai)?)?$/.test(address.pathname))) return;
  } catch { return; }
  return { id, name, kind, model, url, contextTokens };
}

export function matchesTarget(target: RelayTarget, other?: RelayTarget) {
  return other && target.id === other.id && target.kind === other.kind && target.name === other.name &&
    target.model === other.model && target.url === other.url && target.contextTokens === other.contextTokens;
}

/** Restoring a profile or editing a connection must never silently retarget a reviewed route. */
export function relayRoute(input: unknown, saved: readonly Connection[]): RelayRoute | undefined {
  const value = input as Partial<RelayRoute> | undefined;
  if (value?.enabled !== true || !['light', 'balanced', 'full'].includes(value.carry ?? '') ||
      !Array.isArray(value.order) || value.order.length < 2 || value.order.length > maxRelayTargets) return;
  const auto = value.auto === undefined ? undefined : relayAuto(value.auto);
  if (value.auto !== undefined && !auto) return;
  const order: RelayTarget[] = [];
  // Two keys at one service are two choices only for the owner's own automatic order.
  const slot = (target: RelayTarget) => auto ? target.id : relayService(target);
  const taken = new Set<string>();
  for (const reviewed of value.order) {
    const matches = saved.filter(item => item.id === reviewed?.id);
    const target = matches.length === 1 && relayTarget(matches[0]);
    if (!target || !matchesTarget(target, reviewed) || taken.has(slot(target))) return;
    order.push(Object.freeze(target));
    taken.add(slot(target));
  }
  // An order in which nothing after the first choice may be used would only look as if it helped.
  if (auto && !order.slice(1).some(target => relayAllows(auto, target))) return;
  if (value.cache !== undefined && (value.cache !== true || !order.slice(1).some(relayCache))) return;
  return { enabled: true, carry: value.carry!, order, ...(value.cache ? { cache: true } : {}), ...(auto ? { auto } : {}) };
}
