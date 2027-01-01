import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { presets, recommendedOllamaSize, requiresProviderKey, type ProviderKind } from '../src/shared';
import * as en from '../src/ui/locales/en';
import { decodeHistory } from '../src/main/history-codec';
import { normalizeBaseUrl, versionedBaseUrl } from '../src/base-url';
import { findLocalServers, firstModel, Onboarding, setupChoices, setupError, setupProblem } from '../src/ui/onboarding';

it('starts with exactly four ways to start and a skip button, not a wall of providers or credential fields', () => {
  const screen = renderToStaticMarkup(<Onboarding connections={[]} onFinish={() => {}} onSkip={() => {}}/>);
  expect(screen.match(/data-route=/g)).toHaveLength(4);
  for (const title of ['How do you want to start?', 'Free model', 'Use my API key', 'Model on my PC', 'Sign in with ChatGPT', 'Skip setup']) expect(screen).toContain(title);
  expect(screen).toContain('Answers can be wrong. Double-check anything important.');
  expect(screen).toContain('Step 1 of 2');
  expect(screen).toMatch(/<header class="onboard-heading"><span class="mark"><svg aria-hidden="true" width="48"/);
  expect(screen).toContain('class="provider-choices" role="group" aria-labelledby="onboard-heading"');
  // The privacy link sits in the note under the choices. Everything else is the four choices and Skip.
  expect(screen.match(/<button [^>]*>Privacy<\/button>/g)).toHaveLength(1);
  expect(screen.replace(/<button [^>]*>Privacy<\/button>/, '').match(/<button /g)).toHaveLength(5);
  expect(screen.match(/class="section-icon"/g)).toHaveLength(4);
  expect(screen).not.toContain('<input');
});

it('puts the free model on this PC first, says what it needs, then a key, a model that is already here, and the ChatGPT plan', () => {
  const screen = renderToStaticMarkup(<Onboarding connections={[]} onFinish={() => {}} onSkip={() => {}}/>);
  expect([...screen.matchAll(/data-route="(\w+)"/g)].map(match => match[1])).toEqual(['local', 'key', 'pc', 'plan']);
  expect(setupChoices[0].providers).toEqual(['ollama']);
  expect(setupChoices[2].providers).toEqual(['lmstudio', 'ollama']);
  expect(screen).toContain('no account or API key.');
  // The size in the hint is the one on the download button.
  expect(screen).toContain('The suggested model is a ' + recommendedOllamaSize + ' download');
  expect(en.get_model_size).toBe('Get {0} · {1}');
});

it('says that local models are free and stay here, and offers a labelled example', () => {
  const screen = renderToStaticMarkup(<Onboarding connections={[]} onFinish={() => {}} onSkip={() => {}}/>);
  expect(screen).toContain('Local models are free and stay on this PC.');
  expect(screen).toContain('See an example');
  expect(screen).toContain('Example. No model used.');
});

it('says that a model is still loading only when its server answered and the test ran out of time', () => {
  const late = 'Ollama took too long to respond. Try again in a moment.';
  expect(setupError(late, 'ollama', 'demo:4b').message).toBe('Ollama is running, but demo:4b is still loading. Try again, or choose a smaller model.');
  expect(setupError(late, 'ollama').message).toBe('Could not reach Ollama. Start its local server and try again.');
  expect(setupError('Nothing is listening at this address.', 'ollama', 'demo:4b').message).toBe('Could not reach Ollama. Start its local server and try again.');
  expect(setupError('OpenAI took too long to respond.', 'openai', 'demo').message).not.toContain('still loading');
});

it('finds the local servers that have a model for this PC', async () => {
  const probe = (answers: Record<string, string[] | undefined>) => findLocalServers(async kind => {
    const models = answers[kind];
    if (!models) throw new Error('Nothing is listening');
    return { ok: true, value: models };
  });
  expect(await probe({ ollama: ['a:1b', 'b:120b-cloud'], lmstudio: ['c', 'd'] })).toEqual([{ kind: 'ollama', count: 1 }, { kind: 'lmstudio', count: 2 }]);
  expect(await probe({ ollama: ['b:120b-cloud'], lmstudio: ['c'] })).toEqual([{ kind: 'lmstudio', count: 1 }]);
  expect(await probe({ ollama: [], lmstudio: undefined })).toEqual([]);
  expect(await findLocalServers(async () => ({ ok: false, error: 'No' }))).toEqual([]);
});

it.each([
  ['localhost:8000', 'http://localhost:8000'],
  [' 127.0.0.1:11434/api/ ', 'http://127.0.0.1:11434'],
  ['http://localhost:11434/api/chat', 'http://localhost:11434'],
  ['[::1]:8000/v1/', 'http://[::1]:8000/v1'],
  ['models.example.com/v1/chat/completions', 'https://models.example.com/v1'],
  ['https://models.example.com/api/', 'https://models.example.com/api'],
  ['https://models.example.com/v1/models', 'https://models.example.com/v1'],
  ['ftp://models.example.com', 'ftp://models.example.com'],
  ['https://models.example.com/v1?key=x', 'https://models.example.com/v1?key=x'],
  ['not an address', 'not an address'],
  ['  ', ''],
])('reads the address %j as %j', (typed, meant) => {
  expect(normalizeBaseUrl(typed)).toBe(meant);
  expect(normalizeBaseUrl(meant)).toBe(meant);
});

it('suggests /v1 only for an address that names no version', () => {
  expect(versionedBaseUrl('localhost:8000')).toBe('http://localhost:8000/v1');
  expect(versionedBaseUrl('https://models.example.com/api')).toBe('https://models.example.com/api/v1');
  for (const done of ['http://localhost:8000/v1', 'https://models.example.com/v1beta/openai', 'nonsense here', '']) expect(versionedBaseUrl(done)).toBeUndefined();
});

it('never picks a model on Ollama’s servers for the person', () => {
  expect(firstModel('ollama', ['gpt-oss:120b-cloud', 'llama3.2:3b'])).toBe('llama3.2:3b');
  expect(firstModel('ollama', ['gpt-oss:120b-cloud'])).toBe('');
  expect(firstModel('lmstudio', ['gemma', 'other'])).toBe('gemma');
});

it('keeps every provider reachable without asking a local or signed-in account for a key', () => {
  const routes = setupChoices.map(route => [...route.providers]).flat();
  expect([...new Set(routes)].sort()).toEqual(Object.keys(presets).sort());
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
