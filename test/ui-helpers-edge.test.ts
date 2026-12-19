import { describe, expect, it } from 'vitest';
import type { Message, Thread } from '../src/shared';
import { canvasVersions, codeCanvas, codeCanvases, latestCanvas, replyCanvas } from '../src/ui/canvas-content';
import { DraftCache, draftSlot } from '../src/draft-cache';
import { groupChats } from '../src/ui/groups';
import { mathPlugins } from '../src/ui/math-plugins';
import { clampSidebarWidth, SIDEBAR_DEFAULT, SIDEBAR_MAX, SIDEBAR_MIN } from '../src/ui/sidebar-width';

const assistant = (id: string, text: string): Message => ({ id, role: 'assistant', text });

describe('canvas content edges', () => {
  it('treats html and svg blocks as pages in any case and everything else as code', () => {
    expect(codeCanvas('<p>x</p>', 'HTML').kind).toBe('page');
    expect(codeCanvas('<svg/>', 'svg').kind).toBe('page');
    expect(codeCanvas('<p>x</p>', 'xhtml').kind).toBe('code');
  });

  it('keys named files without regard to case', () => {
    expect(codeCanvas('a', 'ts', 'Main.TS').key).toBe('file:main.ts');
    expect(codeCanvas('  first line  \nsecond', 'ts').key).toBe('code:ts:first line');
  });

  it('reads quoted, bare and file= names and drops unsafe ones', () => {
    const names = codeCanvases([
      '```ts title "my file.ts"\na\n```',
      '```py src/tools/run.py\nb\n```',
      '```js filename=app.js\nc\n```',
      '```sh "bad|name.sh"\nd\n```',
      '```text\ne\n```',
    ].join('\n\n')).map(item => item.fileName);
    expect(names).toEqual(['my file.ts', 'run.py', 'app.js', undefined, undefined]);
  });

  it('finds code blocks nested in lists and quotes and labels unmarked ones as text', () => {
    const items = codeCanvases('- item\n\n  ```\n  plain\n  ```\n\n> ```go\n> package main\n> ```');
    expect(items.map(item => [item.language, item.source])).toEqual([['text', 'plain'], ['go', 'package main']]);
  });

  it('offers a document canvas only for long replies without code', () => {
    expect(replyCanvas('short')).toBeUndefined();
    expect(replyCanvas('x'.repeat(599))).toBeUndefined();
    expect(replyCanvas('x'.repeat(600))).toMatchObject({ key: 'document', kind: 'document', language: 'markdown' });
  });

  it('skips repeated versions and adds the current one when no reply holds it', () => {
    const block = (body: string) => '```ts file=a.ts\n' + body + '\n```';
    const messages = [assistant('1', block('v1')), assistant('2', block('v1')), { id: 'u', role: 'user', text: block('user') } as Message,
      assistant('3', block('v2'))];
    const item = codeCanvas('v3', 'ts', 'a.ts');
    expect(canvasVersions(messages, item).map(version => version.source)).toEqual(['v1', 'v2', 'v3']);
    expect(canvasVersions(messages, codeCanvas('v2', 'ts', 'a.ts')).map(version => version.source)).toEqual(['v1', 'v2']);
  });

  it('finds the latest canvas from the newest assistant reply that has one', () => {
    const messages = [assistant('1', '```css\na{}\n```'), assistant('2', 'Just words'), { id: 'u', role: 'user', text: '```js\nx\n```' } as Message];
    expect(latestCanvas(messages)?.language).toBe('css');
    expect(latestCanvas([])).toBeUndefined();
  });
});

describe('draft cache edges', () => {
  it('prefers the chat slot over the project slot', () => {
    expect(draftSlot('t', 'p')).toBe('thread:t');
    expect(draftSlot('', 'p')).toBe('project:p');
    expect(draftSlot('', '')).toBe('new-chat');
  });

  it('refreshes a draft when it is saved again so it is not the first evicted', () => {
    const cache = new DraftCache();
    for (let index = 0; index < 32; index++) cache.save('s' + index, 'd' + index);
    cache.save('s0', 'again');
    cache.save('s32', 'new');
    expect(cache.read('s0')).toBe('again');
    expect(cache.read('s1')).toBe('');
    expect(cache.read('s32')).toBe('new');
  });

  it('removes an existing draft when it is saved empty', () => {
    const cache = new DraftCache();
    cache.save('a', 'text');
    cache.save('a', '');
    expect(cache.read('a')).toBe('');
  });

  it('keeps unicode drafts as typed', () => {
    const cache = new DraftCache();
    cache.save('u', '你好 \u{1F44B}');
    expect(cache.read('u')).toBe('你好 \u{1F44B}');
  });
});

describe('sidebar width edges', () => {
  it.each([[Number.NaN, 1600, SIDEBAR_DEFAULT], [Infinity, 1600, SIDEBAR_DEFAULT], [100, 1600, SIDEBAR_MIN], [999, 1600, SIDEBAR_MAX],
    [300.4, 1600, 300], [300.5, 1600, 301], [400, 600, 276], [400, 300, SIDEBAR_MIN], [400, Number.NaN, 400], [500, Infinity, SIDEBAR_MAX]])(
    'clamps %s in a %s wide window to %s', (value, viewport, expected) => {
      expect(clampSidebarWidth(value, viewport)).toBe(expected);
    });
});

describe('group edges', () => {
  const chat = (id: string, updated: number, extra: Partial<Thread> = {}): Thread => ({ id, title: id, mode: 'chat', messages: [], updated, ...extra });

  it('returns no groups for no visible chats', () => {
    const now = new Date(2026, 5, 10, 12);
    expect(groupChats([], now)).toEqual([]);
    expect(groupChats([chat('a', now.getTime(), { archived: true })], now)).toEqual([]);
  });

  it('keeps pinned chats first even when they are the oldest, and sorts within a group by time', () => {
    const now = new Date(2026, 5, 10, 12);
    const at = (hour: number) => new Date(2026, 5, 10, hour).getTime();
    const groups = groupChats([chat('early', at(8)), chat('late', at(11)), chat('pin', 0, { pinned: true })], now);
    expect(groups.map(group => [group.label, group.chats.map(item => item.id)])).toEqual([['Pinned', ['pin']], ['Today', ['late', 'early']]]);
  });

  it('does not change the order of the list it was given', () => {
    const now = new Date(2026, 5, 10, 12);
    const list = [chat('a', 1), chat('b', now.getTime())];
    groupChats(list, now);
    expect(list.map(item => item.id)).toEqual(['a', 'b']);
  });
});

describe('math plugins', () => {
  it('renders math with untrusted commands and bounded sizes', () => {
    expect(mathPlugins.remarkPlugins).toHaveLength(1);
    const [entry] = mathPlugins.rehypePlugins ?? [];
    expect(Array.isArray(entry)).toBe(true);
    expect((entry as unknown[])[1]).toEqual({ trust: false, maxSize: 20, maxExpand: 100 });
  });
});
