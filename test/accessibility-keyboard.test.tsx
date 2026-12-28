import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { AppData, Project } from '../src/shared';
import { keepDialogFocus, keepsTextKey, nextIndex } from '../src/ui/keyboard';
import { Palette } from '../src/ui/palette';
import { ProjectPage } from '../src/ui/projects';
import Settings from '../src/ui/settings';

const noop = () => {};

describe('nextIndex', () => {
  it('moves down and up through a vertical list and wraps at the ends', () => {
    expect(nextIndex('ArrowDown', 0, 3)).toBe(1);
    expect(nextIndex('ArrowDown', 2, 3)).toBe(0);
    expect(nextIndex('ArrowUp', 1, 3)).toBe(0);
    expect(nextIndex('ArrowUp', 0, 3)).toBe(2);
  });

  it('jumps to the first and last item with Home and End', () => {
    expect(nextIndex('Home', 4, 6)).toBe(0);
    expect(nextIndex('End', 1, 6)).toBe(5);
  });

  it('starts from outside the list when nothing has focus', () => {
    expect(nextIndex('ArrowDown', -1, 4)).toBe(0);
    expect(nextIndex('ArrowUp', -1, 4)).toBe(3);
    expect(nextIndex('ArrowDown', 9, 4)).toBe(0);
  });

  it('uses left and right arrows for a horizontal group', () => {
    expect(nextIndex('ArrowRight', 0, 3, 'horizontal')).toBe(1);
    expect(nextIndex('ArrowLeft', 0, 3, 'horizontal')).toBe(2);
    expect(nextIndex('ArrowDown', 0, 3, 'horizontal')).toBeUndefined();
    expect(nextIndex('ArrowRight', 0, 3)).toBeUndefined();
  });

  it('ignores other keys and empty lists', () => {
    expect(nextIndex('Enter', 0, 3)).toBeUndefined();
    expect(nextIndex('a', 0, 3)).toBeUndefined();
    expect(nextIndex('ArrowDown', 0, 0)).toBeUndefined();
    expect(nextIndex('End', -1, 0)).toBeUndefined();
  });
});

describe('keepsTextKey', () => {
  it('leaves caret keys with text fields', () => {
    expect(keepsTextKey('Home', { tagName: 'INPUT', type: 'text' } as unknown as EventTarget)).toBe(true);
    expect(keepsTextKey('End', { tagName: 'TEXTAREA' } as unknown as EventTarget)).toBe(true);
    expect(keepsTextKey('ArrowLeft', { tagName: 'INPUT', type: 'search' } as unknown as EventTarget)).toBe(true);
  });

  it('lets lists handle arrows on buttons and up or down in text fields', () => {
    expect(keepsTextKey('Home', { tagName: 'BUTTON' } as unknown as EventTarget)).toBe(false);
    expect(keepsTextKey('ArrowDown', { tagName: 'INPUT', type: 'search' } as unknown as EventTarget)).toBe(false);
    expect(keepsTextKey('Home', { tagName: 'INPUT', type: 'checkbox' } as unknown as EventTarget)).toBe(false);
    expect(keepsTextKey('End', null)).toBe(false);
  });
});

describe('palette keyboard markup', () => {
  it('ties the search box to the highlighted result', () => {
    const markup = renderToStaticMarkup(<Palette actions={[{ label: 'New chat', icon: 'plus', run: noop }, { label: 'Settings', icon: 'gear', run: noop }]}
      chats={[]} openChat={noop} close={noop}/>);
    expect(markup).toMatch(/<input[^>]*role="combobox"/);
    expect(markup).toMatch(/<input[^>]*aria-controls="palette-list"/);
    expect(markup).toMatch(/<input[^>]*aria-activedescendant="palette-option-0"/);
    expect(markup).toMatch(/id="palette-list" role="listbox"/);
    expect(markup).toMatch(/id="palette-option-0" role="option" aria-selected="true"/);
    expect(markup).toMatch(/id="palette-option-1" role="option" aria-selected="false"/);
  });

  it('drops the active result when nothing matches', () => {
    const markup = renderToStaticMarkup(<Palette actions={[]} chats={[]} openChat={noop} close={noop}/>);
    expect(markup).not.toContain('aria-activedescendant');
    expect(markup).toContain('aria-expanded="false"');
  });
});

