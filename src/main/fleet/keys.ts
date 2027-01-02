import { createHash, randomUUID } from 'node:crypto';
import type { ProviderKind } from '../../shared';
import { fleetLimits, type FleetKey, type FleetKeyState } from '../../fleet-types';

/** What happened when a key was used. The pool uses it to schedule the next request. */
/** Why Pagoda turned a key off, written for the Keys list. */
export const keyNotes = {
  rejected: 'The provider rejected this key. Check it, then choose Turn on.',
  noCredit: 'This key is out of credit. Add credit with the provider, then choose Turn on.',
};

export type KeyOutcome =
  | { kind: 'ok'; tokens: number }
  | { kind: 'rate-limited'; retryAfterMs?: number }
  | { kind: 'rejected'; credit?: boolean }
  | { kind: 'failed' }
  | { kind: 'released' };

const rateLimitBaseMs = 30_000;
const rateLimitCapMs = 10 * 60_000;
const failureBaseMs = 2_000;
const failureCapMs = 60_000;
const maxRetryAfterMs = 60 * 60_000;

/** Turn an HTTP status (and Retry-After header) into the outcome the pool records. */
export function classifyStatus(status: number | undefined, retryAfter?: string | null, now = Date.now()): KeyOutcome {
  if (status === 429) return { kind: 'rate-limited', retryAfterMs: retryAfterMs(retryAfter ?? undefined, now) };
  if (status === 401 || status === 403) return { kind: 'rejected' };
  if (status === 402) return { kind: 'rejected', credit: true };
  return { kind: 'failed' };
}

/** Parse a Retry-After header, which may be a number of seconds or an HTTP date. */
export function retryAfterMs(value: string | undefined, now: number): number | undefined {
  if (!value) return undefined;
  const text = value.trim();
  if (/^\d{1,7}$/.test(text)) return Math.min(Number(text) * 1000, maxRetryAfterMs);
  const date = Date.parse(text);
  if (Number.isNaN(date)) return undefined;
  return Math.min(Math.max(date - now, 0), maxRetryAfterMs);
}

/** Split pasted text into keys: one per line, blank lines and duplicates ignored. */
export function parseKeyLines(text: string): { keys: string[]; rejected: number } {
  const seen = new Set<string>();
  let rejected = 0;
  const keys: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const key = raw.trim();
    if (!key) continue;
    if (key.length > fleetLimits.maxKeyLength || /\s/.test(key) || /^[A-Za-z]+:\/\//.test(key)) {
      rejected += 1;
      continue;
    }
    if (seen.has(key)) continue;
    seen.add(key);
    keys.push(key);
  }
  return { keys, rejected };
}

/** A short, non-reversible fingerprint used to spot duplicate keys without storing them. */
export function fingerprintOf(secret: string): string {
  return createHash('sha256').update(secret, 'utf8').digest('hex').slice(0, 24);
}

export interface PoolRecord {
  id: string;
  provider: ProviderKind;
  label: string;
  mask: string;
  baseUrl?: string;
  connectionId?: string;
  fingerprint: string;
  enabled: boolean;
  disabledReason?: string;
  requests: number;
  tokens: number;
  rateLimits: number;
  failures: number;
  lastUsed?: number;
  cooldownUntil?: number;
}

export interface Lease {
  key: FleetKey;
  settled: boolean;
}

type Runtime = { busy: boolean; rateStreak: number };

/**
 * Keeps up to 50 API keys across providers. Each key serves one request at a time,
 * is picked by least use, and cools down after rate limits or transient failures.
 * Secrets are not held here; the caller stores them in encrypted storage.
 */
export class KeyPool {
  readonly #records = new Map<string, PoolRecord>();
  readonly #runtime = new Map<string, Runtime>();
  readonly #clock: () => number;

  constructor(clock: () => number = Date.now) {
    this.#clock = clock;
  }

  hydrate(records: PoolRecord[]) {
    this.#records.clear();
    this.#runtime.clear();
    for (const record of records.slice(0, fleetLimits.maxKeys)) {
      this.#records.set(record.id, { ...record });
      this.#runtime.set(record.id, { busy: false, rateStreak: 0 });
    }
  }

