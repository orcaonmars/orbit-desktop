import { expect, it } from 'vitest';
import { holdFor, limitReply, pictureTokens, replyPrice, SpendCapError } from '../src/main/fleet/reply-limit';

const system = { role: 'system', content: 'Work on the goal.' };
const say = (content: string) => ({ role: 'user', content });
const mini = replyPrice('openai', 'gpt-5-mini')!;

it('takes the highest price a token can have, and never makes one up', () => {
  expect(mini).toEqual({ input: 0.25, output: 2, most: 16_384 });
  // Text that this model puts in its cache costs more than text it reads.
  expect(replyPrice('openai', 'gpt-5.6-sol')).toMatchObject({ input: 6.25, output: 30 });
  // Pagoda's own price wins over an entered one.
  expect(replyPrice('openai', 'gpt-5-mini', { rate: { input: 0, output: 0 } })).toEqual(mini);
  expect(replyPrice('mistral', 'devstral', { rate: { input: 2, output: 10 } })).toEqual({ input: 2, output: 10, most: 8192 });
  for (const [kind, model] of [['mistral', 'devstral'], ['openrouter', 'maker/model'], ['custom', 'gpt-5-mini'], ['codex', 'gpt-5-mini'], ['ollama', 'big:cloud'], ['lmstudio', 'x']] as const) expect(replyPrice(kind, model), kind).toBeUndefined();
});

it('holds an amount for xAI but marks it open, because its reply limit leaves out hidden thinking', () => {
  const price = replyPrice('xai', 'grok-4.7', { rate: { input: 2, output: 10 } })!;
  expect(price).toEqual({ input: 2, output: 10, most: 8192, open: true });
  expect(replyPrice('xai', 'grok-4.7')).toBeUndefined();
  expect(limitReply('xai', { messages: [system, say('x')] }, price, 1e6).micros).toBeGreaterThan(0);
});

it('counts every byte of the request as a token, whatever the script, and never lets the total pass what is left', () => {
  for (const text of ['plain words', '回执'.repeat(500), '🧾'.repeat(300), '\u0001"\\\n'.repeat(200)]) for (const left of [6_000, 9_000, 20_000, 1_000_000]) {
    const { micros, fields } = limitReply('openai', { messages: [system, say(text)] }, mini, left), reply = (fields as { max_completion_tokens: number }).max_completion_tokens;
    expect(micros).toBeLessThanOrEqual(left);
    expect(micros).toBeGreaterThanOrEqual(Buffer.byteLength(system.content + text) * mini.input + reply * mini.output);
    expect(reply).toBeGreaterThanOrEqual(2_000);
    expect(reply).toBeLessThanOrEqual(mini.most);
  }
  // Tool definitions are text too, and the provider adds instructions for them.
  const plain = limitReply('openai', { messages: [system, say('x')] }, mini, 1e6).micros;
  expect(limitReply('openai', { messages: [system, say('x')], tools: [{ description: 'y'.repeat(4000) }] }, mini, 1e6).micros).toBeGreaterThan(plain + 5_000 * mini.input);
});

it('stops before sending when a useful reply doesn’t fit, or when the size can’t be known', () => {
  const body = { messages: [system, say('x')] };
  expect(() => limitReply('openai', body, mini, 4_000)).toThrow(SpendCapError);
  expect(() => limitReply('openai', body, mini, -1)).toThrow(SpendCapError);
  expect(() => limitReply('openai', body, mini, NaN)).toThrow(SpendCapError);
  expect(() => limitReply('openai', { messages: [system, { role: 'user', content: [{ type: 'image_url' }] }] }, mini, 1e9)).toThrow(SpendCapError);
  expect(holdFor(mini, body.messages, 4_000, 100)).toBeUndefined();
  // The lead's hold always covers the limit that is worked out from it.
  for (const free of [5_000, 12_000, 1_000_000]) {
    const held = holdFor(mini, body.messages, free, 100)!;
    expect(held).toBeLessThanOrEqual(free);
    expect(limitReply('openai', body, mini, held).micros).toBeLessThanOrEqual(held);
  }
});

