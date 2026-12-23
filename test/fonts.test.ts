import { describe, expect, it } from 'vitest';
import { codeFonts, defaultCodeStack, defaultUiStack, fontStack, fontVariables, fontsFor, interfaceFonts, sanitizeFontName } from '../src/preferences';
import { decodeHistory } from '../src/main/history-codec';

describe('font names', () => {
  it('keeps letters, digits, spaces and hyphens', () => {
    expect(sanitizeFontName('Segoe UI')).toBe('Segoe UI');
    expect(sanitizeFontName('  Fira   Code-Retina 2 ')).toBe('Fira Code-Retina 2');
    for (const name of [...interfaceFonts, ...codeFonts]) expect(sanitizeFontName(name)).toBe(name);
  });

  it('rejects anything that could escape a quoted CSS string', () => {
    for (const bad of ['Arial"; color:red', "Arial'", 'Arial;}', 'a\\22', 'url(x)', 'Font/*', 'A<b>', 'Arial,serif', 'Ärial', '-Arial', '', '   ', 'a\nb'])
      expect(sanitizeFontName(bad), bad).toBeUndefined();
    expect(sanitizeFontName(42)).toBeUndefined();
    expect(sanitizeFontName(undefined)).toBeUndefined();
  });

  it('limits names to 64 characters', () => {
    expect(sanitizeFontName('a'.repeat(64))).toBe('a'.repeat(64));
    expect(sanitizeFontName('a'.repeat(65))).toBeUndefined();
  });
});

describe('font stacks', () => {
  it('quotes the chosen font in front of the default stack', () => {
    expect(fontStack('Calibri', defaultUiStack)).toBe('"Calibri", ' + defaultUiStack);
    expect(fontStack(undefined, defaultCodeStack)).toBe(defaultCodeStack);
    expect(fontStack('x"; }', defaultCodeStack)).toBe(defaultCodeStack);
  });

  it('builds CSS variables and leaves defaults to the stylesheet', () => {
    expect(fontVariables(undefined)).toEqual({ '--ui-font': undefined, '--code-font': undefined, '--code-size': undefined });
    const vars = fontVariables({ ui: 'Georgia', code: 'Consolas', codeSize: 15 });
    expect(vars['--ui-font']).toBe('"Georgia", ' + defaultUiStack);
    expect(vars['--code-font']).toBe('"Consolas", ' + defaultCodeStack);
    expect(vars['--code-size']).toBe('15px');
  });
});

describe('saved font choices', () => {
  it('drops invalid or unknown values', () => {
    expect(fontsFor(null)).toEqual({});
    expect(fontsFor([])).toEqual({});
    expect(fontsFor({ ui: 'Calibri', code: 'bad;font', codeSize: 99, extra: 1 })).toEqual({ ui: 'Calibri' });
    expect(fontsFor({ code: 'Cascadia Mono', codeSize: 13 })).toEqual({ code: 'Cascadia Mono', codeSize: 13 });
  });

  it('migrates history saved before font choices existed', () => {
    const old = decodeHistory(JSON.stringify({ theme: 'dark', threads: [] }));
    expect(old.data.fonts).toEqual({});
    const saved = decodeHistory(JSON.stringify({ theme: 'dark', threads: [], fonts: { ui: 'Segoe UI', code: '"}body{', codeSize: 14 } }));
    expect(saved.data.fonts).toEqual({ ui: 'Segoe UI', codeSize: 14 });
  });
});
