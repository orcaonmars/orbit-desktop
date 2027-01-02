import { matchesTarget, relayAllows, relayCache, relayMayCost, relayRoute, relayService, relayTarget, type RelayAuto, type RelayReason, type RelayRoute, type RelayTarget } from '../relay';
import { runsElsewhere } from './ollama-cloud';
import type { Connection } from '../shared';

export const relayReasons = {
  rate: 'Request limit reached',
  credits: 'Out of credits',
  quota: 'Daily quota reached',
  outage: 'Service unavailable',
  context: 'This chat needs a larger context window',
  auth: 'API key refused',
} as const satisfies Record<RelayReason, string>;
export type { RelayReason };

/** Recognize a small catalog of explicit, internally consistent service refusals, never arbitrary prose.
 * On ambiguity (even if the HTTP status is usually transient), leave the normal error untouched. */
export function relayReason(status: number, detail: string): RelayReason | undefined {
  if (!detail.trim() || detail.length > 8192 || ![400, 402, 413, 422, 429, 503, 529].includes(status)) return;
  let packet;
  try { packet = JSON.parse(detail); } catch { return; }
  const error = packet?.error;
  if (!error || typeof error !== 'object' || Array.isArray(error) ||
      Object.keys(packet).some(key => !['error', 'id', 'object', 'model', 'created', 'provider', 'request_id', 'type', 'choices'].includes(key)) ||
      (packet.choices !== undefined && (!Array.isArray(packet.choices) || packet.choices.length)) ||
      (packet.type !== undefined && packet.type !== 'error') ||
      Object.keys(error).some(key => !['code', 'type', 'status', 'message', 'param'].includes(key)) ||
      (error.param != null && error.param !== 'messages' && error.param !== 'input') ||
      (error.message !== undefined && typeof error.message !== 'string')) return;
  if (typeof error.code === 'number' && error.code !== status) return;
  const tags = [error.code, error.type, error.status].filter(x => x != null && x !== status);
  if (tags.some(tag => typeof tag !== 'string')) return;
  const code = tags.map(x => x.toLowerCase());
  const message = (error.message ?? '').trim().toLowerCase().replace(/[.!]$/, '');
  // All supplied tags must belong to one family, and any supplied message must confirm the same reason.
  const matches = (positive: string[], also: string[], wording: RegExp) =>
    code.every(tag => positive.includes(tag) || also.includes(tag)) &&
    (message ? wording.test(message) : code.some(tag => positive.includes(tag)));
  if ([400, 413, 422].includes(status) && matches(['context_length_exceeded', 'context_window_exceeded', 'input_too_long'],
    ['invalid_request_error', 'invalid_argument', 'bad_request'],
    /^(?:context (?:length|window) exceeded|input is too long|prompt is too long(?:: \d+ tokens(?: > \d+ maximum)?)?|this model's maximum context length is \d+ tokens(?:\. however, you requested \d+ tokens)?|input token count \d+ exceeds the maximum \d+)$/)) return 'context';
  if ([400, 402, 429].includes(status) && matches(['insufficient_credits', 'credit_balance_exhausted', 'insufficient_quota'],
    ['invalid_request_error', 'billing_error'], /^(?:your )?(?:credit balance is too low|insufficient credits|prepaid credits (?:are )?depleted|out of credits)$/)) return 'credits';
  if (status === 429) {
    if (matches(['daily_quota_exceeded'], ['rate_limit_exceeded', 'resource_exhausted', 'rate_limit_error'],
      /^(?:daily (?:quota|limit)|(?:requests|tokens) per day) exceeded$/)) return 'quota';
    if (matches(['rate_limit_exceeded', 'rate_limit_error', 'too_many_requests'], ['tokens', 'requests', 'resource_exhausted'],
      /^(?:too many requests|rate limit (?:reached|exceeded)|(?:requests|tokens) per minute exceeded)$/)) return 'rate';
  }
  if ([503, 529].includes(status) && matches(['service_unavailable_error', 'server_is_overloaded', 'overloaded_error', 'unavailable'],
    [], /^(?:service (?:temporarily )?unavailable|(?:server is )?overloaded|server busy)(?:[.,] (?:please )?try again later)?$/)) return 'outage';
}

/**
 * Why an automatic order moves on. The owner agreed to it beforehand, so the HTTP status decides and the text only names the reason.
 * A 403 is left out on purpose: it can also mean moderation or a region, and another provider must not be a way around those.
 */
export function switchReason(status: number, detail: string): RelayReason | undefined {
  const known = relayReason(status, detail);
  if (known) return known;
  if (status === 401) return 'auth';
  if (status === 400 && /API_KEY_INVALID|\bapi[ _-]?key\b[^.\n]{0,40}\b(?:expired|not valid|invalid|revoked)\b|\b(?:invalid|expired)[ _-]api[ _-]key\b/i.test(detail)) return 'auth';
  if ([400, 413].includes(status) && /\bcontext_length_exceeded\b/.test(detail)) return 'context';
  if (status === 402 || status === 400 && /\bcredit balance is too low\b/i.test(detail)) return 'credits';
  if (status === 429) {
    // Google words a daily limit like a missing plan, and only the name of the limit tells them apart.
    if (/per[ _-]?day|\bdaily\b/i.test(detail)) return 'quota';
    if (/per[ _-]?minute/i.test(detail)) return 'rate';
    return /insufficient_quota|credit_balance|spend_limit|usage_limit|\bbilling\b/i.test(detail) ? 'credits' : 'rate';
  }
  if (status >= 500 && status <= 504 && status !== 501 || status >= 520 && status <= 529) return 'outage';
}

function retryAfter(header: string | null, now: number) {
  const value = header?.trim();
  if (!value) return;
  if (/^\d+$/.test(value)) return Math.min(Number(value) * 1000, Number.MAX_SAFE_INTEGER);
  const date = Date.parse(value);
  if (Number.isFinite(date) && new Date(date).toUTCString() === value) return Math.max(0, date - now);
}

const waitMs = { rate: 60_000, credits: 3_600_000, quota: 86_400_000, outage: 60_000, context: 0, auth: 86_400_000 };

/** One short retry for an explicitly refused text request, never for a partial reply or a long wait. */
export function relayWait(reason: RelayReason, header: string | null, now: number, mayRetry: boolean) {
  const wait = retryAfter(header, now);
  if (mayRetry && (reason === 'rate' || reason === 'outage') && (!header || wait !== undefined) && (wait ?? 0) <= 5000)
    return { retryMs: Math.max(1000, wait ?? 0) };
  return { cooldownMs: wait || waitMs[reason] };
}

type Wait = { until: number; reason: RelayReason };
// No host name holds a space.
const keyPrefix = 'key ';
const keyed = (target: RelayTarget) => keyPrefix + target.id;
/** In-memory, monotonic, per service, shared by eligible chats. Never shorten another turn's wait.
 * In an automatic order a limit or a refused key rests that key only. An outage always rests the whole service. */
export class RelayCooldowns {
  private waits = new Map<string, Wait>();
  constructor(private now = () => performance.now()) {}

  record(target: RelayTarget, reason: RelayReason, delay: number, ownKey = false) {
    const service = ownKey && reason !== 'outage' ? keyed(target) : relayService(target);
    const now = this.now();
    for (const [host, saved] of this.waits) if (saved.until <= now) this.waits.delete(host);
    if (delay > 0 && now + delay > (this.waits.get(service)?.until ?? 0))
      this.waits.set(service, { reason, until: now + delay });
  }

  reason(target: RelayTarget) {
    for (const service of [relayService(target), keyed(target)]) {
      const wait = this.waits.get(service);
      if (wait && wait.until > this.now()) return wait.reason;
    }
  }

  /** The owner changed a model or its key, so what the old one ran into no longer counts. */
  forgetKeys() {
    for (const service of this.waits.keys()) if (service.startsWith(keyPrefix)) this.waits.delete(service);
  }
}

// Ollama may have said only while Pagoda runs that it passes a model on.
const mayCost = (target: RelayTarget) => relayMayCost(target) || runsElsewhere(target.kind, target.model);
const automaticAllows = (auto: RelayAuto, target: RelayTarget) => relayAllows(auto, target) &&
  (!runsElsewhere(target.kind, target.model) || !auto.pcOnly && auto.dailyUsd !== undefined);
export { mayCost as relayTargetMayCost };

export type RelayOffer = { from: RelayTarget; to: RelayTarget; reason: RelayReason; cache?: true };

/** One turn, always forward. An offer does not authorize a network request. */
export class RelayTurn {
  private index = 0;
  private minimum = 0;
  private pending?: RelayOffer;
  private stopped = false;

  private constructor(private route: RelayRoute, private waits: RelayCooldowns) {}

  static start(input: unknown, saved: readonly Connection[], selected: Connection, waits: RelayCooldowns) {
    const route = relayRoute(input, saved);
    if (route && matchesTarget(route.order[0], relayTarget(selected))) return new RelayTurn(route, waits);
  }

  get current() { return this.route.order[this.index]; }
  get auto(): RelayAuto | undefined { return this.route.auto; }

  stop() {
    this.stopped = true;
    this.pending = undefined;
  }

  /** `affordable` says whether today's amount still has room. It is asked only for a target that can cost money. */
  offer(reason: RelayReason, requiredTokens: number, affordable: (target: RelayTarget) => boolean = () => true): RelayOffer | undefined {
    if (this.stopped || this.pending || !Number.isSafeInteger(requiredTokens) || requiredTokens <= 0) return;
    if (reason === 'context') this.minimum = this.current.contextTokens ?? Infinity;
    const { auto } = this.route;
    const to = this.route.order.slice(this.index + 1).find(item => !this.waits.reason(item) &&
      (!auto || automaticAllows(auto, item) && (!mayCost(item) || affordable(item))) &&
      (!this.minimum || (item.contextTokens ?? 0) > this.minimum) && (!item.contextTokens || item.contextTokens > requiredTokens));
    if (!to) { if (!auto) this.stop(); return; }
    this.pending = Object.freeze({ from: this.current, to, reason,
      ...(this.route.cache && relayCache(to) ? { cache: true as const } : {}) });
    return this.pending;
  }

  /** The spend may be taken by another chat during credential lookup. Re-offer from the last real destination. */
  withdraw(offer: RelayOffer) {
    if (this.pending === offer) this.pending = undefined;
  }

  valid(input: unknown, saved: readonly Connection[]) {
    const route = relayRoute(input, saved);
    return !this.stopped && !!route && this.currentRoute(route);
  }

  /** Only the exact object held by the main process can be consumed, once, for unchanged settings. */
  accept(offer: RelayOffer, input: unknown, saved: readonly Connection[]) {
    if (this.pending !== offer || !this.valid(input, saved) || this.waits.reason(offer.to)) {
      this.stop();
      return;
    }
    this.index = this.route.order.indexOf(offer.to);
    this.pending = undefined;
    return this.current;
  }

  private currentRoute(route: RelayRoute) {
    return route.carry === this.route.carry && route.cache === this.route.cache && Boolean(route.auto) === Boolean(this.route.auto) &&
      route.auto?.pcOnly === this.route.auto?.pcOnly && route.auto?.dailyUsd === this.route.auto?.dailyUsd && route.order.length === this.route.order.length &&
      route.order.every((item, index) => matchesTarget(item, this.route.order[index]));
  }
}