  records(): PoolRecord[] {
    return [...this.#records.values()].map(record => ({ ...record }));
  }

  get size() {
    return this.#records.size;
  }

  hasFingerprint(fingerprint: string) {
    return [...this.#records.values()].some(record => record.fingerprint === fingerprint);
  }

  /** Register a key whose secret the caller has already stored under `id`. */
  add(input: { id?: string; provider: ProviderKind; secretFingerprint: string; label?: string; mask: string; baseUrl?: string; connectionId?: string }): FleetKey {
    if (this.#records.size >= fleetLimits.maxKeys) throw new Error(`Pagoda keeps up to ${fleetLimits.maxKeys} keys in one pool.`);
    if (this.hasFingerprint(input.secretFingerprint)) throw new Error('That key is already in the pool.');
    const id = input.id ?? randomUUID();
    const record: PoolRecord = {
      id,
      provider: input.provider,
      label: input.label?.trim() || `Key ${this.#records.size + 1}`,
      mask: input.mask,
      ...(input.baseUrl ? { baseUrl: input.baseUrl } : {}),
      ...(input.connectionId ? { connectionId: input.connectionId } : {}),
      fingerprint: input.secretFingerprint,
      enabled: true,
      requests: 0,
      tokens: 0,
      rateLimits: 0,
      failures: 0,
    };
    this.#records.set(id, record);
    this.#runtime.set(id, { busy: false, rateStreak: 0 });
    return this.view(record);
  }

  setEnabled(id: string, enabled: boolean) {
    const record = this.require(id);
    record.enabled = enabled;
    record.disabledReason = undefined;
    if (enabled) {
      record.cooldownUntil = undefined;
      this.runtime(id).rateStreak = 0;
    }
  }

  rename(id: string, label: string) {
    this.require(id).label = label.trim().slice(0, 60) || this.require(id).label;
  }

  remove(id: string): boolean {
    if (this.runtime(id).busy) throw new Error('Stop the task using this key before removing it.');
    this.#runtime.delete(id);
    return this.#records.delete(id);
  }

  /** Reserve the best available key for a provider, or return undefined if none is free right now. */
  lease(provider: ProviderKind | 'any'): Lease | undefined {
    const now = this.#clock();
    const candidates = [...this.#records.values()]
      .filter(record => record.enabled
        && (provider === 'any' || record.provider === provider)
        && !this.runtime(record.id).busy
        && (record.cooldownUntil ?? 0) <= now)
      .sort((a, b) => a.requests - b.requests || (a.lastUsed ?? 0) - (b.lastUsed ?? 0) || a.label.localeCompare(b.label));
    const chosen = candidates[0];
    if (!chosen) return undefined;
    this.runtime(chosen.id).busy = true;
    chosen.lastUsed = now;
    return { key: this.view(chosen), settled: false };
  }

  /** Whether any enabled key exists for the provider, ignoring cooldowns. */
  hasUsableKey(provider: ProviderKind | 'any') {
    return [...this.#records.values()].some(record => record.enabled && (provider === 'any' || record.provider === provider));
  }

  /** The earliest time a key for this provider will be free again, if all are cooling. */
  nextFreeAt(provider: ProviderKind | 'any'): number | undefined {
    const times = [...this.#records.values()]
      .filter(record => record.enabled && (provider === 'any' || record.provider === provider) && (record.cooldownUntil ?? 0) > this.#clock())
      .map(record => record.cooldownUntil as number);
    return times.length ? Math.min(...times) : undefined;
  }

  settle(lease: Lease | undefined, outcome: KeyOutcome) {
    if (!lease || lease.settled) return;
    lease.settled = true;
    const id = lease.key.id;
    const record = this.#records.get(id);
    const runtime = this.runtime(id);
    runtime.busy = false;
    if (!record) return;
    const now = this.#clock();
    switch (outcome.kind) {
      case 'ok':
        record.requests += 1;
        record.tokens += Math.max(0, Math.floor(outcome.tokens) || 0);
        record.failures = 0;
        record.cooldownUntil = undefined;
        runtime.rateStreak = 0;
        break;
      case 'rate-limited': {
        record.rateLimits += 1;
        runtime.rateStreak += 1;
        const backoff = Math.min(rateLimitBaseMs * 2 ** (runtime.rateStreak - 1), rateLimitCapMs);
        record.cooldownUntil = now + (outcome.retryAfterMs ?? backoff);
        break;
      }
      case 'rejected':
        record.enabled = false;
        record.disabledReason = outcome.credit ? keyNotes.noCredit : keyNotes.rejected;
        record.cooldownUntil = undefined;
        break;
      case 'failed':
        record.failures += 1;
        record.cooldownUntil = now + Math.min(failureBaseMs * 2 ** (record.failures - 1), failureCapMs);
        break;
      case 'released':
        break;
    }
  }

  list(): FleetKey[] {
    return [...this.#records.values()].map(record => this.view(record));
  }

  get now() {
    return this.#clock();
  }

  private view(record: PoolRecord): FleetKey {
    const runtime = this.runtime(record.id);
    const now = this.#clock();
    const state: FleetKeyState = !record.enabled ? 'disabled'
      : runtime.busy ? 'busy'
      : (record.cooldownUntil ?? 0) > now ? 'cooling'
      : 'ready';
    return {
      id: record.id,
      provider: record.provider,
      label: record.label,
      mask: record.mask,
      ...(record.baseUrl ? { baseUrl: record.baseUrl } : {}),
      ...(record.connectionId ? { connectionId: record.connectionId } : {}),
      enabled: record.enabled,
      ...(record.disabledReason ? { disabledReason: record.disabledReason } : {}),
      requests: record.requests,
      tokens: record.tokens,
      rateLimits: record.rateLimits,
      failures: record.failures,
      ...(record.lastUsed ? { lastUsed: record.lastUsed } : {}),
      ...(record.cooldownUntil && record.cooldownUntil > now ? { cooldownUntil: record.cooldownUntil } : {}),
      state,
    };
  }

  private require(id: string): PoolRecord {
    const record = this.#records.get(id);
    if (!record) throw new Error('That key is no longer in the pool.');
    return record;
  }

  private runtime(id: string): Runtime {
    let runtime = this.#runtime.get(id);
    if (!runtime) {
      runtime = { busy: false, rateStreak: 0 };
      this.#runtime.set(id, runtime);
    }
    return runtime;
  }
}