describe('form labels', () => {
  function fieldsWithoutNames(markup: string) {
    const fields = [...markup.matchAll(/<(input|select|textarea)\b([^>]*)>/g)].filter(([, , attrs]) => !/type="(?:hidden|file)"/.test(attrs));
    return fields.filter(([whole, , attrs]) => {
      if (/\saria-label(?:ledby)?="[^"]+"/.test(attrs)) return false;
      const id = /\sid="([^"]+)"/.exec(attrs)?.[1];
      if (id && markup.includes(`for="${id}"`)) return false;
      const at = markup.indexOf(whole);
      const before = markup.slice(0, at);
      return before.lastIndexOf('<label') <= before.lastIndexOf('</label>');
    }).map(([whole]) => whole);
  }

  it('names every settings field and marks the provider key', () => {
    const data = { connections: [], threads: [], prompts: [], personas: [], projects: [], theme: 'system' } as unknown as AppData;
    const markup = renderToStaticMarkup(<Settings data={data} voiceMissing={false} update={noop} close={noop} runSetup={noop}
      unarchive={noop} deleteChat={noop}/>);
    expect(markup.match(/<(?:input|select)\b/g)?.length).toBeGreaterThan(5);
    expect(fieldsWithoutNames(markup)).toEqual([]);
    expect(markup).toMatch(/<input[^>]*type="password"[^>]*aria-required="(?:true|false)"/);
  });

  it('names project fields and marks the name as required', () => {
    const project = { id: 'p1', name: 'Notes', color: 'stone', instructions: '', files: [] } as unknown as Project;
    const markup = renderToStaticMarkup(<ProjectPage project={project} chats={[]} update={noop} openChat={noop} openFile={noop} deleteProject={noop}/>);
    expect(fieldsWithoutNames(markup)).toEqual([]);
    expect(markup).toMatch(/<input[^>]*aria-required="true"[^>]*value="Notes"|<input[^>]*value="Notes"[^>]*aria-required="true"/);
  });
});

describe('error and status announcements', () => {
  const source = (name: string) => readFileSync(resolve('src/ui', name), 'utf8').replace(/\r\n/g, '\n');

  it('announces errors as alerts on the settings, project, library and quick ask screens', () => {
    expect(source('settings.tsx')).toContain("role={failed ? 'alert' : 'status'}");
    expect(source('projects.tsx')).toContain('<ErrorNote error={error}/>');
    expect(source('library.tsx')).toContain('<ErrorNote id="library-error" error={status}/>');
    expect(source('error-note.tsx')).toContain('role="alert"');
    expect(source('quick-panel.tsx')).toContain('<ErrorNote error={error || reply?.error || \'\'} name={info.model} className="reply-error"/>');
  });

  it('keeps the streaming quick reply polite and quiet until it is done', () => {
    expect(source('quick-panel.tsx')).toMatch(/aria-live="polite" aria-busy=\{busy\}/);
  });

  it('closes menus with Escape and returns focus to the opener', () => {
    const menu = source('model-menu.tsx');
    expect(menu).toMatch(/event\.key === 'Escape'[\s\S]*chip\.current\?\.focus\(\)/);
    expect(menu).toContain('moveFocus(event)');
    const app = source('index.tsx');
    expect(app).toMatch(/setAddOpen\(false\);\s*event\.currentTarget\.querySelector<HTMLButtonElement>\('\.add-button'\)\?\.focus\(\)/);
    expect(source('mode-chips.tsx')).toMatch(/currentTarget\.querySelector\('summary'\)\?\.focus\(\)/);
  });

  it('turns off animation for people who ask for reduced motion', () => {
    const css = source('theme.css');
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\*,\*::before,\*::after \{ animation:none!important; transition:none!important;/);
  });
});

describe('modal focus boundary', () => {
  function fixture() {
    const control = (visible = true) => ({ tabIndex: 0, getClientRects: () => ({ length: visible ? 1 : 0 }),
      closest: () => null, focus: vi.fn() });
    const first = control(), middle = control(), last = control(), hidden = control(false);
    const currentTarget = { querySelector: () => null, querySelectorAll: () => [first, middle, last, hidden] } as unknown as HTMLElement;
    const send = (target: ReturnType<typeof control>, shiftKey: boolean, key = 'Tab') => {
      const preventDefault = vi.fn();
      keepDialogFocus({ key, shiftKey, currentTarget, target: target as unknown as EventTarget, preventDefault });
      return preventDefault;
    };
    return { first, middle, last, hidden, send };
  }
  it('wraps Tab and Shift+Tab around visible controls', () => {
    const { first, last, hidden, send } = fixture();
    expect(send(last, false)).toHaveBeenCalledOnce();
    expect(first.focus).toHaveBeenCalledOnce();
    expect(send(first, true)).toHaveBeenCalledOnce();
    expect(last.focus).toHaveBeenCalledOnce();
    expect(hidden.focus).not.toHaveBeenCalled();
  });
  it('does not take central Tab or arrow keys away from the browser', () => {
    const { middle, first, send } = fixture();
    expect(send(middle, false)).not.toHaveBeenCalled();
    expect(send(first, true, 'ArrowDown')).not.toHaveBeenCalled();
  });
});
