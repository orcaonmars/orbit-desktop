import { afterEach, expect, it, vi } from 'vitest';
import { listModels, sendSetupTest, streamChat } from '../src/main/provider';
import { presets, type Connection } from '../src/shared';
import { setupProblem } from '../src/ui/onboarding';

afterEach(() => vi.unstubAllGlobals());

const routes = [
  ['mistral', 'https://api.mistral.ai/v1'],
  ['groq', 'https://api.groq.com/openai/v1'],
  ['deepseek', 'https://api.deepseek.com'],
  ['xai', 'https://api.x.ai/v1'],
] as const;

for (const [kind, base] of routes) {
  it('tests ' + kind + ' with the model its own catalog returned', async () => {
    const connection: Connection = { kind, id: 'test', name: presets[kind].label, model: '', url: 'https://wrong.invalid' };
    const credential = crypto.randomUUID();
    const fetcher = vi.fn(async (url: string, init: RequestInit) => {
      expect(init.redirect).toBe('error');
      expect(new Headers(init.headers).get('Authorization')).toBe('Bearer ' + credential);
      if (url === base + '/models' && init.method === 'GET')
        return Response.json({ data: [{ id: 'listed-model' }] });
      expect(url).toBe(base + '/chat/completions');
      expect(init.method).toBe('POST');
      expect(JSON.parse(String(init.body))).toMatchObject({ model: 'listed-model', stream: true });
      return new Response('data: {"choices":[{"delta":{"content":"It "}}]}\n\ndata: {"choices":[{"delta":{"content":"works."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
        { headers: { 'content-type': 'text/event-stream' } });
    });
    vi.stubGlobal('fetch', fetcher);
    const [model] = await listModels(connection, credential);
    expect(model).toBe('listed-model');
    expect(setupProblem({ ...connection, model }, '', [model])?.field).toBe('key');
    expect(await sendSetupTest({ ...connection, model }, credential)).toBe('It works.');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
}

it.each([false, true])('does not quietly use a hosted agent with its own tools (search: %s)', async webSearch => {
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
  const connection: Connection = { kind: 'groq', id: 'test', name: 'Groq', model: 'groq/compound-mini', url: '', webSearch };
  await expect(streamChat(connection, undefined, [{ role: 'user', id: 'u', text: 'Hello' }], AbortSignal.timeout(1000), () => {})).rejects.toThrow(/search/);
  expect(fetcher).not.toHaveBeenCalled();
});

it('continues a DeepSeek tool turn without retaining or sending private reasoning', async () => {
  const connection: Connection = { kind: 'deepseek', id: 'test', name: 'DeepSeek', model: 'chat', url: '' };
  const bodies: Record<string, unknown>[] = [];
  const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    bodies.push(body);
    if (body.tools || body.messages.some((m: { role: string }) => m.role === 'tool')) {
      if (body.thinking?.type !== 'disabled') return new Response('{}', { status: 400 });
    }
    const delta = body.tools ? { tool_calls: [{ index: 0, id: 'abc', function: { name: 'read_file', arguments: '{}' } }] } : { content: 'done' };
    return new Response('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: body.tools ? 'tool_calls' : 'stop' }] }) + '\n\ndata: [DONE]\n\n',
      { headers: { 'content-type': 'text/event-stream' } });
  });
  vi.stubGlobal('fetch', fetcher);
  const signal = AbortSignal.timeout(2000);
  const question = { role: 'user' as const, id: 'u', text: 'Read my approved note' };
  const defs = [{ type: 'function' as const, function: { name: 'read_file', description: 'Read an approved note', parameters: { type: 'object' } } }];
  const first = await streamChat(connection, undefined, [question], signal, () => {}, undefined, defs);
  expect(first.calls.map(c => c.name)).toEqual(['read_file']);
  const final = await streamChat(connection, undefined, [question, { role: 'assistant', id: 'a', text: '', toolCalls: first.calls },
    { role: 'tool', id: 't', toolId: 'abc', text: 'note' }], signal, () => {});
  expect(final.content).toBe('done');
  await streamChat(connection, undefined, [question], signal, () => {});
  expect(bodies.map(b => b.thinking)).toEqual([{ type: 'disabled' }, { type: 'disabled' }, undefined]);
  expect(JSON.stringify(bodies)).not.toContain('reasoning_content');
});
