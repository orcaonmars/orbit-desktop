import { expect, it, vi } from 'vitest';
import type { FleetTask } from '../src/fleet-types';
import { leadModelName, leadFacts, localFacts, leadModelProblem, localReady, modelRules, modelFamily, readSavedPicks, reviewerFor, strongerModel } from '../src/main/fleet/lead-models';
import { fleetToolNames } from '../src/main/fleet/steps';

vi.mock('electron', () => ({ safeStorage: {} }));

const openai = (model: string, output?: number) => ({ provider: 'openai' as const, model, ...(output === undefined ? {} : { price: { input: 1, output } }) });
const router = (model: string) => ({ provider: 'openrouter' as const, model });

it('says which provider is meant when two serve the same model', () => {
  const list = [openai('gpt-5-mini'), { ...router('gpt-5-mini'), effort: 'low' as const }, router('other')];
  expect(list.map(item => leadModelName(item, list))).toEqual(['gpt-5-mini on OpenAI', 'gpt-5-mini (low) on OpenRouter', 'other']);
  expect(leadModelName(list[0])).toBe('gpt-5-mini');
});

it('knows a model’s maker whichever provider serves it', () => {
  for (const [model, family] of [['anthropic/claude-sonnet-5-5', 'anthropic'], ['google/gemma-3-12b', 'google'], ['openai/o3-mini', 'openai'], ['openai/gpt-oss-20b', 'openai'],
    ['mistralai/devstral-small', 'mistral'], ['newlab/thing-1', 'newlab']]) expect(modelFamily(router(model)), model).toBe(family);
  expect(modelFamily({ provider: 'anthropic', model: 'claude-opus-5-5' })).toBe(modelFamily(router('anthropic/claude-sonnet-5-5')));
});

it('never lets a model check its own family when another is allowed', () => {
  const claude = { provider: 'anthropic' as const, model: 'claude-sonnet-5-5', price: { input: 2, output: 10 } };
  expect(reviewerFor(openai('gpt-5'), [claude], claude)).toEqual(openai('gpt-5'));
  expect(reviewerFor(openai('gpt-5'), [openai('gpt-5-mini', 2), claude], openai('gpt-5-mini'))).toEqual(claude);
  expect(reviewerFor(openai('gpt-5'), [openai('gpt-5-mini')], openai('gpt-5-mini'))).toBeUndefined();
  // Work of several models goes to one that made none of it.
  expect(reviewerFor(openai('gpt-5'), [claude], openai('gpt-5-mini'), claude)).toBeUndefined();
  expect(reviewerFor(openai('gpt-5'), [claude], openai('gpt-5-mini'))).toEqual(claude);
});

it('raises to the closest stronger model and never to one with no known price', () => {
  const models = [openai('a', 10), openai('b', 2), { provider: 'lmstudio' as const, model: 'c' }, openai('d'), openai('e', 40)];
  expect([2, 1, 0, 4, 3].map(index => strongerModel(models, index))).toEqual([1, 0, 4, undefined, undefined]);
  expect(strongerModel([{ ...openai('a', 2), effort: 'low' }, { ...openai('a', 2), effort: 'high' }, openai('b', 2)], 0)).toBe(1);
});

it('filters out models that lack what a worker needs', () => {
  expect(leadModelProblem(router('x/chat'), {})).toBeUndefined();
  expect(leadModelProblem(router('x/chat'), { tools: true, context: 128_000 })).toBeUndefined();
  expect(leadModelProblem(router('x/chat'), { tools: false })).toMatch(/tools/);
  expect(leadModelProblem(router('x/chat'), { context: 8_000 })).toMatch(/enough text/);
});

it('reads OpenRouter’s public list once, without a key, and treats a failure as unknown', async () => {
  const fetcher = vi.fn(async () => Response.json({ data: [{ id: 'x/chat', context_length: 64_000, supported_parameters: ['tools'], pricing: { prompt: '0.0000003', completion: '0.0000012' } }] }));
  const facts = leadFacts(fetcher as unknown as typeof fetch);
  expect(await facts(router('x/chat'))).toEqual({ price: { input: .3, output: 1.2 }, tools: true, context: 64_000 });
  expect(await facts(router('x/other'))).toEqual({});
  expect(await facts(openai('gpt-5-mini'))).toEqual({ price: { input: .25, output: 2 } });
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(fetcher.mock.calls[0])).not.toMatch(/authorization|x\/chat/i);
  expect(await leadFacts(async () => { throw new Error('offline'); })(router('x/chat'))).toEqual({});
});

