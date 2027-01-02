import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { accentNames, defaultAccent } from '../src/shared';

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

/** How far apart two colors look (OKLab). Under about 0.08 they are easy to mix up in small text. */
function difference(a: string, b: string) {
  const [first, second] = [a, b].map(color => {
    const [r, g, b] = rgb(color).map(channel => channel / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
    const l = Math.cbrt(.4122 * r + .5363 * g + .0515 * b), m = Math.cbrt(.2119 * r + .6807 * g + .1074 * b), s = Math.cbrt(.0883 * r + .2817 * g + .63 * b);
    return [.2105 * l + .7936 * m - .0041 * s, 1.978 * l - 2.4286 * m + .4506 * s, .0259 * l + .7828 * m - .8087 * s];
  });
  return Math.hypot(...first.map((value, index) => value - second[index]));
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
// The same values as Pagoda for Android, from the shared tokens in docs/DESIGN.md.
it('uses the shared neutrals', () => {
  expect(night).toMatchObject({ bg: '#111315', sidebar: '#15181B', surface: '#1B1E22', raised: '#202428', 'surface-2': '#272B30', bubble: '#272B30', code: '#0C0E10',
    line: '#343A40', 'field-line': '#6E747B', text: '#ECEEF0', muted: '#A6ADB4', faint: '#8E959D', negative: '#FF8A80', positive: '#6FCF8E' });
  const system = css.match(/data-theme=system\] \{([^}]*)\}/)![1].replace(/\s+/g, ' ').trim();
  const light = css.match(/data-theme=light\] \{([^}]*)\}/)![1].replace(/\s+/g, ' ').trim();
  expect(system, 'Paper chosen by the system is the same Paper').toBe(light);
});
it('casts shadows only from menus, popovers and dialogs', () => {
  const casting = css.replace(/\/\*[^]*?\*\//g, '').split('}').map(rule => rule.split('{')).filter(([selector, body]) => !/:focus/.test(selector) && /box-shadow:\s*(?!inset|none)/.test(body ?? ''));
  expect(casting.map(([selector]) => selector.trim()).sort()).toEqual(['.flyout', '.modal', '.reply-cost-details']);
});
const paper = colors(':root[data-theme=light]');
for (const [theme, extra] of [
  ['Night', {}], ['Paper', paper], ['Midnight', colors(':root[data-theme=midnight]')],
] as const) {
  it('meets text and accent contrast in ' + theme, () => {
    for (const name of Object.keys(accentNames)) {
      const selector = (theme === 'Paper' ? ':root[data-theme=light]' : ':root') + '[data-accent=' + name + ']';
      const palette = { ...night, ...extra, ...colors(selector) };
      // Red buttons and the Full autonomy badge write in the background color.
      expect(contrast(palette.bg, palette.negative), name + ' text on a red fill').toBeGreaterThanOrEqual(4.5);
      for (const fg of ['text', 'text-reading', 'muted', 'faint', 'accent']) {
        const backgrounds = fg === 'accent' ? ['bg', 'surface', 'surface-2', 'raised', 'code'] : ['bg', 'sidebar', 'surface', 'surface-2', 'raised', 'bubble', 'code'];
        for (const bg of backgrounds) {
          expect(contrast(palette[fg], palette[bg]), name + ' ' + fg + ' on ' + bg).toBeGreaterThanOrEqual(4.5);
        }
      }
      // Buttons, checkboxes and focus rings: their edge on every surface they sit on.
      for (const bg of ['bg', 'sidebar', 'surface', 'surface-2', 'raised']) {
        // A fill that is too close to the page has an outline instead.
        const outlined = palette['accent-edge'] !== 'rgba(0,0,0,0)';
        expect(outlined, name).toBe(theme === 'Paper' && name === 'signal');
        for (const edge of ['accent', outlined ? 'accent-edge' : 'accent-fill']) {
          expect(contrast(palette[edge], palette[bg]), name + ' ' + edge + ' edge on ' + bg).toBeGreaterThanOrEqual(3);
        }
      }
      const inset = rgb(palette.surface).map((value, index) => value * .55 + rgb(palette.bg)[index] * .45);
      for (const bg of [...['bg', 'surface', 'surface-2', 'raised'].map(bg => palette[bg]), inset]) {
        expect(contrast(palette['field-line'], bg), 'field edge on ' + bg).toBeGreaterThanOrEqual(3);
      }
      expect(contrast(palette['on-accent'], palette['accent-fill']), name + ' text on fill').toBeGreaterThanOrEqual(4.5);
      const [fill, toward] = [rgb(palette['accent-fill']), rgb(palette['hover-toward'])];
      expect(contrast(palette['on-accent'], fill.map((value, index) => value * .88 + toward[index] * .12)), name + ' text on a hovered fill').toBeGreaterThanOrEqual(4.5);
    }
  });
}

for (const [theme, palette] of [['Night', night], ['Paper', { ...night, ...paper }], ['Midnight', { ...night, ...colors(':root[data-theme=midnight]') }]] as const) {
  it('keeps success, warning and error readable and apart from the accent in ' + theme, () => {
    const status = ['positive', 'warning', 'negative'];
    for (const name of status) {
      for (const bg of ['bg', 'surface', 'surface-2', 'raised']) {
        expect(contrast(palette[name], palette[bg]), name + ' on ' + bg).toBeGreaterThanOrEqual(4.5);
      }
      // Labels sit on a light tint of their own color, 14% at most.
      const tint = 'rgba(' + [...rgb(palette[name]), .14].join(',') + ')';
      for (const bg of ['bg', 'surface']) {
        expect(contrast(palette[name], composite(tint, palette[bg])), name + ' on its tint over ' + bg).toBeGreaterThanOrEqual(4.5);
      }
      for (const other of ['accent', ...status].filter(other => other !== name)) {
        // The shared orange is nearer to the error red, and in Paper to the accent text. A warning always comes with an icon or a word.
        const least = [name, other].includes('warning') ? { negative: .07, accent: theme === 'Paper' ? .055 : .08 }[name === 'warning' ? other : name] ?? .08 : .08;
        expect(difference(palette[name], palette[other]), name + ' next to ' + other).toBeGreaterThan(least);
      }
    }
  });
}

for (const [theme, palette] of [['Night', night], ['Paper', paper]] as const) {
  it('keeps changed lines readable on their tints in ' + theme, () => {
    for (const tint of ['diff-add', 'diff-remove']) for (const name of ['text', 'muted']) {
      expect(contrast(palette[name], palette[tint]), name + ' on ' + tint).toBeGreaterThanOrEqual(4.5);
    }
    // The sign repeats what the tint says, so it only has to be as clear as an icon.
    expect(contrast(palette.positive, palette['diff-add'])).toBeGreaterThanOrEqual(3);
    expect(contrast(palette.negative, palette['diff-remove'])).toBeGreaterThanOrEqual(3);
  });
}

it('styles buttons in one place', () => {
  const rules = css.replace(/\/\*[^]*?\*\//g, '').split('}').map(rule => rule.split('{')).filter(parts => parts.length === 2);
  // Outside the shared rules, a button may get room around it but no look of its own.
  const looks = rules.filter(([selector]) => /\.(primary|secondary)(?![\w-])/.test(selector) && !/^\s*(\.primary|\.secondary|button\.danger)/.test(selector))
    .filter(([, body]) => /(^|;)\s*(font|font-size|font-weight|padding|min-height|border-radius)\s*:/.test(body));
  expect(looks.map(([selector]) => selector.trim())).toEqual([]);
  expect(css.match(/^\.primary,\.secondary/gm)).toHaveLength(1);
});

it('styles inputs in one place', () => {
  const rules = css.replace(/\/\*[^]*?\*\//g, '').split('}').map(rule => rule.split('{')).filter(parts => parts.length === 2);
  const field = /(input|select|textarea)(?!.*\[type=checkbox\])[\w.:()\[\]=-]*\s*(,|$)/;
  // Only the shared rule colors and rounds a field. A field inside a larger box drops its own, and a list adds its arrow.
  const looks = rules.filter(([selector, body]) => /\s(input|select|textarea|:is\((input|select))/.test(selector) && field.test(selector)
    && /(^|;)\s*(border|border-radius|background|background-color)\s*:(?!\s*(0|none|1px solid ButtonText))/.test(body))
    .map(([selector]) => selector.trim());
  expect(looks[0]).toMatch(/^input:where/);
  expect(looks.slice(1)).toEqual(['.composer textarea,.quick-compose textarea,.model-search input,.palette-search input', 'select:not([multiple])']);
});

it('keeps page sections flat', () => {
  const cards = css.replace(/\/\*[^]*?\*\//g, '').split('}').map(rule => rule.split('{')).filter(([selector, body]) => body && /\.setting-card(:[\w-]+(\([^)]*\))?)?\s*$/.test(selector));
  expect(cards.length).toBeGreaterThan(0);
  for (const [selector, body] of cards) expect(body, selector).not.toMatch(/(^|;)\s*(background|border|border-radius|box-shadow)\s*:/);
  // Only the three choices of the first setup carry an icon tile.
  const tiles = readdirSync('src/ui').filter(name => name.endsWith('.tsx') && readFileSync('src/ui/' + name, 'utf8').includes('section-icon'));
  expect(tiles).toEqual(['onboarding.tsx']);
});

it('keeps the accent for actions, links, focus and progress', () => {
  const rule = (selector: string) => css.split('\n' + selector + ' {')[1]?.split('}')[0];
  // Selection, steps, empty states and section marks use text and surface colors.
  for (const selector of ['.onboard-heading .onboard-step', '.fleet-empty svg', '.watch-status.active b', '.code-head',
    '.fleet-nav button[aria-selected=true]', '.composer-option.selected', '.persona-item:has([aria-pressed=true])']) {
    expect(rule(selector), selector).toBeTruthy();
    expect(rule(selector), selector).not.toContain('accent');
  }
  expect([...css.matchAll(/^.*::marker {([^}]*)}/gm)].filter(match => match[1].includes('accent'))).toEqual([]);
});

it('starts from the default accent until a choice is known', () => {
  expect(defaultAccent).toBe('signal');
  expect(night).toMatchObject({ accent: '#FFC53D', 'accent-fill': '#FFC53D', 'on-accent': '#111315', warning: '#FF9548' });
  expect(paper).toMatchObject({ accent: '#8A5A00', 'accent-fill': '#FFC53D', 'on-accent': '#15181B', warning: '#A34A00' });
  expect(colors(':root[data-accent=signal]')).toEqual({ 'accent-hover': '#FFD36B' });
  // The default needs no rule of its own. Every other accent has one.
  for (const name of Object.keys(accentNames)) {
    expect('accent' in colors(':root[data-accent=' + name + ']'), name).toBe(name !== defaultAccent);
    expect('accent' in colors(':root[data-theme=light][data-accent=' + name + ']'), name).toBe(name !== defaultAccent);
  }
});

it('matches Paper and its accent overrides in System light mode', () => {
  expect(colors(':root[data-theme=system]')).toEqual(paper);
  for (const name of Object.keys(accentNames).filter(name => name !== defaultAccent)) {
    expect(colors(':root[data-theme=system][data-accent=' + name + ']'))
      .toEqual(colors(':root[data-theme=light][data-accent=' + name + ']'));
  }
});
