import { standardRate } from '../model-prices';
import type { Connection, ReplyUsage } from '../shared';
import { runsElsewhere } from './ollama-cloud';

type Values = Record<string, unknown>;
const object = (value: unknown): Values => value && typeof value === 'object' && !Array.isArray(value) ? value as Values : {};
const count = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000_000;
const sum = (first: number | undefined, ...extra: (number | undefined)[]) => {
  if (first === undefined) return;
  const total = first + extra.reduce<number>((n, value) => n + (value ?? 0), 0);
  return count(total) ? total : undefined;
};

/** A reply that took several requests, one of them without a receipt. The counts stay; a price would be too low. */
export function withoutPrice(usage: ReplyUsage): ReplyUsage {
  const { input, output, cached, total } = usage;
  return { ...(input !== undefined ? { input } : {}), ...(output !== undefined ? { output } : {}),
    ...(cached !== undefined ? { cached } : {}), ...(total !== undefined ? { total } : {}), costUnknown: true };
}

/** One meter per request. Streams repeat cumulative snapshots; never sum the packets. */
export class UsageMeter {
  readonly #counts = new Map<string, number>();
  #credits?: number;
  #malformed = false;
  /** The last report has a count of hidden thinking that can't be read. */
  #unclear = false;
  /** The model the reply says it came from. */
  served?: string;
  constructor(private readonly format: 'chat' | 'anthropic' | 'google' = 'chat') {}

  read(value: unknown) {
    const row = object(value);
    // A complete later packet can omit a total. Don't mix in an earlier running total.
    if (count(row.prompt_tokens) && count(row.completion_tokens) && row.total_tokens === undefined)
      this.#counts.delete('total_tokens');
    for (const field of ['prompt_tokens', 'completion_tokens', 'total_tokens', 'input_tokens', 'output_tokens',
      'cache_creation_input_tokens', 'cache_read_input_tokens', 'promptTokenCount', 'cachedContentTokenCount',
      'candidatesTokenCount', 'thoughtsTokenCount', 'totalTokenCount', 'toolUsePromptTokenCount']) {
      const n = row[field];
      if (count(n)) this.#counts.set(field, n);
      else if (n !== undefined) this.#malformed = true;
    }
    const details = object(row.prompt_tokens_details);
    for (const field of ['cached_tokens', 'cache_write_tokens']) {
      const n = details[field];
      if (count(n)) this.#counts.set(field, n);
      else if (n !== undefined) this.#malformed = true;
    }
    const { reasoning_tokens: thought } = object(row.completion_tokens_details);
    if (count(thought)) this.#counts.set('reasoning_tokens', thought);
    this.#unclear = thought !== undefined && thought !== null && !count(thought);
    if (row.cost !== undefined) this.#credits = typeof row.cost === 'number' && Number.isFinite(row.cost)
      && row.cost >= 0 && row.cost <= 1_000_000 ? row.cost : undefined;
  }

  snapshot(connection?: Connection): ReplyUsage {
    const get = (field: string) => this.#counts.get(field);
    const result: ReplyUsage = {};
    let input = get('prompt_tokens'), output = get('completion_tokens'), total = get('total_tokens'), cached = get('cached_tokens');
    if (this.format === 'anthropic') {
      cached = get('cache_read_input_tokens');
      input = sum(get('input_tokens'), cached, get('cache_creation_input_tokens'));
      output = get('output_tokens');
      total = undefined;
    } else if (connection?.kind === 'xai' && input !== undefined && output !== undefined) {
      // xAI counts hidden thinking apart from the reply's own tokens and bills both. More thinking than reply can't be part of it.
      const thought = get('reasoning_tokens') ?? 0;
      output = this.#unclear ? undefined : Math.max(output, total === undefined || thought > output ? output + thought : 0, total === undefined ? 0 : total - input);
      if (output !== undefined && total !== undefined) total = Math.max(total, input + output);
    } else if (this.format === 'google') {
      input = sum(get('promptTokenCount'), get('toolUsePromptTokenCount'));
      cached = get('cachedContentTokenCount');
      output = sum(get('candidatesTokenCount'), get('thoughtsTokenCount'));
      total = get('totalTokenCount');
    }
    const combined = input !== undefined && output !== undefined ? sum(input, output) : undefined;
    total ??= combined;
    if (total !== undefined) result.total = total;
    if (total === undefined || (input ?? 0) + (output ?? 0) <= total) {
      if (input !== undefined) result.input = input;
      if (output !== undefined) result.output = output;
      if (cached !== undefined && input !== undefined && cached <= input) result.cached = cached;
    }
    if (connection?.kind === 'openrouter' && this.#credits !== undefined) result.credits = this.#credits;
    const rates = standardRate(connection);
    const hit = cached ?? 0, written = get('cache_write_tokens') ?? 0;
    if (rates && !this.#malformed && input !== undefined && input <= 200_000 && output !== undefined && combined !== undefined &&
      combined === total && hit + written <= input && (!written || rates[3] !== undefined) && !get('cache_creation_input_tokens')) {
      // Both cache reads and writes are subsets of prompt tokens, never additional input.
      result.estimatedUsd = ((input - hit - written) * rates[0] + hit * rates[1] +
        output * rates[2] + written * (rates[3] ?? 0)) / 1_000_000;
      if (hit && rates[0] > rates[1]) result.savedUsd = hit * (rates[0] - rates[1]) / 1_000_000;
    }
    if (connection && result.credits === undefined && result.estimatedUsd === undefined && runsElsewhere(connection.kind, connection.model)) result.costUnknown = true;
    return result;
  }
}
