import * as en from './locales/en';
import { message as uiText } from './locale';

export function greeting(date: Date, name?: string): string {
  const hour = date.getHours();
  if (hour < 5 || hour >= 23) return uiText(en.label_still_up);
  const words = hour < 12 ? uiText(en.label_good_morning) : hour < 18 ? uiText(en.label_good_afternoon) : uiText(en.label_good_evening);
  const first = name?.trim().split(/\s+/)[0];
  return first ? uiText(en.label_0_1, words, first) : words;
}
