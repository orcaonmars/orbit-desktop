/** Commands Pagoda blocks by default, whoever approves them. The owner can remove one in Settings. */
export const defaultStops = ['shutdown', 'disk', 'outside', 'gitfolder', 'force', 'wipe', 'registry', 'firewall', 'service',
  'download', 'encoded', 'credentials'] as const;
export type DefaultStop = typeof defaultStops[number];

/** The owner's changes to that list. A default in `off` asks every time instead. */
export interface NeverRun { patterns: string[]; off: DefaultStop[] }

/** What a person types to remove a default. The main process checks it. */
export const removeWord = 'REMOVE';
export const patternLimits = { count: 100, length: 200 } as const;

/** Lower case, single spaces and no quotes, so spelling a command another way doesn't avoid a pattern. */
export const normalCommand = (text: string) => text.toLowerCase().replace(/["'`]/g, '').replace(/\s+/g, ' ').trim();

/**
 * Compares a pattern with one command. `*` stands for any text. A match starts at the beginning of the command and ends
 * between two words. It only ever moves forward, so no pattern can hang the app.
 */
export function matchesPattern(pattern: string, command: string): boolean {
  const pieces = pattern.split('*');
  let at = 0;
  for (const [index, piece] of pieces.entries()) {
    if (!piece) continue;
    const last = index === pieces.length - 1;
    for (;;) {
      const found = index ? command.indexOf(piece, at) : command.startsWith(piece) ? 0 : -1;
      if (found < 0) return false;
      const end = found + piece.length;
      if (!last || end === command.length || command[end] === ' ') { at = end; break; }
      if (!index) return false;
      at = found + 1;
    }
  }
  return true;
}

/** A pattern ready to save. Throws a plain sentence when it can't be used. */
export function cleanPattern(value: unknown): string {
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/.test(value)) throw new Error('Write the pattern on one line.');
  const pattern = normalCommand(value).replace(/\*+/g, '*');
  if (pattern.length > patternLimits.length) throw new Error('Use a pattern of up to 200 characters.');
  // One letter or a lone star would stop nearly every command.
  if (!/[\p{L}\p{N}]{2}/u.test(pattern)) throw new Error('Use at least two letters or digits together.');
  return pattern;
}

const isStop = (value: unknown): value is DefaultStop => defaultStops.some(item => item === value);

/** One change to the list. Removing a default needs the typed word. Adding to the list, or putting a default back, does not. */
export function editNeverRun(rules: NeverRun, action: unknown, value: unknown, typed?: unknown): NeverRun {
  if (action === 'add') {
    const pattern = cleanPattern(value);
    if (rules.patterns.includes(pattern)) throw new Error('This pattern is already on the list.');
    if (rules.patterns.length >= patternLimits.count) throw new Error('The list holds 100 patterns. Remove one first.');
    return { ...rules, patterns: [...rules.patterns, pattern] };
  }
  if (action === 'drop') return { ...rules, patterns: rules.patterns.filter(item => item !== value) };
  if (action !== 'off' && action !== 'on' || !isStop(value)) throw new Error('Choose a command from the list.');
  if (action === 'off' && typed !== removeWord) throw new Error('Type REMOVE to confirm.');
  const off = rules.off.filter(item => item !== value);
  return { ...rules, off: action === 'on' ? off : [...off, value] };
}

/** Reads a saved list. Whatever can't be read leaves the defaults on. */
export function savedNeverRun(value: unknown): { rules: NeverRun; damaged: boolean } {
  const rules: NeverRun = { patterns: [], off: [] };
  if (!value || typeof value !== 'object') return { rules, damaged: true };
  const { patterns, off } = value as Record<string, unknown>;
  let damaged = !Array.isArray(patterns) || !Array.isArray(off);
  for (const item of Array.isArray(patterns) ? patterns.slice(0, patternLimits.count) : []) {
    try { const pattern = cleanPattern(item); if (!rules.patterns.includes(pattern)) rules.patterns.push(pattern); } catch { damaged = true; }
  }
  for (const item of Array.isArray(off) ? off : []) {
    if (!isStop(item)) damaged = true;
    else if (!rules.off.includes(item)) rules.off.push(item);
  }
  return { rules, damaged };
}
