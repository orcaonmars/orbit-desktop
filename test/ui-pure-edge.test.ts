import { describe, expect, it } from 'vitest';
import { shouldShowJumpToLatest } from '../src/ui/chat-scroll';
import { toCsv } from '../src/ui/csv';
import { shortcut, shortcuts } from '../src/ui/shortcuts';
import { localVoice, speakable } from '../src/ui/speech';

const shortcutRows = Object.values(shortcuts).flatMap(({ keys, label }) => keys.map(name => [name, label] as const));

const key = (value: string, extra: Partial<KeyboardEvent> = {}) =>
  ({ key: value, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, isComposing: false, ...extra });

describe('keyboard shortcuts edge cases', () => {
  it('ignores keys while composing or with Alt or Meta held', () => {
    expect(shortcut(key('n', { ctrlKey: true, isComposing: true }))).toBeUndefined();
    expect(shortcut(key('n', { ctrlKey: true, altKey: true }))).toBeUndefined();
    expect(shortcut(key('Escape', { metaKey: true }))).toBeUndefined();
  });

  it('treats letters case-insensitively and checks Shift', () => {
    expect(shortcut(key('N', { ctrlKey: true, shiftKey: true }))).toBe('new-task');
    expect(shortcut(key('K', { ctrlKey: true }))).toBe('palette');
    expect(shortcut(key('k', { ctrlKey: true, shiftKey: true }))).toBeUndefined();
    expect(shortcut(key(':', { ctrlKey: true, shiftKey: true }))).toBe('copy-reply');
    expect(shortcut(key(' ', { ctrlKey: true, shiftKey: true }))).toBe('voice');
    expect(shortcut(key(' ', { ctrlKey: true }))).toBeUndefined();
  });

  it('only uses the up arrow and Escape without Ctrl', () => {
    expect(shortcut(key('ArrowUp'))).toBe('edit-last');
    expect(shortcut(key('ArrowUp', { shiftKey: true }))).toBeUndefined();
    expect(shortcut(key('ArrowUp', { ctrlKey: true }))).toBeUndefined();
    expect(shortcut(key('Escape', { ctrlKey: true }))).toBeUndefined();
    expect(shortcut(key('n'))).toBeUndefined();
  });

  it('lists each key combination once', () => {
    const keys = shortcutRows.map(([combo]) => combo);
    expect(new Set(keys).size).toBe(keys.length);
    expect(shortcutRows.every(([, label]) => label.length > 0)).toBe(true);
  });
});

describe('jump to latest edge cases', () => {
  it('shows the button only past the 120 pixel threshold', () => {
    expect(shouldShowJumpToLatest({ scrollHeight: 1000, clientHeight: 500, scrollTop: 380 }, true)).toBe(false);
    expect(shouldShowJumpToLatest({ scrollHeight: 1000, clientHeight: 500, scrollTop: 379 }, true)).toBe(true);
    expect(shouldShowJumpToLatest({ scrollHeight: 1000, clientHeight: 500, scrollTop: 0 }, false)).toBe(false);
  });

  it('handles overscroll and non-finite numbers', () => {
    expect(shouldShowJumpToLatest({ scrollHeight: 1000, clientHeight: 500, scrollTop: 900 }, true)).toBe(false);
    expect(shouldShowJumpToLatest({ scrollHeight: Number.NaN, clientHeight: 500, scrollTop: 0 }, true)).toBe(false);
    expect(shouldShowJumpToLatest({ scrollHeight: Infinity, clientHeight: 500, scrollTop: 0 }, true)).toBe(false);
  });
});

describe('table CSV edge cases', () => {
  const table = (rows: (string | null)[][]) => ({ rows: rows.map(cells => ({ cells: cells.map(textContent => ({ textContent })) })) });

  it('quotes commas, quotes and line breaks and leaves other text alone', () => {
    expect(toCsv(table([['a', 'b,c'], ['say "hi"', 'line\nbreak'], ['cr\r', 'plain; text']])))
      .toBe('a,"b,c"\r\n"say ""hi""","line\nbreak"\r\n"cr\r",plain; text');
  });

  it('writes null cells as empty and handles empty tables and ragged rows', () => {
    expect(toCsv(table([[null, 'x'], ['only']]))).toBe(',x\r\nonly');
    expect(toCsv(table([]))).toBe('');
    expect(toCsv(table([[]]))).toBe('');
  });
});

describe('speech edge cases', () => {
  it('reads Markdown as plain words and skips code and tables', () => {
    expect(speakable('# Title\n\nSome **bold** and _em_ and ~~old~~ and `code`.')).toBe('Title\nSome bold and em and old and code.');
    expect(speakable('```js\nlet x = 1;\n```')).toBe('code block omitted');
    expect(speakable('| a | b |\n| - | - |\n| 1 | 2 |')).toBe('table omitted');
    expect(speakable('![a cat](cat.png) [link text](https://example.com)')).toBe('a cat link text');
    expect(speakable('- one\n- two\n\n> quoted')).toBe('one\ntwo\nquoted');
    expect(speakable('<b>html</b>')).toBe('html');
    expect(speakable('')).toBe('');
  });

  it('picks a local voice by exact language, then base language, then any', () => {
    const voice = (lang: string, localService = true) => ({ lang, localService } as SpeechSynthesisVoice);
    const voices = [voice('en-GB', false), voice('fr-FR'), voice('en-AU'), voice('en-US')];
    expect(localVoice(voices, 'EN-us')?.lang).toBe('en-US');
    expect(localVoice(voices, 'en-GB')?.lang).toBe('en-AU');
    expect(localVoice(voices, 'de-DE')?.lang).toBe('fr-FR');
    expect(localVoice([voice('en-US', false)], 'en-US')).toBeUndefined();
    expect(localVoice([], 'en-US')).toBeUndefined();
  });
});
