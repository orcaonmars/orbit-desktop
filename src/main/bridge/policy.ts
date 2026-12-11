import { isIP } from 'node:net';

/** Strips the IPv4-mapped IPv6 prefix and any zone id. */
export function normalizeAddress(address: string | undefined) {
  if (!address) return '';
  let value = address.toLowerCase().split('%')[0]!;
  if (value.startsWith('::ffff:') && isIP(value.slice(7)) === 4) value = value.slice(7);
  return value;
}

function ipv4(address: string) {
  const parts = address.split('.').map(Number);
  return parts.length === 4 && parts.every(part => Number.isInteger(part) && part >= 0 && part <= 255) ? parts : undefined;
}

export type Reach = 'loopback' | 'lan' | 'tailnet' | 'outside';

/**
 * Where a connection comes from. LAN covers RFC 1918, link-local and IPv6 unique-local and
 * link-local ranges. Tailnet is the 100.64.0.0/10 shared range that Tailscale and ZeroTier use.
 */
export function reachOf(raw: string | undefined): Reach {
  const address = normalizeAddress(raw);
  const kind = isIP(address);
  if (kind === 4) {
    const [a, b] = ipv4(address)!;
    if (a === 127) return 'loopback';
    if (a === 10 || (a === 172 && b! >= 16 && b! <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)) return 'lan';
    if (a === 100 && b! >= 64 && b! <= 127) return 'tailnet';
    return 'outside';
  }
  if (kind === 6) {
    if (address === '::1') return 'loopback';
    const first = parseInt(address.split(':')[0] || '0', 16);
    if ((first & 0xfe00) === 0xfc00) return address.startsWith('fd7a:115c:a1e0:') ? 'tailnet' : 'lan';
    if ((first & 0xffc0) === 0xfe80) return 'lan';
    return 'outside';
  }
  return 'outside';
}

/** Off by default: only the local network. The owner can add the Tailscale range. Never the open internet. */
export function allowedReach(reach: Reach, tailnet: boolean) {
  return reach === 'loopback' || reach === 'lan' || (tailnet && reach === 'tailnet');
}

/** A token bucket: `burst` events at once, refilled at `perSecond`. */
export class Bucket {
  #tokens: number;
  #updated: number;
  constructor(private readonly burst: number, private readonly perSecond: number, private readonly now: () => number = Date.now) {
    this.#tokens = burst;
    this.#updated = now();
  }
  take(cost = 1) {
    const time = this.now();
    this.#tokens = Math.min(this.burst, this.#tokens + (time - this.#updated) / 1000 * this.perSecond);
    this.#updated = time;
    if (this.#tokens < cost) return false;
    this.#tokens -= cost;
    return true;
  }
}

/** Per-address limits on new connections and failed handshakes, with a temporary block. */
export class AddressGuard {
  readonly #buckets = new Map<string, Bucket>();
  readonly #failures = new Map<string, number[]>();
  readonly #blocked = new Map<string, number>();
  constructor(private readonly now: () => number = Date.now,
    private readonly limits = { connectionsBurst: 20, connectionsPerMinute: 20, failures: 10, failureWindowMs: 600_000, blockMs: 600_000 }) {}

  admit(address: string) {
    const until = this.#blocked.get(address);
    if (until !== undefined) {
      if (until > this.now()) return false;
      this.#blocked.delete(address);
    }
    let bucket = this.#buckets.get(address);
    if (!bucket) {
      if (this.#buckets.size > 4096) this.#buckets.clear();
      this.#buckets.set(address, bucket = new Bucket(this.limits.connectionsBurst, this.limits.connectionsPerMinute / 60, this.now));
    }
    return bucket.take();
  }

  fail(address: string) {
    const time = this.now();
    const recent = (this.#failures.get(address) ?? []).filter(at => time - at < this.limits.failureWindowMs);
    recent.push(time);
    this.#failures.set(address, recent);
    if (recent.length >= this.limits.failures) {
      this.#blocked.set(address, time + this.limits.blockMs);
      this.#failures.delete(address);
    }
  }

  blocked(address: string) { return (this.#blocked.get(address) ?? 0) > this.now(); }
}
