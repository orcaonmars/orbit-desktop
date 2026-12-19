import * as en from './locales/en';
import { message as uiText } from './locale';

/** The gold moon tracks local time on the exposed part of the second ring.
 * Positions are in planet.svg coordinates, before the shared -13° tilt. */
export function moonPosition(date: Date) {
  const minutes = date.getHours() * 60 + date.getMinutes();
  const night = minutes < 360 || minutes >= 1080;
  const progress = ((minutes + 360) % 720) / 720;
  const angle = 2 * Math.PI * ((night ? 0.59 : 0.09) + 0.06 * progress);
  return { x: 100 + 85 * Math.cos(angle), y: 66 + 23 * Math.sin(angle) };
}

export function greeting(date: Date, name?: string): string {
  const hour = date.getHours();
  if (hour < 5 || hour >= 23) return uiText(en.label_still_up);
  const words = hour < 12 ? uiText(en.label_good_morning) : hour < 18 ? uiText(en.label_good_afternoon) : uiText(en.label_good_evening);
  const first = name?.trim().split(/\s+/)[0];
  return first ? uiText(en.label_0_1, words, first) : words;
}
