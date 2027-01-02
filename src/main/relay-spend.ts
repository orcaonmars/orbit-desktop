import { relayDailyUsd, type RelaySpent } from '../relay';
import type { ReplyUsage } from '../shared';

/**
 * Counts for a reply whose price nobody reports, in US dollars per million tokens. They are set above what
 * current models cost, so a day's amount is used up too early rather than too late.
 */
const unpriced = { input: 20, output: 100 };

export const localDay = (now: number) => {
  const date = new Date(now);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, '0')).join('-');
};

export function savedSpent(value: unknown): RelaySpent | undefined {
  const { day, usd } = (value ?? {}) as Partial<RelaySpent>;
  if (typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && typeof usd === 'number' && Number.isFinite(usd) && usd >= 0) return { day, usd };
}

/** After a crash nobody knows what a reply that was running did cost. Its request counts as spent. */
export function spentAtStart(value: unknown): RelaySpent | undefined {
  const spent = savedSpent(value), held = (value as Partial<RelaySpent> | undefined)?.held;
  return spent && typeof held === 'number' && Number.isFinite(held) && held > 0 ? { ...spent, usd: spent.usd + held } : spent;
}

/** What one reply cost. Pagoda takes the provider's own number, then its price list, then the high count above. */
export function replyUsd(usage: ReplyUsage | undefined, sentTokens: number, writtenBytes: number) {
  const reported = usage?.costUnknown ? undefined : usage?.credits ?? usage?.estimatedUsd;
  if (reported !== undefined && Number.isFinite(reported) && reported >= 0) return reported;
  // Three bytes a token is more tokens than most text has.
  return ((usage?.input ?? sentTokens) * unpriced.input + (usage?.output ?? Math.ceil(writtenBytes / 3)) * unpriced.output) / 1_000_000;
}

/** The day's amount for models Pagoda switched to by itself. Two chats at once share it. */
export class RelaySpend {
  #held = 0;
  #open = 0;
  constructor(private read: () => RelaySpent | undefined, private write: (spent: RelaySpent) => void, private now = Date.now) {}

  /**
   * The day that counts now. The date can move back, on a flight west or when the clock is set right, and that must not
   * start the amount again. Two places on Earth are never more than two dates apart, so a day further ahead came from a wrong clock.
   */
  get #day() {
    const now = this.now(), today = localDay(now), saved = this.read()?.day;
    return saved && saved > today && saved <= localDay(now + 2 * 86_400_000) ? saved : today;
  }

  get today() {
    const saved = this.read();
    return saved?.day === this.#day ? saved.usd : 0;
  }

  /** Room for at least the request itself. The reply isn't known yet, so the last one of a day can end over the amount. */
  affords(dailyUsd: number | undefined, sentTokens: number) {
    return dailyUsd !== undefined && dailyUsd <= relayDailyUsd.max && this.today + this.#held + this.#request(sentTokens) <= dailyUsd;
  }

  /** Holds the request's own share until the returned function gets the real cost. It counts once. */
  reserve(dailyUsd: number | undefined, sentTokens: number) {
    if (!this.affords(dailyUsd, sentTokens)) return;
    const held = this.#request(sentTokens);
    this.#held += held;
    this.#open++;
    // Saved before the request goes out, so closing or crashing in the middle doesn't lose it.
    this.#save(this.today);
    let open = true;
    return (usd: number) => {
      if (!open) return;
      open = false;
      this.#held = --this.#open ? Math.max(0, this.#held - held) : 0;
      this.#save(this.today + Math.max(0, usd));
    };
  }

  #save(usd: number) { this.write({ day: this.#day, usd, ...(this.#held > 0 ? { held: this.#held } : {}) }); }
  #request(sentTokens: number) { return Math.max(0, sentTokens) * unpriced.input / 1_000_000; }
}
