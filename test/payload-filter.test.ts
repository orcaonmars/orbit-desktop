import { expect, it } from 'vitest';
// @ts-expect-error The packaging script is plain JavaScript.
import { includeInPayload } from '../scripts/payload-filter.mjs';

it('keeps only the English and Simplified Chinese Chromium locale packs', () => {
  const runtime = 'C:/cache/electron/';
  expect(includeInPayload(runtime + 'locales')).toBe(true);
  expect(includeInPayload(runtime + 'locales/en-US.pak')).toBe(true);
  expect(includeInPayload(runtime + 'locales/zh-CN.pak')).toBe(true);
  for (const dropped of ['de.pak', 'fr.pak', 'zh-TW.pak', 'en-GB.pak']) expect(includeInPayload(runtime + 'locales/' + dropped)).toBe(false);
  expect(includeInPayload(runtime + 'resources.pak')).toBe(true);
  expect(includeInPayload(runtime + 'default_app.asar')).toBe(false);
  expect(includeInPayload('dist/ui/locales/zh-CN.js')).toBe(true);
});