it('asks Ollama and LM Studio about their own models', async () => {
  const seen: string[] = [];
  const facts = leadFacts((async (url: string, init?: RequestInit) => {
    seen.push(url + (init?.body ?? ''));
    if (url.endsWith('/api/show')) return Response.json({ capabilities: ['completion', 'tools'], model_info: { 'general.architecture': 'qwen3', 'qwen3.context_length': 262_144 } });
    if (url.endsWith('/api/ps')) return Response.json({ models: [{ name: 'qwen3:latest', context_length: 4096 }] });
    return Response.json({ models: [{ key: 'google/gemma', max_context_length: 131_072, capabilities: { trained_for_tool_use: true }, loaded_instances: [] },
      { key: 'old/chat', max_context_length: 65_536, capabilities: { trained_for_tool_use: false }, loaded_instances: [{ id: 'old/chat', config: { context_length: 40_000 } }] }] });
  }) as unknown as typeof fetch);
  const ollama = { provider: 'ollama' as const, model: 'qwen3' }, studio = (model: string) => ({ provider: 'lmstudio' as const, model });
  expect(await facts(ollama)).toEqual({ tools: true, context: 262_144, loaded: 4096 });
  expect(await facts(studio('google/gemma'))).toEqual({ tools: true, context: 131_072 });
  expect(await facts(studio('old/chat'))).toEqual({ context: 65_536, loaded: 40_000 });
  expect(await facts(studio('missing'))).toEqual({});
  expect(seen.every(item => item.startsWith('http://127.0.0.1:'))).toBe(true);
  // A chat asks the address its own connection uses.
  seen.length = 0;
  expect(await localFacts(ollama, (async (url: string) => { seen.push(url); return Response.json(url.endsWith('/api/ps') ? { models: [{ name: 'qwen3', context_length: 8192 }] } : {}); }) as unknown as typeof fetch, 'http://localhost:9000')).toMatchObject({ loaded: 8192 });
  expect(seen).toEqual(['http://localhost:9000/api/show', 'http://localhost:9000/api/ps']);
  expect(await leadFacts(async () => { throw new Error('not running'); })(ollama)).toEqual({});
});

it('doesn’t take one of Ollama’s cloud models for a model on this PC', async () => {
  const facts = leadFacts((async (url: string) => url.endsWith('/api/show')
    ? Response.json({ capabilities: ['tools'], remote_model: 'big-model', remote_host: 'https://ollama.com:443', model_info: {} }) : Response.json({ models: [] })) as unknown as typeof fetch);
  const renamed = { provider: 'ollama' as const, model: 'my-model' };
  expect(await facts(renamed)).toEqual({ tools: true, remote: true });
  expect(leadModelProblem(renamed, await facts(renamed))).toMatch(/Ollama’s servers/);
  // The name is enough when Ollama can't be asked.
  for (const model of ['gpt-oss:120b-cloud', 'glm-4.6:cloud']) expect(leadModelProblem({ provider: 'ollama', model }, {}), model).toMatch(/Ollama’s servers/);
  for (const model of ['qwen3', 'cloud-notes:7b']) expect(leadModelProblem({ provider: 'ollama', model }, {}), model).toBeUndefined();
});

it('prefers a model on this PC only when it is known to do the job', () => {
  const local = { provider: 'ollama' as const, model: 'qwen3' };
  expect(localReady(local, { tools: true, context: 262_144 })).toBe(true);
  expect(localReady(local, { tools: true })).toBe(true);
  for (const facts of [{}, { context: 262_144 }, { tools: false, context: 262_144 }, { tools: true, context: 262_144, loaded: 4096 }, { tools: true, context: 8192 }]) expect(localReady(local, facts), JSON.stringify(facts)).toBe(false);
  expect(localReady(openai('gpt-5-mini'), { tools: true, context: 262_144 })).toBe(false);
  const rules = (...positions: number[]) => modelRules([openai('a', 10), local, { provider: 'lmstudio', model: 'b' }], 'best', undefined, positions).join('\n');
  expect(rules(1, 2)).toContain('documentation to model 2 or 3.');
  expect(rules()).not.toContain('used where possible');
});

it('keeps good saved choices when one is damaged', () => {
  const good = { provider: 'openai', model: 'gpt-5-mini', models: [{ provider: 'lmstudio', model: 'a' }], preset: 'best', localFirst: true };
  expect(readSavedPicks({ a: good, b: { ...good, preset: 'odd' }, c: null, d: { ...good, provider: 'custom' } })).toEqual({ a: good });
  expect(readSavedPicks([])).toEqual({});
});

it('gives a scout no tool that can change a file', () => {
  const group = { id: 'g', number: 1, total: 2, scope: 'src', source: '', commit: '', lead: true } as FleetTask['group'];
  expect(fleetToolNames({ workspace: 'w', group }, false)).toContain('write_file');
  expect(fleetToolNames({ workspace: 'w', group: { ...group!, readOnly: true } }, false)).toEqual(['list_files', 'read_file', 'search_files', 'ask_user', 'finish']);
});