it('leaves out the oldest messages before the text gets long enough for another price', () => {
  const turns = Array.from({ length: 8 }, (_, index) => [say(index + '回'.repeat(8_000)), { role: 'assistant', content: index + '执'.repeat(4_000) }]).flat();
  const { micros, fields } = limitReply('openai', { messages: [system, ...turns, say('last')] }, mini, 1e9);
  const { messages } = fields as { messages: { role: string; content: string }[] };
  expect(messages[0]).toBe(system);
  expect(messages[1].role).toBe('user');
  expect(messages.at(-1)!.content).toBe('last');
  expect(Buffer.byteLength(JSON.stringify(messages))).toBeLessThan(200_000);
  expect(messages.length).toBeGreaterThan(8);
  // A question and its answer go together, so the turns stay in order.
  expect(messages.length % 2).toBe(0);
  expect(messages.slice(1, -1).map(item => item.role)).toEqual(messages.slice(1, -1).map((_, index) => index % 2 ? 'assistant' : 'user'));
  expect(messages[2].content.startsWith(messages[1].content[0])).toBe(true);
  expect(micros).toBeLessThanOrEqual(200_000 * mini.input + mini.most * mini.output);
  expect(() => limitReply('openai', { messages: [system, say('x'.repeat(250_000))] }, mini, 1e9)).toThrow(SpendCapError);
});

it('keeps OpenRouter to servers that cost no more than the price it was worked out with', () => {
  const price = replyPrice('openrouter', 'maker/model', { price: { input: 1, output: 4 }, reply: 4_000 })!;
  expect(price.most).toBe(4_000);
  const { micros, fields } = limitReply('openrouter', { messages: [system, say('x')] }, price, 1e6);
  expect(fields).toEqual({ max_tokens: 4_000, provider: { max_price: { prompt: 1.0001, completion: 4.0001 } } });
  expect(micros).toBeGreaterThan(16_000);
});

it('rounds the most a request can cost up, and fits a reply of exactly 2,000 tokens', () => {
  const price = { input: 0.3, output: 0.7, most: 16_384 };
  const body = { messages: [system, say('xyz')] };
  const tokens = Buffer.byteLength(JSON.stringify(body)) + 500;
  const least = Math.ceil(tokens * 0.3 + 2_000 * 0.7);
  expect(limitReply('openai', body, price, least)).toMatchObject({ micros: least, fields: { max_completion_tokens: 2_000 } });
  expect(() => limitReply('openai', body, price, least - 1)).toThrow(SpendCapError);
  // The lead holds for a request only when a useful reply fits.
  const held = Math.ceil((tokens + 500) * 0.3 + 2_000 * 0.7);
  expect(holdFor(price, body.messages, held, 100)).toBe(held);
  expect(holdFor(price, body.messages, held - 1, 100)).toBeUndefined();
});

it('counts a picture as the most the provider can charge for it, and only when one is expected', () => {
  const picture = { role: 'user', content: [{ type: 'text', text: 'Goal' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + 'A'.repeat(900_000) } }] };
  const body = { messages: [system, picture] };
  for (const [kind, tokens] of [['openai', 50_000], ['anthropic', 5_000], ['google', 20_000], ['openrouter', 50_000]] as const) {
    expect(pictureTokens(kind)).toBe(tokens);
    const held = holdFor(mini, [system, say('Goal')], 1e6, 100, tokens)!;
    const { micros } = limitReply(kind, body, mini, held, 1);
    expect(micros).toBeLessThanOrEqual(held);
    expect(micros).toBeGreaterThanOrEqual(tokens * mini.input + 2_000 * mini.output);
  }
  expect(() => limitReply('openai', body, mini, 1e9)).toThrow(SpendCapError);
  expect(() => limitReply('openai', { messages: [system, say('Goal')] }, mini, 1e9, 1)).toThrow(SpendCapError);
  expect(() => limitReply('openai', { messages: [system, { role: 'user', content: [{ type: 'input_audio' }] }] }, mini, 1e9)).toThrow(SpendCapError);
});
