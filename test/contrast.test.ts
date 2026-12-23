import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

function rgb(color: string) {
  return [1, 3, 5].map(index => parseInt(color.slice(index, index + 2), 16));
}

function luminance(rgb: number[]) {
  const [r, g, b] = rgb.map(channel => {
    const value = channel / 255;
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
  });
  return r * .2126 + g * .7152 + b * .0722;
}

function contrast(a: string, b: string | number[]) {
  const [dark, light] = [luminance(rgb(a)), luminance(typeof b === 'string' ? rgb(b) : b)].sort((x, y) => x - y);
  return (light + .05) / (dark + .05);
}

function composite(foreground: string, background: string) {
  const [red, green, blue, alpha] = foreground.slice('rgba('.length, -1).split(',').map(Number);
  return rgb(background).map((value, index) => value * (1 - alpha) + [red, green, blue][index] * alpha);
}

const css = readFileSync(new URL('../src/ui/theme.css', import.meta.url), 'utf8');
function colors(selector: string): Record<string, string> {
  const rule = css.split(selector + ' {')[1]?.split('}')[0] ?? '';
  return Object.fromEntries([...rule.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6}|rgba\([^)]*\))/ig)]
    .map(match => [match[1], match[2]]));
}

const night = colors(':root');
const paper = colors(':root[data-theme=light]');
for (const [theme, extra] of [
  ['Night', {}], ['Paper', paper], ['Midnight', colors(':root[data-theme=midnight]')],
] as const) {
  it('meets text and accent contrast in ' + theme, () => {
    for (const name of ['sun', 'tide', 'nebula', 'ember', 'glacier']) {
      const selector = (theme === 'Paper' ? ':root[data-theme=light]' : ':root') + '[data-accent=' + name + ']';
      const palette = { ...night, ...extra, ...colors(selector) };
      // Red buttons and the Full autonomy badge write in the background color.
      expect(contrast(palette.bg, palette.negative), name + ' text on a red fill').toBeGreaterThanOrEqual(4.5);
      for (const fg of ['text', 'muted', 'faint', 'accent']) {
        const backgrounds = fg === 'accent' ? ['bg', 'surface', 'surface-2', 'raised', 'code'] : ['bg', 'surface', 'raised'];
        for (const bg of backgrounds) {
          expect(contrast(palette[fg], palette[bg]), name + ' ' + fg + ' on ' + bg).toBeGreaterThanOrEqual(4.5);
        }
      }
      expect(contrast(palette['accent-fill'], palette.bg), name + ' fill on bg').toBeGreaterThanOrEqual(3);
      expect(contrast(palette['on-accent'], palette['accent-fill']), name + ' text on fill').toBeGreaterThanOrEqual(4.5);
      const soft = composite(palette['accent-soft'], palette.bg);
      for (const fg of ['accent', 'text']) {
        expect(contrast(palette[fg], soft), name + ' ' + fg + ' on accent-soft').toBeGreaterThanOrEqual(4.5);
      }
    }
  });
}

it('matches Paper and its accent overrides in System light mode', () => {
  expect(colors(':root[data-theme=system]')).toEqual(paper);
  for (const name of ['tide', 'nebula', 'ember', 'glacier']) {
    expect(colors(':root[data-theme=system][data-accent=' + name + ']'))
      .toEqual(colors(':root[data-theme=light][data-accent=' + name + ']'));
  }
});
