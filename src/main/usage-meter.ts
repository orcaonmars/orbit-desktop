import type { Connection, ReplyUsage } from '../shared';

type Values = Record<string, unknown>;
const object = (value: unknown): Values => value && typeof value === 'object' && !Array.isArray(value) ? value as Values : {};
const count = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000_000;
const sum = (first: number | undefined, ...extra: (number | undefined)[]) => {
  if (first === undefined) return;
  const total = first + extra.reduce<number>((n, value) => n + (value ?? 0), 0);
  return count(total) ? total : undefined;
};

// Standard paid USD per million tokens. Exact provider + model IDs only. See docs/USAGE.md.
type Rate = [input: number, cached: number, output: number, write?: number];
const direct = new Map<string, Rate>([
  ['gpt-4o', [2.5, 1.25, 10]], ['gpt-4o-mini', [.15, .075, .6]],
  ['gpt-4.1', [2, .5, 8]], ['gpt-4.1-mini', [.4, .1, 1.6]], ['gpt-4.1-nano', [.1, .025, .4]],
  ['gpt-5', [1.25, .125, 10]], ['gpt-5-mini', [.25, .025, 2]], ['gpt-5-nano', [.05, .005, .4]],
  ['gpt-5.1', [1.25, .125, 10]], ['gpt-5.2', [1.75, .175, 14]],
  ['gpt-5.4', [2.5, .25, 15]], ['gpt-5.4-mini', [.75, .075, 4.5]], ['gpt-5.4-nano', [.2, .02, 1.25]],
  ['gpt-5.5', [5, .5, 30]], ['gpt-5.6-sol', [5, .5, 30, 6.25]],
  ['gpt-6.3-astra', [8, .4, 40, 10]], ['gpt-6.2-astra', [8, .4, 40, 10]],
  ['gpt-6.2-sol', [2, .1, 10, 2.5]], ['gpt-6.1-terra', [1, .05, 5, 1.25]], ['gpt-6-luna', [.1, .01, .5, .125]],
]);
const messages = new Map<string, Rate>([
  ['claude-opus-5-5', [4, .2, 20]], ['claude-sonnet-5-5', [2, .1, 10]],
  ['claude-opus-4-6', [5, .5, 25]], ['claude-sonnet-4-6', [3, .3, 15]], ['claude-haiku-4-5', [1, .1, 5]],
]);
const generate = new Map<string, Rate>([
  ['gemini-2.5-flash-lite', [.1, .01, .4]], ['gemini-3.5-flash-lite', [.3, .03, 2.5]],
  ['gemini-3.1-pro-preview', [2, .2, 12]],
]);

function standardRate(connection?: Connection) {
  if (!connection || connection.webSearch) return;
  switch (connection.kind) {
    case 'openai': return direct.get(connection.model);
    case 'anthropic': return messages.get(connection.model);
    case 'google': return generate.get(connection.model.replace(/^models\//, ''));
  }
}

/** One meter per request. Streams repeat cumulative snapshots; never sum the packets. */
export class UsageMeter {
  readonly #counts = new Map<string, number>();
  #credits?: number;
  #malformed = false;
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
    return result;
  }
}
