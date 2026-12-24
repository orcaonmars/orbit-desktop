import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { presets, requiresProviderKey, type ProviderKind } from '../src/shared';
import * as en from '../src/ui/locales/en';
import { decodeHistory } from '../src/main/history-codec';
import { firstModel, Onboarding, setupChoices, setupProblem } from '../src/ui/onboarding';

it('starts with exactly three routes and a skip button, not a wall of providers or credential fields', () => {
  const screen = renderToStaticMarkup(<Onboarding connections={[]} onFinish={() => {}} onSkip={() => {}}/>);
  expect(screen.match(/data-route=/g)).toHaveLength(3);
  for (const title of ['Use a free model on this PC', 'Use an API key', 'Sign in with ChatGPT', 'Skip setup']) expect(screen).toContain(title);
  expect(screen).toContain('Answers can be wrong. Double-check anything important.');
  expect(screen).toContain('Step 1 of 2');
  expect(screen).toContain('class="onboard-track" aria-hidden="true"');
  expect(screen).toContain('class="provider-choices" role="group" aria-labelledby="onboard-heading"');
  expect(screen.match(/<button /g)).toHaveLength(4);
  expect(screen.match(/class="section-icon"/g)).toHaveLength(3);
  expect(screen).not.toContain('<input');
});

it('puts the free model on this PC first, says what it needs, then a key, then the ChatGPT plan', () => {
  const screen = renderToStaticMarkup(<Onboarding connections={[]} onFinish={() => {}} onSkip={() => {}}/>);
  expect([...screen.matchAll(/data-route="(\w+)"/g)].map(match => match[1])).toEqual(['local', 'key', 'plan']);
  expect(setupChoices[0].providers).toEqual(['ollama', 'lmstudio']);
  expect(screen).toContain('No account or API key.');
  // The size in the hint is the one on the download button.
  expect(setupChoices[0].hint).toContain(en.get_2_gb.split('· ')[1]);
});

it('never picks a model on Ollama’s servers for the person', () => {
  expect(firstModel('ollama', ['gpt-oss:120b-cloud', 'llama3.2:3b'])).toBe('llama3.2:3b');
  expect(firstModel('ollama', ['gpt-oss:120b-cloud'])).toBe('');
  expect(firstModel('lmstudio', ['gemma', 'other'])).toBe('gemma');
});

it('keeps every provider reachable exactly once without asking a local or signed-in account for a key', () => {
  const routes = setupChoices.map(route => [...route.providers]).flat();
  expect(routes.sort()).toEqual(Object.keys(presets).sort());
  for (const kind of Object.keys(presets) as ProviderKind[]) {
    expect(requiresProviderKey(kind)).toBe(!['codex', 'custom', 'lmstudio', 'ollama'].includes(kind));
    const connection = { kind, id: '', name: presets[kind].label, url: presets[kind].url || 'http://localhost:9000/v1', model: 'default' };
    expect(setupProblem(connection, '', ['default'])?.field).toBe(requiresProviderKey(kind) ? 'key' : undefined);
  }
});

it('honors a saved skip or completion across restarts, with and without a connection', () => {
  const local = { id: 'local', kind: 'ollama', name: 'Ollama', url: presets.ollama.url, model: 'small' };
  for (const connections of [[], [local]]) {
    const old = decodeHistory(JSON.stringify({ firstRun: false, connections, threads: [] })).data;
    expect(old.firstRun).toBe(false);
    expect(decodeHistory(JSON.stringify(old)).data.firstRun).toBe(false);
  }
});
