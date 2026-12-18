import { responseReader } from './response-reader';
import type { Connection } from '../shared';

/**
 * Searched replies for Anthropic and Google Gemini. Their OpenAI-compatible endpoints offer no web search,
 * so a chat with **Search the web** on goes to each provider's own API instead. Only text and images are
 * sent; function tools are left out, as they are for OpenAI search models.
 */
type Part = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };
type Turn = { role: 'user' | 'assistant'; content: string | Part[] };
export type NativeKind = 'anthropic' | 'google';
export const nativeSearchLimits = { uses: 5, sources: 20, outputTokens: 32_000 } as const;

export function usesNativeSearch(connection: Connection): connection is Connection & { kind: NativeKind } {
  return Boolean(connection.webSearch) && (connection.kind === 'anthropic' || connection.kind === 'google');
}

/** Claude 4.6 and later take the web search tool with dynamic filtering; older models take the basic one. */
export function anthropicSearchTool(model: string) {
  const match = /claude-(?:opus|sonnet|haiku|fable|mythos)-(\d+)(?:-(\d{1,2}))?(?!\d)/i.exec(model);
  const major = Number(match?.[1] ?? 0), minor = Number(match?.[2] ?? 0);
  const current = major > 4 || (major === 4 && minor >= 6);
  // With filtering, the raw results the filter already read are dropped from the reply; Orbit only shows citations.
  return current ? { type: 'web_search_20260318', name: 'web_search', max_uses: nativeSearchLimits.uses, response_inclusion: 'excluded' }
    : { type: 'web_search_20250305', name: 'web_search', max_uses: nativeSearchLimits.uses };
}

const dataUrl = (url: string) => /^data:([\w.+-]+\/[\w.+-]+);base64,(.+)$/s.exec(url);

/** Tool results become user text, consecutive turns from one side merge, and the history starts with the owner. */
function plainTurns(turns: readonly Turn[]) {
  const merged: { role: 'user' | 'assistant'; parts: Part[] }[] = [];
  for (const turn of turns) {
    const parts = (typeof turn.content === 'string' ? [{ type: 'text' as const, text: turn.content }] : turn.content)
      .filter(part => part.type !== 'text' || part.text.trim());
    if (!parts.length) continue;
    const last = merged.at(-1);
    if (last?.role === turn.role) last.parts.push(...parts);
    else merged.push({ role: turn.role, parts: [...parts] });
  }
  while (merged[0]?.role === 'assistant') merged.shift();
  return merged;
}

export function anthropicBody(connection: Connection, turns: readonly Turn[], system?: string) {
  const messages = plainTurns(turns).map(({ role, parts }) => ({ role, content: parts.flatMap((part): object[] => {
    if (part.type === 'text') return [{ type: 'text', text: part.text }];
    const image = dataUrl(part.image_url.url);
    return image ? [{ type: 'image', source: { type: 'base64', media_type: image[1], data: image[2] } }] : [];
  }) }));
  return { model: connection.model, max_tokens: nativeSearchLimits.outputTokens, stream: true,
    ...(system ? { system } : {}), messages, tools: [anthropicSearchTool(connection.model)] };
}

export function geminiBody(turns: readonly Turn[], system?: string) {
  const contents = plainTurns(turns).map(({ role, parts }) => ({ role: role === 'assistant' ? 'model' : 'user', parts: parts.flatMap((part): object[] => {
    if (part.type === 'text') return [{ text: part.text }];
    const image = dataUrl(part.image_url.url);
    return image ? [{ inline_data: { mime_type: image[1], data: image[2] } }] : [];
  }) }));
  return { contents, ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}), tools: [{ google_search: {} }] };
}

