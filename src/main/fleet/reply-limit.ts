import { spendCapNote } from '../../fleet-types';
import { standardRate } from '../../model-prices';
import { isLocalProvider, type ProviderKind } from '../../shared';
import type { PricedModel } from './lead-models';

/** Too little of the cap is left for a useful reply. Nothing was sent. */
export class SpendCapError extends Error { constructor() { super(spendCapNote); } }

/** The highest US dollars per million tokens, which is also millionths of a dollar per token, and the most output to ask for. */
export interface ReplyPrice { input: number; output: number; most: number; ceiling?: { prompt: number; completion: number };
  /** The provider's limit leaves out hidden thinking, so the amount held is only an estimate. */
  open?: true }
export interface ChatBody { messages: { role?: string; content?: unknown }[]; tools?: unknown[] }

/** Less than this is seldom a usable answer, because hidden thinking counts too. */
const useful = 2_000;
/** What a plan, review or answer of the lead can count on when the cap has room for it. */
const roomy = 8_000;
/** Above this providers charge more for the same model, and Pagoda doesn't know how much. */
const longInput = 200_000;
/** Instructions that a provider adds and bills by itself. Tools bring more of them. */
const added = { plain: 500, tools: 2_000 };

/** The most one token can cost, or nothing for a model whose price isn't known. A price is never guessed. */
export function replyPrice(kind: ProviderKind, model: string, own?: Pick<PricedModel, 'rate' | 'price' | 'reply'>): ReplyPrice | undefined {
  if (isLocalProvider(kind)) return;
  const rate = standardRate({ id: '', name: '', url: '', kind, model });
  // Text that the provider puts in its cache can cost more than text it only reads.
  if (rate) return { input: Math.max(rate[0], rate[3] ?? 0), output: rate[2], most: 16_384 };
  const price = own?.price ?? own?.rate, most = Math.min(16_384, own?.reply ?? 8_192);
  if (!price) return;
  if (kind === 'xai') return { ...price, most, open: true };
  if (kind !== 'openrouter') return { ...price, most };
  // OpenRouter picks the server for each request. This keeps it to those that cost no more than the listed price, which is rounded.
  const ceiling = { prompt: price.input + 0.0001, completion: price.output + 0.0001 };
  return { input: ceiling.prompt * 1.25, output: ceiling.completion, most, ceiling };
}

/**
 * The most tokens one picture can count as, for pictures up to 1568 pixels on the longer side. Claude stops at 4,784. Gemini goes by
 * the shape of the picture. Some OpenAI models count eight tiles at 5,667 and 2,833 on top, and other services say nothing better.
 */
export const pictureTokens = (kind: ProviderKind) => kind === 'anthropic' ? 5_000 : kind === 'google' ? 20_000 : 50_000;

/** The request with its pictures taken out, or nothing when it doesn't hold exactly the expected number. */
function withoutPictures(body: ChatBody, expected: number): ChatBody | undefined {
  let found = 0, known = true;
  const messages = body.messages.map(message => {
    const { content } = message;
    if (content == null || typeof content === 'string') return message;
    if (!Array.isArray(content)) { known = false; return message; }
    return { ...message, content: content.map((part: { type?: unknown; text?: unknown }) => {
      if (part?.type === 'image_url') { found++; return { type: 'image_url' }; }
      if (part?.type !== 'text' || typeof part.text !== 'string') known = false;
      return part;
    }) };
  });
  return known && found === expected ? { ...body, messages } : undefined;
}

/** No tokenizer makes more tokens than there are bytes, and the JSON around the text covers what separates the messages. */
const inputTokens = (body: ChatBody) => Buffer.byteLength(JSON.stringify(body)) + (body.tools?.length ? added.tools : added.plain);
const micros = ({ input, output }: ReplyPrice, tokens: number, reply: number) => Math.ceil(tokens * input + reply * output);

/**
 * Fit one request into `left` before it is sent: the most it can cost, and the fields that keep the provider to that.
 * Older messages go first when there is too much text for the known price.
 */
export function limitReply(kind: ProviderKind, body: ChatBody, price: ReplyPrice, left: number, pictures = 0) {
  let { messages } = body;
  // Workers send no pictures. The lead's look at a screenshot sends exactly one.
  const plain = withoutPictures(body, pictures);
  if (!plain) throw new SpendCapError();
  let tokens = inputTokens(plain) + pictures * pictureTokens(kind);
  while (!pictures && tokens > longInput && messages.length > 3) {
    messages = [...messages.slice(0, 1), ...messages.slice(3)];
    tokens = inputTokens({ ...body, messages });
  }
  const room = left - micros(price, tokens, 0);
  const reply = price.output ? Math.min(price.most, Math.floor(room / price.output)) : price.most;
  if (tokens > longInput || !(room >= 0 && reply >= useful)) throw new SpendCapError();
  // Both names include hidden thinking. OpenAI's thinking models refuse the older one.
  return { micros: micros(price, tokens, reply), fields: { ...(messages === body.messages ? {} : { messages }),
    ...(kind === 'openai' || kind === 'groq' ? { max_completion_tokens: reply } : { max_tokens: reply }),
    ...(price.ceiling ? { provider: { max_price: price.ceiling } } : {}) } };
}

/** What to hold for a request of the lead, or nothing when `free` can't buy a useful reply. `usual` is held when the reply needs less. `pictures` is what they count as. */
export function holdFor(price: ReplyPrice, messages: ChatBody['messages'], free: number, usual: number, pictures = 0): number | undefined {
  // The request itself has a few more fields than the messages.
  const tokens = inputTokens({ messages }) + 500 + pictures;
  return tokens > longInput || micros(price, tokens, useful) > free ? undefined : Math.min(free, Math.max(usual, micros(price, tokens, roomy)));
}
