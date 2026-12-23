import { describe, expect, it } from 'vitest';
import { codeFonts, codeSizes, defaultCodeStack, defaultUiStack, fontNameLimit, fontStack, fontVariables, fontsFor, interfaceFonts, sanitizeFontName } from '../src/preferences';

describe('font names outside the offered list', () => {
  it('accepts a safe name that is not in either list, since owners may have other fonts installed', () => {
    for (const name of ['Fira Code', 'JetBrains Mono', 'Noto Sans 2', 'X']) {
      expect([...interfaceFonts, ...codeFonts] as string[]).not.toContain(name);
      expect(sanitizeFontName(name)).toBe(name);
    }
  });

  it('keeps a code font used for the interface and the other way round', () => {
    expect(fontsFor({ ui: 'Consolas', code: 'Georgia' })).toEqual({ ui: 'Consolas', code: 'Georgia' });
  });

  it('refuses tabs, non-breaking and other unicode spaces, and non-ASCII letters', () => {
    for (const bad of ['Segoe\tUI', 'Segoe UI', 'Segoe UI', 'Ｓegoe', 'Calibri​', 'Fönt', '字体', 'Emoji 🙂'])
      expect(sanitizeFontName(bad), JSON.stringify(bad)).toBeUndefined();
  });

  it('refuses names that start with a space-collapsed hyphen or contain CSS punctuation', () => {
    for (const bad of ['  -x', 'a_b', 'a.b', 'a!b', 'a@b', 'a#b', 'a(b', 'a{b', 'a`b', 'a&b'])
      expect(sanitizeFontName(bad), bad).toBeUndefined();
  });

  it('measures the limit after trimming and collapsing spaces', () => {
    expect(sanitizeFontName('   ' + 'a'.repeat(fontNameLimit) + '   ')).toBe('a'.repeat(fontNameLimit));
    expect(sanitizeFontName('a' + ' '.repeat(100) + 'b')).toBe('a b');
    expect(sanitizeFontName(' '.repeat(200) + 'a')).toBe('a');
    // Raw input longer than 256 characters is refused before any trimming.
    expect(sanitizeFontName(' '.repeat(256) + 'a')).toBeUndefined();
  });

  it('refuses values that are not strings', () => {
    for (const bad of [null, 12, true, ['Arial'], { name: 'Arial' }, Symbol('x')]) expect(sanitizeFontName(bad)).toBeUndefined();
  });
});

describe('font stacks and variables', () => {
  it('uses the fallback for an empty or blank name', () => {
    expect(fontStack('', defaultUiStack)).toBe(defaultUiStack);
    expect(fontStack('   ', defaultCodeStack)).toBe(defaultCodeStack);
  });

  it('quotes the cleaned name rather than the raw input', () => {
    expect(fontStack('  Fira   Code ', defaultCodeStack)).toBe('"Fira Code", ' + defaultCodeStack);
  });

  it('puts the interface font in front of the interface stack', () => {
    const vars = fontVariables({ ui: 'Verdana' });
    expect(vars['--ui-font']).toBe('"Verdana", ' + defaultUiStack);
    expect(vars['--code-font']).toBeUndefined();
    expect(vars['--code-size']).toBeUndefined();
  });

  it('leaves every variable at its default for unsafe input passed straight in', () => {
    const vars = fontVariables({ ui: 'x";}body{', code: '</style>', codeSize: 1000 });
    expect(Object.values(vars).every(value => value === undefined)).toBe(true);
  });
});

describe('code sizes outside the allowed list', () => {
  it('keeps every offered size', () => {
    for (const size of codeSizes) expect(fontsFor({ codeSize: size }).codeSize).toBe(size);
  });

  it('drops sizes that are near, fractional, string, negative or not finite', () => {
    for (const codeSize of [11, 17, 13.5, 14.0001, '14', -14, 0, Number.NaN, Number.POSITIVE_INFINITY, null, [14]])
      expect(fontsFor({ codeSize }), String(codeSize)).not.toHaveProperty('codeSize');
  });

  it('treats a whole-number float like the integer it equals', () => {
    expect(fontsFor({ codeSize: 14.0 }).codeSize).toBe(14);
  });
});
