import { afterEach, describe, expect, it, vi } from 'vitest';
import { anthropicBody, anthropicSearchTool, geminiBody, nativeSearchUrl } from '../src/main/native-search';
import { consumeNativeStream, streamChat } from '../src/main/provider';
import type { Connection } from '../src/shared';

const sse = (...packets: object[]) => packets.map(packet => 'data: ' + JSON.stringify(packet) + '\n\n').join('');
const body = (text: string) => new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new TextEncoder().encode(text)); controller.close(); } });
const claude: Connection = { id: 'a', kind: 'anthropic', name: 'Anthropic', url: '', model: 'claude-opus-5-5', webSearch: true, keyMask: '•••' };
const gemini: Connection = { id: 'g', kind: 'google', name: 'Gemini', url: '', model: 'models/gemini-2.5-flash', webSearch: true, keyMask: '•••' };

it('counts the text and thinking together at the reply limit', async () => {
  const chunk = (type: string, text: string) => ({ type: 'content_block_delta', delta: { type: type + '_delta', [type]: text } });
  const full = sse(chunk('thinking', 'a'.repeat(999_999)), chunk('text', 'x'));
  const result = await consumeNativeStream('anthropic', body(full + sse({ type: 'message_stop' })), () => {});
  expect(result.content).toBe('x');
  const shown: string[] = [];
  await expect(consumeNativeStream('anthropic', body(full + sse(chunk('text', 'y'))), text => shown.push(text)))
    .rejects.toThrow('Ask for a shorter answer');
  expect(shown).toEqual(['x']);
});

const anthropicReply = sse(
  { type: 'message_start', message: { usage: { input_tokens: 900 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'server_tool_use', id: 's', name: 'web_search', input: {} } },
  { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"query":"tide"}' } },
  { type: 'content_block_start', index: 1, content_block: { type: 'web_search_tool_result', tool_use_id: 's', content: [
    { type: 'web_search_result', url: 'https://tides.example/today', title: 'Tide table', encrypted_content: 'x' },
    { type: 'web_search_result', url: 'javascript:alert(1)', title: 'Bad' }] } },
  { type: 'content_block_start', index: 2, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 2, delta: { type: 'text_delta', text: 'High tide is at 14:10.' } },
  { type: 'content_block_delta', index: 2, delta: { type: 'citations_delta', citation: { type: 'web_search_result_location', url: 'https://tides.example/today', title: 'Tide  table', cited_text: '14:10' } } },
  { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 40 } },
  { type: 'message_stop' },
);

