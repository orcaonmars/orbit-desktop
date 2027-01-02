import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpStatusError, streamChat } from '../src/main/provider';
import { presets, type Connection, type Message } from '../src/shared';
import {
  answerParts, completionFrames, fixtureModel, fixtureStream, fixtureUsage, httpContracts, proposalFrames,
  toolCall, type HttpProvider,
} from './fixtures/provider-capabilities';

const message: Message = { id: 'contract-note', role: 'user', text: '写一句虚构的旅行笔记。' };
const tools = [{ type: 'function' as const, function: {
  name: toolCall.name,
  description: 'Return a fictional note in the fixture.',
  parameters: { type: 'object', properties: { note: { type: 'string' } }, required: ['note'] },
} }];

afterEach(() => vi.unstubAllGlobals());

it('lists every Desktop preset with an HTTP adapter; Codex uses its separate fake CLI suite', () => {
  expect([...Object.keys(httpContracts), 'codex'].sort()).toEqual(Object.keys(presets).sort());
});

// Only Pagoda's ordinary HTTP chat adapter is covered here, with synthetic SSE for every preset.
// A fixture proves the client contract, not support by a live model for tools, usage, or vision.
describe.each(Object.keys(httpContracts) as HttpProvider[])('%s HTTP capability contract', kind => {
  const { base, requestUsage, reportsUsage } = httpContracts[kind];
  const connection: Connection = { id: 'contract', name: 'Fixture', kind, model: fixtureModel,
    url: kind === 'custom' ? base : '' };

  function stub(response: Response) {
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe(base + '/chat/completions');
      expect(init.method).toBe('POST');
      return response;
    });
    vi.stubGlobal('fetch', fetch);
    return fetch;
  }

  it('streams split UTF-8, preserving token counts and distinguishing missing usage', async () => {
    const fetch = stub(fixtureStream(completionFrames(reportsUsage)).response);
    const chunks: string[] = [];
    const usage = vi.fn();
    const result = await streamChat(connection, undefined, [message], new AbortController().signal,
      chunk => chunks.push(chunk), undefined, undefined, undefined, undefined, { change: () => {}, usage });
    expect(fetch).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(fetch.mock.calls[0][1].body));
    expect(body).toMatchObject({ model: fixtureModel, stream: true, messages: [{ role: 'user', content: message.text }] });
    expect(body.stream_options).toEqual(requestUsage ? { include_usage: true } : undefined);
    expect(chunks).toEqual([...answerParts]);
    expect(result.content).toBe(answerParts.join(''));
    expect(result.calls).toEqual([]);
    expect(result.tokens).toBe(reportsUsage ? fixtureUsage.total_tokens : undefined);
    expect(usage).toHaveBeenCalledExactlyOnceWith(reportsUsage
      ? { input: 9, output: 4, total: 13 } : {});
  });

  it('assembles an explicitly requested tool proposal without running it', async () => {
    const fetch = stub(fixtureStream(proposalFrames()).response);
    const onDelta = vi.fn();
    const result = await streamChat(connection, undefined, [message], new AbortController().signal,
      onDelta, undefined, tools);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetch.mock.calls[0][1].body)).tools).toEqual(tools);
    expect(onDelta).not.toHaveBeenCalled();
    expect(result.content).toBe('');
    expect(result.calls).toEqual([toolCall]);
  });

  it('cancels after one part without reading again or reporting a finished usage receipt', async () => {
    const stream = fixtureStream(completionFrames(true));
    const fetch = stub(stream.response);
    const abort = new AbortController();
    const seen: string[] = [];
    const usage = vi.fn();
    await expect(streamChat(connection, undefined, [message], abort.signal, chunk => {
      seen.push(chunk);
      abort.abort();
    }, undefined, undefined, undefined, undefined, { change: () => {}, usage })).rejects.toThrow('Stopped.');
    expect(seen).toEqual([answerParts[0]]);
    expect(stream.pulls).toBe(1);
    expect(stream.cancelled).toBe(true);
    expect(usage).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('passes rate-limit metadata to the caller without retrying', async () => {
    const fetch = stub(new Response('{"error":{"message":"Fixture busy"}}', {
      status: 429, headers: { 'retry-after': '23' },
    }));
    const onDelta = vi.fn();
    const reply = streamChat(connection, undefined, [message], new AbortController().signal, onDelta);
    const failure: unknown = await reply.catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(HttpStatusError);
    expect(failure).toMatchObject({ status: 429, retryAfter: '23', interrupted: false });
    expect(onDelta).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
