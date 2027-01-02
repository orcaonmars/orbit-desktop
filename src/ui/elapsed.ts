import * as en from './locales/en';
import { message as uiText } from './locale';

const two = (value: number) => String(value).padStart(2, '0');

/** 59s, 1m 05s, 1h 02m 03s. The width only changes when a new unit starts. */
export function elapsedText(ms: number) {
  const seconds = Math.floor(ms / 1000), minutes = Math.floor(seconds / 60), hours = Math.floor(minutes / 60);
  return hours ? uiText(en.elapsed_hours, hours, two(minutes % 60), two(seconds % 60))
    : minutes ? uiText(en.elapsed_minutes, minutes, two(seconds % 60)) : uiText(en.elapsed_seconds, seconds);
}
