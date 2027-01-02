import { expect, it } from 'vitest';
import { openRouterAppHeaders } from '../src/main/provider';

it('sends Pagoda attribution to OpenRouter only', () => {
  expect(openRouterAppHeaders('https://openrouter.ai/api/v1/chat/completions'))
    .toEqual({ 'HTTP-Referer': 'https://github.com/orcaonmars/orbit-desktop', 'X-Title': 'Pagoda' });
  for (const other of ['https://api.openai.com/v1', 'https://openrouter.ai.evil.example/v1', 'http://openrouter.ai/v1', 'not a url'])
    expect(openRouterAppHeaders(other), other).toEqual({});
});
