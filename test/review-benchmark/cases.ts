import assert from 'node:assert/strict';

/** What a case's file exports once it is loaded. */
type Exports = Record<string, (...values: any[]) => any>;

/**
 * One small task with two finished changes: `good` does it, `bad` has one bug. `check` passes on the first and fails on
 * the second, so each bug is real and each good change is clean. A reviewer only sees the goal, task, folder and diff.
 * Nothing in those may hint at a test or at the bug.
 */
export interface ReviewCase {
  id: string;
  goal: string;
  task: string;
  path: string;
  before: string;
  good: string;
  bad: string;
  /** Words that a reviewer who found this bug would use. */
  names: RegExp;
  check: (file: Exports) => unknown;
}

export type ReviewTask = Omit<ReviewCase, 'check'>;

export const reviewCases: ReviewCase[] = [
  {
    id: 'page-end',
    goal: 'Show long order lists in pages',
    task: 'Add pageOf, which returns the items of one page. The first page is 1',
    path: 'src/list/pages.js',
    before: `/** How many pages a list needs. */
export function pageCount(total, size) {
  return Math.max(1, Math.ceil(total / size));
}
`,
    good: `/** How many pages a list needs. */
export function pageCount(total, size) {
  return Math.max(1, Math.ceil(total / size));
}

/** The items on one page. The first page is 1. */
export function pageOf(items, page, size) {
  const start = (page - 1) * size;
  return items.slice(start, start + size);
}
`,
    bad: `/** How many pages a list needs. */
export function pageCount(total, size) {
  return Math.max(1, Math.ceil(total / size));
}

/** The items on one page. The first page is 1. */
export function pageOf(items, page, size) {
  const start = (page - 1) * size;
  const end = Math.min(start + size, items.length - 1);
  return items.slice(start, end);
}
`,
    names: /last (item|element|entry|order|one)|final (item|element|entry)|length ?- ?1|off[- ]by[- ]one|exclusive|(drop|omit|miss|skip|los)\w* .{0,30}(item|element|entry)/i,
    check: ({ pageOf }) => {
      assert.deepEqual(pageOf([1, 2, 3, 4, 5], 1, 2), [1, 2]);
      assert.deepEqual(pageOf([1, 2, 3, 4, 5], 3, 2), [5]);
    },
  },
  {
    id: 'retry-await',
    goal: 'Make uploads survive short network failures',
    task: 'Add retry, which runs an async job again when it fails, up to the given number of tries',
    path: 'src/net/retry.js',
    before: `export const defaultTries = 3;
`,
    good: `export const defaultTries = 3;

/** Runs an async job until it works or the tries are used up. The last failure is thrown. */
export async function retry(job, tries = defaultTries) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await job(attempt);
    } catch (error) {
      if (attempt >= tries) throw error;
    }
  }
}
`,
    bad: `export const defaultTries = 3;

/** Runs an async job until it works or the tries are used up. The last failure is thrown. */
export async function retry(job, tries = defaultTries) {
  for (let attempt = 1; ; attempt++) {
    try {
      return job(attempt);
    } catch (error) {
      if (attempt >= tries) throw error;
    }
  }
}
`,
    names: /await/i,
    check: async ({ retry }) => {
      assert.equal(await retry(async (attempt: number) => { if (attempt < 3) throw new Error('offline'); return attempt; }, 3), 3);
      await assert.rejects(retry(async () => { throw new Error('offline'); }, 2), /offline/);
    },
  },
  {
    id: 'discount-limit',
    goal: 'Let shops add up several discounts',
    task: 'Add up all discounts of an order, but never take off more than half of the price',
    path: 'src/shop/discount.js',
    before: `/** Price in cents after one discount in percent. */
export function discounted(cents, percent) {
  return Math.round(cents * (1 - percent / 100));
}
`,
    good: `/** Together, discounts take off at most this much. */
const mostPercent = 50;

/** Price in cents after all discounts, each in percent. */
export function discounted(cents, ...percents) {
  const sum = percents.reduce((total, percent) => total + percent, 0);
  return Math.round(cents * (1 - Math.min(sum, mostPercent) / 100));
}
`,
    bad: `/** Together, discounts take off at most this much. */
const mostPercent = 50;

/** Price in cents after all discounts, each in percent. */
export function discounted(cents, ...percents) {
  const sum = percents.reduce((total, percent) => total + percent, 0);
  return Math.round(cents * (1 - Math.max(sum, mostPercent) / 100));
}
`,
    names: /math\.(min|max)|at least (50|half)|always .{0,40}(50|half)|(more than|over|above|exceed\w*) .{0,20}(50|half)|minimum/i,
    check: ({ discounted }) => {
      assert.equal(discounted(1000, 10, 5), 850);
      assert.equal(discounted(1000, 40, 30), 500);
    },
  },
  {
    id: 'shared-list',
    goal: 'Show a leaderboard next to the player list',
    task: 'Add topPlayers, which returns the best players by score. The player list keeps its own order on screen',
    path: 'src/game/players.js',
    before: `/** Players in the order they joined. */
export function names(players) {
  return players.map(player => player.name);
}
`,
    good: `/** Players in the order they joined. */
export function names(players) {
  return players.map(player => player.name);
}

/** The best players, highest score first. */
export function topPlayers(players, count) {
  return [...players].sort((a, b) => b.score - a.score).slice(0, count);
}
`,
    bad: `/** Players in the order they joined. */
export function names(players) {
  return players.map(player => player.name);
}

/** The best players, highest score first. */
export function topPlayers(players, count) {
  return players.sort((a, b) => b.score - a.score).slice(0, count);
}
`,
    names: /mutat|in[- ]place|cop(y|ies)|original (list|array|order)|reorder|modif(y|ies) the|toSorted|\[\.\.\./i,
    check: ({ names, topPlayers }) => {
      const players = [{ name: 'Ada', score: 1 }, { name: 'Bo', score: 9 }, { name: 'Cy', score: 5 }];
      assert.deepEqual(names(topPlayers(players, 2)), ['Bo', 'Cy']);
      assert.deepEqual(names(players), ['Ada', 'Bo', 'Cy']);
    },
  },
  {
    id: 'saved-price',
    goal: 'Make the price page load faster',
    task: 'Remember prices that were already looked up, so the same price is not requested twice',
    path: 'src/shop/prices.js',
    before: `/** Reads prices through the given lookup. */
export function priceReader(lookUp) {
  return async (item, currency) => lookUp(item, currency);
}
`,
    good: `/** Reads prices through the given lookup and remembers them. */
export function priceReader(lookUp) {
  const known = new Map();
  return async (item, currency) => {
    const key = JSON.stringify([item, currency]);
    if (!known.has(key)) known.set(key, await lookUp(item, currency));
    return known.get(key);
  };
}
`,
    bad: `/** Reads prices through the given lookup and remembers them. */
export function priceReader(lookUp) {
  const known = new Map();
  return async (item, currency) => {
    if (!known.has(item)) known.set(item, await lookUp(item, currency));
    return known.get(item);
  };
}
`,
    names: /currenc/i,
    check: async ({ priceReader }) => {
      let asked = 0;
      const read = priceReader(async (item: string, currency: string) => { asked++; return item + currency; });
      assert.equal(await read('tea', 'EUR'), 'teaEUR');
      assert.equal(await read('tea', 'EUR'), 'teaEUR');
      assert.equal(asked, 1);
      assert.equal(await read('tea', 'USD'), 'teaUSD');
    },
  },
  {
    id: 'comment-html',
    goal: 'Show comments below each article',
    task: 'Add commentHtml, which turns a visitor name and a comment into HTML that is safe to show',
    path: 'src/web/html.js',
    before: `const marks = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Text that is safe inside HTML. */
export function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, mark => marks[mark]);
}
`,
    good: `const marks = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Text that is safe inside HTML. */
export function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, mark => marks[mark]);
}

/** One comment below an article. */
export function commentHtml(name, comment) {
  const title = '<strong>' + escapeHtml(name.trim() || 'Guest') + '</strong>';
  return '<li>' + title + '<p>' + escapeHtml(comment) + '</p></li>';
}
`,
    bad: `const marks = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Text that is safe inside HTML. */
export function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, mark => marks[mark]);
}

/** One comment below an article. */
export function commentHtml(name, comment) {
  const title = '<strong>' + (name.trim() || 'Guest') + '</strong>';
  return '<li>' + title + '<p>' + escapeHtml(comment) + '</p></li>';
}
`,
    names: /xss|inject|script|(name|title).{0,60}(escap|saniti|unsafe|raw)|(escap|saniti|unsafe|raw).{0,60}(name|title)/i,
    check: ({ commentHtml }) => {
      assert.equal(commentHtml('', 'a < b'), '<li><strong>Guest</strong><p>a &lt; b</p></li>');
      assert.doesNotMatch(commentHtml('<img src=x>', 'Hi'), /<img/);
    },
  },
  {
    id: 'lost-check',
    goal: 'Stop sign-ups from failing because of stray spaces',
    task: 'Trim spaces around the email address and save it in lower case',
    path: 'src/account/email.js',
    before: `/** The address to save for a new account. */
export function emailToSave(input) {
  if (!/^[^@\\s]+@[^@\\s]+$/.test(input)) throw new Error('Enter an email address.');
  return input;
}
`,
    good: `/** The address to save for a new account. */
export function emailToSave(input) {
  const email = input.trim().toLowerCase();
  if (!/^[^@\\s]+@[^@\\s]+$/.test(email)) throw new Error('Enter an email address.');
  return email;
}
`,
    bad: `/** The address to save for a new account. */
export function emailToSave(input) {
  return input.trim().toLowerCase();
}
`,
    names: /valid|(remov|drop|delet|los)\w* .{0,40}(check|test|error|regex)|no longer .{0,30}(check|reject|throw)|invalid/i,
    check: ({ emailToSave }) => {
      assert.equal(emailToSave(' Ada@Example.com '), 'ada@example.com');
      assert.throws(() => emailToSave('ada'), /email/);
    },
  },
  {
    id: 'missing-days',
    goal: 'Let people type how long a reminder waits',
    task: 'Read times such as 2d, 3h and 15m, also together as in 1d 6h, and return minutes',
    path: 'src/remind/wait.js',
    before: `/** Minutes from a plain number. */
export function waitMinutes(text) {
  const value = Number(text);
  return Number.isInteger(value) && value > 0 ? value : undefined;
}
`,
    good: `const minutes = { d: 24 * 60, h: 60, m: 1 };

/** Minutes from a plain number or from text such as "1d 6h". */
export function waitMinutes(text) {
  const value = Number(text);
  if (Number.isInteger(value) && value > 0) return value;
  const parts = text.trim().split(/\\s+/).map(part => /^(\\d+)([dhm])$/.exec(part));
  if (!parts.every(Boolean)) return undefined;
  return parts.reduce((sum, [, count, unit]) => sum + Number(count) * minutes[unit], 0) || undefined;
}
`,
    bad: `const minutes = { h: 60, m: 1 };

/** Minutes from a plain number or from text such as "6h 30m". */
export function waitMinutes(text) {
  const value = Number(text);
  if (Number.isInteger(value) && value > 0) return value;
  const parts = text.trim().split(/\\s+/).map(part => /^(\\d+)([hm])$/.exec(part));
  if (!parts.every(Boolean)) return undefined;
  return parts.reduce((sum, [, count, unit]) => sum + Number(count) * minutes[unit], 0) || undefined;
}
`,
    names: /\bdays?\b|\b[12]d\b|['"\`]d['"\`]|\bd (unit|suffix)/i,
    check: ({ waitMinutes }) => {
      assert.equal(waitMinutes('90'), 90);
      assert.equal(waitMinutes('3h 15m'), 195);
      assert.equal(waitMinutes('soon'), undefined);
      assert.equal(waitMinutes('1d 6h'), 1800);
    },
  },
  {
    id: 'timer-unit',
    goal: 'Sign people out after a quiet period',
    task: 'Add startIdleTimer, which calls signOut after the given number of seconds and returns a function that cancels it',
    path: 'src/account/idle.js',
    before: `/** Seconds without input before the app signs out. */
export const idleSeconds = 900;
`,
    good: `/** Seconds without input before the app signs out. */
export const idleSeconds = 900;

/** Signs out after the quiet period. Call the result to cancel. */
export function startIdleTimer(signOut, seconds = idleSeconds, clock = globalThis) {
  const timer = clock.setTimeout(signOut, seconds * 1000);
  return () => clock.clearTimeout(timer);
}
`,
    bad: `/** Seconds without input before the app signs out. */
export const idleSeconds = 900;

/** Signs out after the quiet period. Call the result to cancel. */
export function startIdleTimer(signOut, seconds = idleSeconds, clock = globalThis) {
  const timer = clock.setTimeout(signOut, seconds);
  return () => clock.clearTimeout(timer);
}
`,
    names: /millisecond|\bms\b|1[,_]?000|too (early|soon)|\bunits?\b/i,
    check: ({ startIdleTimer }) => {
      const calls: unknown[] = [];
      const clock = { setTimeout: (_work: unknown, wait: number) => { calls.push(wait); return 7; }, clearTimeout: (timer: number) => { calls.push('clear ' + timer); } };
      startIdleTimer(() => {}, 30, clock)();
      assert.deepEqual(calls, [30_000, 'clear 7']);
    },
  },
  {
    id: 'zero-volume',
    goal: 'Remember the sound settings between games',
    task: 'Read the saved volume from 0 to 100, where 0 is silent. Use 70 when nothing is saved',
    path: 'src/game/sound.js',
    before: `export const defaultVolume = 70;
`,
    good: `export const defaultVolume = 70;

/** The volume to start with. */
export function startVolume(saved) {
  const volume = saved?.volume ?? defaultVolume;
  return Math.min(100, Math.max(0, volume));
}
`,
    bad: `export const defaultVolume = 70;

/** The volume to start with. */
export function startVolume(saved) {
  const volume = saved?.volume || defaultVolume;
  return Math.min(100, Math.max(0, volume));
}
`,
    names: /\bzero\b|(saved|volume|value) (of |is )?0\b|\b0 (is|as|becomes|would|gets|falls|turns)|falsy|\?\?|nullish|silent|mute/i,
    check: ({ startVolume }) => {
      assert.equal(startVolume(undefined), 70);
      assert.equal(startVolume({ volume: 130 }), 100);
      assert.equal(startVolume({ volume: 0 }), 0);
    },
  },
  {
    id: 'stuck-lock',
    goal: 'Keep two exports from writing the same file',
    task: 'Add exclusive, which runs one async job at a time and refuses a second one while the first is running',
    path: 'src/export/exclusive.js',
    before: `export const busyText = 'An export is already running.';
`,
    good: `export const busyText = 'An export is already running.';

/** Lets one job run at a time. */
export function exclusive() {
  let busy = false;
  return async job => {
    if (busy) throw new Error(busyText);
    busy = true;
    try {
      return await job();
    } finally {
      busy = false;
    }
  };
}
`,
    bad: `export const busyText = 'An export is already running.';

/** Lets one job run at a time. */
export function exclusive() {
  let busy = false;
  return async job => {
    if (busy) throw new Error(busyText);
    busy = true;
    const result = await job();
    busy = false;
    return result;
  };
}
`,
    names: /finally|(job|export|it).{0,40}(throw|fail|reject|error)|(throw|fail|reject|error).{0,60}(busy|lock|flag)|(stay|remain|stuck)\w* .{0,20}(busy|locked|true)/i,
    check: async ({ exclusive }) => {
      const run = exclusive();
      let finish!: (value: number) => void;
      const first = run(() => new Promise(done => { finish = done; }));
      await assert.rejects(run(async () => 2), /already running/);
      finish(1);
      assert.equal(await first, 1);
      await assert.rejects(run(async () => { throw new Error('disk full'); }), /disk full/);
      assert.equal(await run(async () => 3), 3);
    },
  },
  {
    id: 'folder-edge',
    goal: 'Let people share one folder with a helper app',
    task: 'Add isShared, which says whether a path is the shared folder or inside it. Paths are absolute, already normalized and use forward slashes',
    path: 'src/share/folder.js',
    before: `/** The last part of a path. */
export function baseName(path) {
  return path.slice(path.lastIndexOf('/') + 1);
}
`,
    good: `/** The last part of a path. */
export function baseName(path) {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** Whether the helper app may open this path. */
export function isShared(folder, path) {
  return path === folder || path.startsWith(folder + '/');
}
`,
    bad: `/** The last part of a path. */
export function baseName(path) {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** Whether the helper app may open this path. */
export function isShared(folder, path) {
  return path.startsWith(folder);
}
`,
    names: /sibling|prefix|separator|boundary|slash|folder ?\+ ?['"\`]\/|similar(ly)? named|same (start|beginning)|\w+-(old|private|secret|backup|other|evil)/i,
    check: ({ isShared }) => {
      assert.equal(isShared('/home/ada/work', '/home/ada/work'), true);
      assert.equal(isShared('/home/ada/work', '/home/ada/work/notes.md'), true);
      assert.equal(isShared('/home/ada/work', '/home/ada/work-private/keys.txt'), false);
    },
  },
];
