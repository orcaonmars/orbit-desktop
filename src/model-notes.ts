import type { Connection } from './shared';
import type { Effort } from './preferences';

export type Strength = 'code' | 'thinks' | 'images' | 'fast' | 'hard' | 'everyday';

// Whole words of a model's name. The first line that fits wins, so a small coding model is called a coding model.
const words: [Strength, RegExp][] = [
  ['code', /^(.*coder?|codex|codestral|devstral|starcoder\d*)$/],
  ['thinks', /^(r1|qwq|thinking|reasoner|reasoning|magistral)$/],
  ['images', /^(vision|.*vl|llava|moondream\d*|pixtral)$/],
  ['fast', /^(nano|mini|lite|flash|haiku|luna|tiny|instant)$/],
  ['hard', /^(opus|fable|pro|sol|astra|o1|o3)$/],
  ['everyday', /^(sonnet|terra|4o|4\.1)$/],
];

/** One plain thing to know about a model, from its name. Unknown names get none. */
export function strengthOf(model: string): Strength | undefined {
  const parts = model.toLowerCase().split(/[^a-z0-9.]+/);
  return words.find(([, word]) => parts.some(part => word.test(part)))?.[0];
}

/** Whether Pagoda can pass a reasoning effort on to this model. */
export const takesEffort = ({ kind, model }: Pick<Connection, 'kind' | 'model'>) => kind === 'openrouter'
  || kind === 'openai' && /^(o[134]|gpt-5)(?:[-.]|$)/i.test(model) && !/chat|pro/i.test(model)
  || kind === 'google' && /gemini-(2\.5|3)/i.test(model)
  || kind === 'custom' || kind === 'lmstudio' || kind === 'ollama';

/** Where to start: quick models answer best without much thinking, the others with some. */
export const recommendedEffort = (model: string): Effort => strengthOf(model) === 'fast' ? 'low' : 'medium';
