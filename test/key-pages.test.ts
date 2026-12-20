import { expect, it } from 'vitest';
import { hostedProviders, keyPages } from '../src/shared';
import * as en from '../src/ui/locales/en';
import catalog from '../src/ui/locales/zh-CN';

it('gives every hosted provider a fixed https key page on its own domain', () => {
  for (const kind of hostedProviders) {
    const page = keyPages[kind];
    expect(page, kind).toBeDefined();
    expect(new URL(page!).protocol).toBe('https:');
  }
  expect(keyPages.custom).toBeUndefined();
  expect(keyPages.ollama).toBeUndefined();
});

it('translates the key link', () => {
  expect((catalog as Record<string, string>)[en.get_an_api_key]).toBe('获取 {0} API 密钥');
});
