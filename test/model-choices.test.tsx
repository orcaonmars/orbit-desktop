import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Connection } from '../src/shared';
import { recommendedEffort, strengthOf, takesEffort } from '../src/model-notes';
import { favoriteModels, recentModels, rememberModel, toggleFavorite } from '../src/ui/model-choices';
import { ModelMenu } from '../src/ui/model-menu';

const noop = () => {};
const cloud: Connection = { id: 'cloud', kind: 'openai', name: 'OpenAI', url: 'https://api.openai.com/v1', model: 'gpt-5-mini' };
let saved: Map<string, string>;
beforeEach(() => {
  saved = new Map();
  vi.stubGlobal('localStorage', { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) });
});
afterEach(() => vi.unstubAllGlobals());

it('keeps the last five models, newest first and each once', () => {
  for (const name of ['a', 'b', 'c', 'd', 'e', 'f', 'c']) rememberModel('cloud', name);
  expect(recentModels().map(([, name]) => name)).toEqual(['c', 'f', 'e', 'd', 'b']);
});

it('adds a favorite and takes it away again', () => {
  expect(toggleFavorite('cloud', 'a')).toEqual([['cloud', 'a']]);
  toggleFavorite('other', 'a');
  toggleFavorite('cloud', 'a');
  expect(favoriteModels()).toEqual([['other', 'a']]);
});

it('ignores saved lists it cannot use', () => {
  for (const text of ['{', '{}', '[["cloud"],[1,2],"x"]']) {
    saved.set('orbit-recent-models', text);
    expect(recentModels()).toEqual([]);
  }
});

it('says one plain thing about models it knows, and nothing about others', () => {
  expect(['gpt-5-mini', 'qwen2.5-coder:7b', 'deepseek-r1:8b', 'claude-opus-5-5', 'qwen2.5-vl-7b', 'gpt-4.1'].map(strengthOf)).toEqual(['fast', 'code', 'thinks', 'hard', 'images', 'everyday']);
  // "gemini" ends in "mini", and "prompt" starts with "pro".
  expect(['gemini-exp', 'prompt-tuned', 'gemma4', 'Gemma 4'].map(strengthOf)).toEqual([undefined, undefined, undefined, undefined]);
});

it('offers an effort only where it is passed on, and names a starting point', () => {
  expect(takesEffort(cloud)).toBe(true);
  expect(takesEffort({ kind: 'openai', model: 'gpt-4o' })).toBe(false);
  expect(takesEffort({ kind: 'anthropic', model: 'claude-opus-5-5' })).toBe(false);
  expect(recommendedEffort('gpt-5-mini')).toBe('low');
  expect(recommendedEffort('gpt-5.4')).toBe('medium');
  const show = (selected: Connection) => renderToStaticMarkup(<ModelMenu connections={[selected]} selected={selected} open toggle={noop} choose={noop} settings={noop} effort="high" setEffort={noop}/>);
  expect(show(cloud)).toContain('Recommended: Low');
  expect(show(cloud)).toMatch(/aria-pressed="true">High</);
  expect(show({ ...cloud, model: 'gpt-4o' })).not.toContain('Recommended');
});

it('puts recent and favorite models first, with their provider, a strength and a price', () => {
  rememberModel('cloud', 'gpt-5.4');
  rememberModel('gone', 'old-model');
  rememberModel('cloud', 'gpt-5-mini');
  toggleFavorite('cloud', 'gpt-5.4');
  const show = (query?: string) => renderToStaticMarkup(<ModelMenu connections={[cloud]} selected={cloud} open toggle={noop} choose={noop} settings={noop} query={query}/>);
  const html = show();
  expect(html).toMatch(/Recent<\/h2>.*gpt-5-mini.*OpenAI.*Quick and low cost.*\$0\.25 \/ \$2.*Favorites<\/h2>.*gpt-5\.4.*\$2\.50 \/ \$15/);
  expect(html).not.toContain('old-model');
  expect(html.match(/role="radio"/g)).toHaveLength(2);
  expect(html).toContain('aria-pressed="true" aria-label="Favorite: gpt-5.4"');
  expect(show('gpt')).not.toContain('Recent</h2>');
});
