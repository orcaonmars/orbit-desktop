import { modelKey } from '../preferences';

/** Models chosen before and starred ones, as their connection and name. Kept in this window's own storage, on this PC. */
export type Choice = [connection: string, model: string];
export const recentLimit = 5;
const recentKey = 'orbit-recent-models', favoriteKey = 'orbit-favorite-models';

function read(key: string, limit: number): Choice[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(saved) ? saved.filter((item): item is Choice => Array.isArray(item) && item.length === 2 && item.every(part => typeof part === 'string' && part && part.length <= 256)).slice(0, limit) : [];
  } catch { return []; }
}
const save = (key: string, choices: Choice[]) => { try { localStorage.setItem(key, JSON.stringify(choices)); } catch { /* The list still works until Pagoda closes. */ } };
const same = ([id, model]: Choice) => { const key = modelKey(id, model); return (other: Choice) => modelKey(...other) === key; };

export const recentModels = () => read(recentKey, recentLimit);
export const favoriteModels = () => read(favoriteKey, 100);
export const isFavorite = (choices: readonly Choice[], choice: Choice) => choices.some(same(choice));

export function rememberModel(...choice: Choice) {
  const known = same(choice);
  save(recentKey, [choice, ...recentModels().filter(other => !known(other))].slice(0, recentLimit));
}
export function toggleFavorite(...choice: Choice): Choice[] {
  const all = favoriteModels(), known = same(choice), next = all.some(known) ? all.filter(other => !known(other)) : [...all, choice].slice(-100);
  save(favoriteKey, next);
  return next;
}
