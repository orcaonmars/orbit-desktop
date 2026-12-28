/** How well a name answers what was typed. Higher is better, and nothing when a letter is missing. */
export function matchScore(name: string, typed: string): number | undefined {
  const text = name.toLowerCase(), query = typed.trim().toLowerCase();
  if (!query) return 0;
  const at = text.indexOf(query);
  if (at >= 0) return (at === 0 ? 400 : /[\s/(-]/.test(text[at - 1]) ? 300 : 200) - text.length / 100;
  // The letters in order, each run starting a word or going on from the letter before.
  let from = 0, jumps = 0;
  for (const letter of query.replace(/\s+/g, '')) {
    let next = from;
    if (text[next] !== letter || from === 0) {
      next = [...text].findIndex((item, index) => index >= from && item === letter && (index === 0 || /[\s/(-]/.test(text[index - 1])));
      if (next < 0) return undefined;
      jumps++;
    }
    from = next + 1;
  }
  return 100 - jumps * 10 - text.length / 100;
}

export interface Found<T> { item: T; alias?: string; score: number }

/** The actions that answer what was typed, best first. An action found by another word for it says which one. */
export function findActions<T extends { label: string; words?: string }>(items: readonly T[], typed: string): Found<T>[] {
  return items.flatMap(item => {
    const own = matchScore(item.label, typed);
    if (own !== undefined) return [{ item, score: own }];
    const other = (item.words ?? '').split(/[,，、]\s*/).filter(Boolean)
      .map(alias => ({ item, alias, score: (matchScore(alias, typed) ?? 0) - 50 })).sort((a, b) => b.score - a.score)[0];
    return other && other.score > 0 ? [other] : [];
  }).sort((a, b) => b.score - a.score);
}
