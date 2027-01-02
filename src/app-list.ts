const name = /^[\p{L}\p{N} _.()&+-]{1,60}$/u;

/** One app, however it was written. */
export function appKey(value: string) {
  return value.trim().toLowerCase().replace(/\.exe$/, '');
}

/** One entry per line or comma. Keeps up to 40 short names; anything else is dropped. */
export function appList(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[\n,]/) : [];
  const seen = new Set<string>();
  const list: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const entry = item.trim();
    if (!entry || !name.test(entry) || seen.has(appKey(entry))) continue;
    seen.add(appKey(entry));
    list.push(entry);
    if (list.length === 40) break;
  }
  return list;
}
