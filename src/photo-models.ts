import { presets, requiresWebSearch, type Connection } from './shared';

// Models whose names say they read images, by provider. Hosted families are matched on their own endpoints;
// local and custom servers are matched on common vision model names. A wrong guess fails on the first group
// with the provider's own "can't read images" message, before any other group is sent.
const local = /vision|(?:^|[-_.:/])vl(?:$|[-_.:\d])|llava|gemma-?[34](?!.*[:-](?:1b|270m)\b)|glm-?4(?:\.\d)?v|minicpm-?v|moondream|pixtral|mistral-small-?3\.[12]|llama-?4|qwen\d(?:\.\d)?-?vl|granite.*vision|internvl/i;
const families: Partial<Record<Connection['kind'], RegExp>> = {
  openai: /^(?:gpt-4o|gpt-4\.1|gpt-5|gpt-6|o3(?!-mini)(?:$|-)|o4(?:$|-))/i,
  anthropic: /^claude-/i,
  google: /^(?:models\/)?gemini-/i,
  mistral: /pixtral|mistral-(?:small|medium|large)/i,
  groq: /llama-4|vision/i,
  xai: /^grok-4/i,
  openrouter: /^(?:openai\/(?:gpt-4o|gpt-4\.1|gpt-5|gpt-6|o3(?!-mini)|o4)|anthropic\/claude|google\/gemini|x-ai\/grok-4|mistralai\/(?:pixtral|mistral-(?:small|medium)))/i,
};

/** True when photo batches can use this connection: a model that reads images, without web search. */
export function photoModel(connection: Connection) {
  if (connection.webSearch || requiresWebSearch(connection.kind, connection.model) || !connection.model.trim()
    || connection.kind === 'codex' || connection.kind === 'deepseek') return false;
  const hosted = families[connection.kind];
  if (hosted) return connection.url === presets[connection.kind].url && hosted.test(connection.model) || local.test(connection.model);
  return local.test(connection.model);
}

/** OpenAI's own endpoint takes strict structured output and high-detail images; other servers get plain JSON. */
export function strictPhotoNotes(connection: Connection) {
  return connection.kind === 'openai' && connection.url === presets.openai.url;
}