describe('native web search', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('picks the web search tool the model can use', () => {
    expect(anthropicSearchTool('claude-opus-5-5').type).toBe('web_search_20260318');
    expect(anthropicSearchTool('claude-sonnet-4-6').type).toBe('web_search_20260318');
    expect(anthropicSearchTool('claude-haiku-4-5').type).toBe('web_search_20250305');
    expect(anthropicSearchTool('claude-opus-4-20250514').type).toBe('web_search_20250305');
    expect(anthropicSearchTool('claude-3-7-sonnet-latest').type).toBe('web_search_20250305');
    expect(anthropicSearchTool('claude-fable-5-2')).toEqual({ type: 'web_search_20260318', name: 'web_search', max_uses: 5, response_inclusion: 'excluded' });
    expect(anthropicSearchTool('claude-haiku-4-5')).toEqual({ type: 'web_search_20250305', name: 'web_search', max_uses: 5 });
  });

  it('sends plain turns that start with the owner and alternate', () => {
    const turns = [{ role: 'assistant' as const, content: 'Hello' }, { role: 'user' as const, content: 'Tide?' },
      { role: 'user' as const, content: [{ type: 'text' as const, text: 'And this' }, { type: 'image_url' as const, image_url: { url: 'data:image/png;base64,AAAA' } }] },
      { role: 'assistant' as const, content: '' }, { role: 'assistant' as const, content: 'Checking.' }];
    expect(anthropicBody(claude, turns, 'Be brief.')).toEqual({ model: 'claude-opus-5-5', max_tokens: 32_000, stream: true, system: 'Be brief.',
      tools: [anthropicSearchTool('claude-opus-5-5')], messages: [
        { role: 'user', content: [{ type: 'text', text: 'Tide?' }, { type: 'text', text: 'And this' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }] },
        { role: 'assistant', content: [{ type: 'text', text: 'Checking.' }] }] });
    expect(geminiBody(turns)).toEqual({ tools: [{ google_search: {} }], contents: [
      { role: 'user', parts: [{ text: 'Tide?' }, { text: 'And this' }, { inline_data: { mime_type: 'image/png', data: 'AAAA' } }] },
      { role: 'model', parts: [{ text: 'Checking.' }] }] });
    expect(nativeSearchUrl('google', 'https://generativelanguage.googleapis.com/v1beta/openai', 'models/gemini-2.5-flash'))
      .toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse');
    expect(nativeSearchUrl('anthropic', 'https://api.anthropic.com/v1', 'x')).toBe('https://api.anthropic.com/v1/messages');
  });

  it('reads an Anthropic searched reply and lists the cited page once', async () => {
    const deltas: string[] = [];
    const result = await consumeNativeStream('anthropic', body(anthropicReply), text => deltas.push(text));
    expect(result.content).toBe('High tide is at 14:10.\n\n**Sources**\n\n- [Tide table](<https://tides.example/today>)');
    expect(deltas.join('')).toBe(result.content);
    expect(result.tokens).toBe(940);
    expect(result.calls).toEqual([]);
  });

  it('leaves the source list out if it would push the reply over the limit', async () => {
    const full = anthropicReply.replace('High tide is at 14:10.', 'a'.repeat(1_000_000));
    const lengths: number[] = [];
    await expect(consumeNativeStream('anthropic', body(full), text => lengths.push(text.length))).rejects.toThrow('Ask for a shorter answer');
    expect(lengths).toEqual([1_000_000]);
  });

  it('falls back to the searched pages when nothing is cited, and stops on a refusal', async () => {
    const plain = anthropicReply.replace(/data: \{"type":"content_block_delta","index":2,"delta":\{"type":"citations_delta".*\n\n/, '');
    expect((await consumeNativeStream('anthropic', body(plain), () => {})).content).toContain('- [Tide table](<https://tides.example/today>)');
    const refused = sse({ type: 'message_delta', delta: { stop_reason: 'refusal' } }, { type: 'message_stop' });
    await expect(consumeNativeStream('anthropic', body(refused), () => {})).rejects.toThrow('Anthropic declined');
    await expect(consumeNativeStream('anthropic', body(sse({ type: 'message_start', message: {} })), () => {})).rejects.toThrow('ended before');
  });

  it('reads a Gemini grounded reply with its thinking kept apart', async () => {
    const reply = sse(
      { candidates: [{ content: { role: 'model', parts: [{ text: 'Looking up tides', thought: true }, { text: 'High tide ' }] } }] },
      { candidates: [{ content: { role: 'model', parts: [{ text: 'is at 14:10.' }] }, finishReason: 'STOP',
        groundingMetadata: { groundingChunks: [{ web: { uri: 'https://vertexaisearch.example/r/1', title: 'tides.example' } }] } }],
        usageMetadata: { totalTokenCount: 321 } });
    const thoughts: string[] = [];
    const result = await consumeNativeStream('google', body(reply), () => {}, text => thoughts.push(text));
    expect(result).toEqual({ content: 'High tide is at 14:10.\n\n**Sources**\n\n- [tides.example](<https://vertexaisearch.example/r/1>)',
      thinking: 'Looking up tides', calls: [], tokens: 321 });
    expect(thoughts).toEqual(['Looking up tides']);
    await expect(consumeNativeStream('google', body(sse({ promptFeedback: { blockReason: 'SAFETY' } })), () => {})).rejects.toThrow('Gemini declined');
  });

  it('sends a searched chat to the native endpoint with the provider key header and no function tools', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(body(anthropicReply), { status: 200, headers: { 'content-type': 'text/event-stream' } });
    });
    const tools = [{ type: 'function' as const, function: { name: 'read_file', description: 'Read', parameters: {} } }];
    const result = await streamChat(claude, 'sk-test', [{ id: '1', role: 'user', text: 'Tide?' }], new AbortController().signal, () => {}, 'Be brief.', tools);
    expect(result.content).toMatch(/^High tide is at 14:10\./);
    expect(calls[0].url).toBe('https://api.anthropic.com/v1/messages');
    expect(calls[0].init.headers).toMatchObject({ 'x-api-key': 'sk-test', 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' });
    expect(calls[0].init.headers).not.toHaveProperty('Authorization');
    const sent = JSON.parse(String(calls[0].init.body));
    expect(sent.tools).toEqual([anthropicSearchTool('claude-opus-5-5')]);
    expect(sent.system).toBe('Be brief.');
    // Without search, the same connection keeps the OpenAI-compatible endpoint.
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(body(sse({ choices: [{ delta: { content: 'Hi' }, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n'), { status: 200, headers: { 'content-type': 'text/event-stream' } });
    });
    await streamChat({ ...claude, webSearch: false }, 'sk-test', [{ id: '1', role: 'user', text: 'Hi' }], new AbortController().signal, () => {});
    expect(calls[1].url).toBe('https://api.anthropic.com/v1/chat/completions');
    expect(calls[1].init.headers).toMatchObject({ Authorization: 'Bearer sk-test' });
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(body(sse({ candidates: [{ content: { parts: [{ text: 'Sunny.' }] }, finishReason: 'STOP' }] })), { status: 200, headers: { 'content-type': 'text/event-stream' } });
    });
    expect((await streamChat(gemini, 'g-key', [{ id: '1', role: 'user', text: 'Weather?' }], new AbortController().signal, () => {})).content).toBe('Sunny.');
    expect(calls[2].url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse');
    expect(calls[2].init.headers).toEqual({ 'x-goog-api-key': 'g-key', 'Content-Type': 'application/json' });
    expect(JSON.parse(String(calls[2].init.body))).toEqual({ contents: [{ role: 'user', parts: [{ text: 'Weather?' }] }], tools: [{ google_search: {} }] });
  });
});
