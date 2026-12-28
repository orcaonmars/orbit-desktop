/** The language that decides which shapes Chinese, Japanese and Korean characters get. */
export function languageOf(text: string): 'en' | 'zh-CN' | 'ja' | 'ko' {
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return 'ja';
  if (/\p{Script=Hangul}/u.test(text)) return 'ko';
  return /\p{Script=Han}/u.test(text) ? 'zh-CN' : 'en';
}
export const asianFont = { en: 'Microsoft YaHei', 'zh-CN': 'Microsoft YaHei', ja: 'Yu Gothic', ko: 'Malgun Gothic' };
