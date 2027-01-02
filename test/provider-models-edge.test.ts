import { afterEach, describe, expect, it, vi } from 'vitest';
import { listModels, probeLocalModels } from '../src/main/provider';
import { presets, type Connection, type ProviderKind } from '../src/shared';

const attribution = { 'HTTP-Referer': 'https://github.com/orcaonmars/orbit-desktop', 'X-Title': 'Pagoda' };

// CLI connections have no HTTP endpoint; exercised with a fake executable in codex-provider.test.ts.
const kinds = (Object.keys(presets) as ProviderKind[]).filter(kind => kind !== 'codex');
const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
const fakeKey = () => ['fake', 'models', Math.random().toString(36).slice(2)].join('-');

afterEach(() => { vi.unstubAllGlobals(); });

describe('model list requests', () => {
  for (const kind of kinds) {
    it(kind + ' asks its fixed models endpoint with a GET and a bearer header only', async () => {
      const seen: { url: string; init: RequestInit }[] = [];
      vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
        seen.push({ url, init });
        return json({ data: [{ id: 'a' }] });
      }));
      const key = fakeKey();
      const connection: Connection = { id: 'm', kind, name: presets[kind].label, model: '',
        url: kind === 'custom' ? 'https://models.example.test/v1///' : 'https://ignored.example.test' };
      expect(await listModels(connection, key)).toEqual(['a']);
      const base = kind === 'custom' ? 'https://models.example.test/v1' : presets[kind].url;
      expect(seen[0].url).toBe(base + '/models');
      expect(seen[0].url).not.toContain(key);
      expect(seen[0].init.method).toBe('GET');
      expect(seen[0].init.body).toBeUndefined();
      expect(seen[0].init.redirect).toBe('error');
      expect(seen[0].init.headers).toEqual({ Authorization: 'Bearer ' + key, ...(kind === 'openrouter' ? attribution : {}) });
    });
  }

  it('filters, deduplicates and caps model ids', async () => {
    const ids = [' ', '', 5, null, 'x'.repeat(257), 'keep', 'keep', 'y'.repeat(256),
      ...Array.from({ length: 2300 }, (_, index) => 'm' + index)];
    vi.stubGlobal('fetch', vi.fn(async () => json({ data: [...ids.map(id => ({ id })), null, {}] })));
    const names = await listModels({ id: 'm', kind: 'openai', name: 'OpenAI', url: '', model: '' });
    expect(names).toHaveLength(2000);
    expect(names.slice(0, 3)).toEqual(['keep', 'y'.repeat(256), 'm0']);
    expect(new Set(names).size).toBe(2000);
  });

  it('rejects a reply without a data array', async () => {
    for (const payload of [{}, { data: {} }, { models: [] }, []]) {
      vi.stubGlobal('fetch', vi.fn(async () => json(payload)));
      await expect(listModels({ id: 'm', kind: 'lmstudio', name: 'LM Studio', url: '', model: '' }))
        .rejects.toThrow('OpenAI-compatible model list');
    }
  });
});

describe('local probes', () => {
  it('reads Ollama names with a model fallback and LM Studio ids, with no key header', async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      seen.push({ url: String(url), init: init ?? {} });
      return String(url).endsWith('/api/tags')
        ? json({ models: [{ name: 'llama3:8b' }, { model: 'qwen3:4b' }, { name: 7 }, {}] })
        : json({ data: [{ id: 'local-a' }, { id: 'local-a' }] });
    });
    expect(await probeLocalModels('ollama', fetcher as typeof fetch)).toEqual(['llama3:8b', 'qwen3:4b']);
    expect(await probeLocalModels('lmstudio', fetcher as typeof fetch)).toEqual(['local-a']);
    expect(seen.map(item => item.url)).toEqual(['http://127.0.0.1:11434/api/tags', 'http://127.0.0.1:1234/v1/models']);
    for (const { init } of seen) expect(init.headers).toEqual({});
  });

  it('refuses a list in the other server shape', async () => {
    const fetcher = vi.fn(async () => json({ data: [{ id: 'x' }] }));
    await expect(probeLocalModels('ollama', fetcher as typeof fetch)).rejects.toThrow('unreadable model list');
  });
});
