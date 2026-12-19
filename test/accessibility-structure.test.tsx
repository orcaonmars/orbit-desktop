import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { defaultData } from '../src/main/history-codec';
import { Onboarding } from '../src/ui/onboarding';
import Settings from '../src/ui/settings';
import ShortcutsSheet from '../src/ui/shortcuts-sheet';
import { WhatsNew } from '../src/ui/whats-new';

const noop = () => {};
const source = (name: string) => readFileSync(resolve(__dirname, '..', 'src', 'ui', name), 'utf8').replace(/\r\n/g, '\n');

function headingLevels(markup: string) {
  return [...markup.matchAll(/<h([1-6])\b/g)].map(([, level]) => Number(level));
}

function skipsLevels(levels: number[]) {
  return levels.some((level, index) => index > 0 && level > levels[index - 1] + 1);
}

describe('screen structure', () => {
  it('gives settings one focusable h1 that names the page and no skipped heading levels', () => {
    const markup = renderToStaticMarkup(<Settings data={defaultData()} voiceMissing={false} update={noop} close={noop}
      runSetup={noop} unarchive={noop} deleteChat={noop}/>);
    const levels = headingLevels(markup);
    expect(levels.filter(level => level === 1)).toHaveLength(1);
    expect(levels[0]).toBe(1);
    expect(skipsLevels(levels)).toBe(false);
    expect(markup).toMatch(/<h1 id="settings-heading" tabindex="-1">Settings<\/h1>/);
    expect(markup).toMatch(/<section class="settings scroll" aria-labelledby="settings-heading">/);
  });

  it('gives onboarding one focusable h1 inside a main landmark', () => {
    const markup = renderToStaticMarkup(<Onboarding connections={[]} onFinish={noop} onSkip={noop}/>);
    expect(markup.startsWith('<main')).toBe(true);
    expect(headingLevels(markup).filter(level => level === 1)).toHaveLength(1);
    expect(markup).toMatch(/<h1 id="onboard-heading" tabindex="-1"/);
    expect(skipsLevels(headingLevels(markup))).toBe(false);
  });

  it('labels the shortcuts sheet and what is new dialogs with a heading', () => {
    const sheet = renderToStaticMarkup(<ShortcutsSheet close={noop}/>);
    expect(sheet).toMatch(/role="dialog" aria-modal="true" aria-label="Keyboard shortcuts"/);
    expect(sheet).toContain('<h2>Keyboard shortcuts</h2>');
    const news = renderToStaticMarkup(<WhatsNew carriedSettings={false} close={noop}/>);
    expect(news).toMatch(/aria-labelledby="whats-new-title"/);
    expect(news).toMatch(/<h2 id="whats-new-title">/);
  });
});

describe('focus on open and close', () => {
  it('moves focus into settings, the shortcuts sheet and what is new, and returns it to the opener', () => {
    const settings = source('settings.tsx');
    expect(settings).toMatch(/rememberOpener\(\)/);
    expect(settings).toMatch(/heading\.current\?\.focus\(\)/);
    const sheet = source('shortcuts-sheet.tsx');
    expect(sheet).toMatch(/rememberOpener\(\)/);
    expect(sheet).toMatch(/exit\.current\?\.focus\(\)/);
    const news = source('whats-new.tsx');
    expect(news).toMatch(/rememberOpener\(\)/);
    expect(news).toMatch(/autoFocus/);
  });

  it('does not let the composer take focus back from a restored opener', () => {
    const app = source('index.tsx');
    const restored = app.indexOf('if (takeRestoredFocus()) return;');
    expect(restored).toBeGreaterThan(-1);
    expect(app.indexOf('compose.current?.focus();', restored)).toBeGreaterThan(restored);
  });

  it('keeps the helper safe when nothing had focus', async () => {
    const { rememberOpener, takeRestoredFocus } = await import('../src/ui/focus-return');
    const restore = rememberOpener();
    expect(() => restore()).not.toThrow();
    expect(typeof takeRestoredFocus).toBe('function');
  });
});

describe('app shell landmarks', () => {
  const app = source('index.tsx');

  it('uses aside, nav and main with skip links to the workspace and the message box', () => {
    expect(app).toMatch(/<aside className="sidebar"/);
    expect(app).toMatch(/<nav className="history scroll" aria-label=\{uiText\(en\.chats\)\}>/);
    expect(app).toMatch(/<main id="orbit-main" tabIndex=\{-1\}/);
    expect(app).toContain('>{uiText(en.skip_to_workspace)}</a>');
    expect(app).toContain('>{uiText(en.skip_to_message_box)}</a>');
    expect(app).toMatch(/href="#message-box"/);
    expect(app).toMatch(/id="message-box" aria-label=\{uiText\(en\.message_orbit\)\}/);
  });

  it('gives a chat with messages a hidden h1', () => {
    expect(app).toMatch(/<div className="messages"[^>]*>\s*<h1 className="visually-hidden">/);
  });
});

describe('theme for zoom and high contrast', () => {
  const css = source('theme.css');

  it('keeps borders on fields and buttons in forced colors mode', () => {
    const forced = css.slice(css.indexOf('@media(forced-colors:active) {\n  :root'));
    expect(forced).toMatch(/select, textarea,\s*\.composer, \.secondary, \.danger, \.destructive, \.skip-workspace \{ border:1px solid ButtonText; \}/);
  });

  it('lets menus and fixed width fields shrink at high zoom', () => {
    const menus = readFileSync(resolve('src/ui', 'menus-and-dialogs.css'), 'utf8');
    expect(menus).toMatch(/> \.flyout \{[^}]*max-width:calc\(100vw - var\(--space-4\)\)/);
    expect(css).toMatch(/--space-4:\s*16px;/);
    expect(css).toMatch(/\.task-controls input:not\(\[type=checkbox\]\) \{ width:210px; max-width:100%; \}/);
  });
});