/** The native endpoint next to the OpenAI-compatible base URL that Orbit stores. */
export function nativeSearchUrl(kind: NativeKind, base: string, model: string) {
  if (kind === 'anthropic') return base + '/messages';
  return base.replace(/\/openai$/, '') + '/models/' + encodeURIComponent(model.replace(/^models\//, '')) + ':streamGenerateContent?alt=sse';
}

export function nativeSearchHeaders(kind: NativeKind, key: string | undefined): Record<string, string> {
  if (!key) return {};
  return kind === 'anthropic' ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' } : { 'x-goog-api-key': key };
}

type Sink = { text: (text: string) => void; thinking: (text: string) => void; source: (url: unknown, title: unknown) => void; usage: (value: unknown) => void; end: () => void;
  /** The model stopped at its output token limit. */
  limit?: () => void };
type Event = Record<string, unknown> | undefined;
const object = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const list = (value: unknown) => Array.isArray(value) ? value.slice(0, 100) : [];

/**
 * Reads one Anthropic stream event. Text and citations are kept; the search request, its encrypted results
 * and any filtering code are not shown. Result pages are kept only as fallback sources.
 */
export function anthropicEvent(data: Event, sink: Sink, fallback: (url: unknown, title: unknown) => void) {
  const type = data?.type;
  if (type === 'error') throw new Error('The server reported an error during streaming.');
  if (type === 'message_start') {
    sink.usage(object(data?.message)?.usage);
  }
  if (type === 'content_block_start') {
    const block = object(data?.content_block);
    if (block?.type === 'web_search_tool_result') for (const item of list(block.content)) fallback(object(item)?.url, object(item)?.title);
  }
  if (type === 'content_block_delta') {
    const delta = object(data?.delta);
    if (delta?.type === 'text_delta' && typeof delta.text === 'string') sink.text(delta.text);
    if (delta?.type === 'thinking_delta' && typeof delta.thinking === 'string') sink.thinking(delta.thinking);
    if (delta?.type === 'citations_delta') {
      const citation = object(delta.citation);
      if (citation?.type === 'web_search_result_location') sink.source(citation.url, citation.title);
    }
  }
  if (type === 'message_delta') {
    sink.usage(data?.usage);
    if (object(data?.delta)?.stop_reason === 'refusal') throw new Error('Anthropic declined to answer this request.');
    if (object(data?.delta)?.stop_reason === 'max_tokens') sink.limit?.();
  }
  if (type === 'message_stop') sink.end();
}

/** Reads one Gemini stream chunk. Grounding chunks name the pages the answer drew on. */
export function geminiEvent(data: Event, sink: Sink) {
  if (data?.error) throw new Error('The server reported an error during streaming.');
  if (typeof object(data?.promptFeedback)?.blockReason === 'string') throw new Error('Gemini declined to answer this request.');
  const candidate = object(list(data?.candidates)[0]);
  for (const part of list(object(candidate?.content)?.parts)) {
    const item = object(part);
    if (typeof item?.text !== 'string') continue;
    if (item.thought === true) sink.thinking(item.text); else sink.text(item.text);
  }
  for (const chunk of list(object(candidate?.groundingMetadata)?.groundingChunks)) {
    const web = object(object(chunk)?.web);
    sink.source(web?.uri, web?.title);
  }
  sink.usage(data?.usageMetadata);
  if (typeof candidate?.finishReason === 'string') {
    if (['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII'].includes(candidate.finishReason)) throw new Error('Gemini declined to answer this request.');
    if (candidate.finishReason === 'MAX_TOKENS') sink.limit?.();
    sink.end();
  }
}

/** Reads a server-sent event stream and hands each JSON payload to the reader. */
export async function readEvents(body: ReadableStream<Uint8Array>, read: (data: Event) => boolean | void, signal?: AbortSignal, strict = false) {
  const reader = responseReader(body, signal);
  const decoder = new TextDecoder('utf-8', { fatal: strict });
  let buffer = '';
  const frame = (text: string) => {
    const value = text.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
    if (strict && value.trim() === '[DONE]') throw new Error('Unexpected end of reply.');
    if (!value || value.trim() === '[DONE]') return false;
    let data: unknown;
    try { data = JSON.parse(value); } catch { throw new Error('The server sent an invalid streaming response.'); }
    return read(object(data)) === true;
  };
  try {
    for (;;) {
      const part = await reader.read();
      buffer += part.done ? decoder.decode() : decoder.decode(part.value, { stream: true });
      if (buffer.length > 2_000_000) throw new Error('The server sent an oversized streaming frame.');
      let separator: RegExpExecArray | null;
      while ((separator = /\r?\n\r?\n/.exec(buffer)) !== null) {
        const done = frame(buffer.slice(0, separator.index).replace(/\r\n/g, '\n'));
        buffer = buffer.slice(separator.index + separator[0].length);
        if (done) return;
      }
      if (part.done && strict && buffer.trim()) throw new Error('Incomplete event.');
      if (part.done) { if (buffer.trim()) frame(buffer.replace(/\r\n/g, '\n')); return; }
    }
  } finally {
    reader.close();
  }
}
