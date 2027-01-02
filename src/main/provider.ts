import { randomUUID } from 'node:crypto';
import { checkReplySize, ReplyTooLong, responseReader } from './response-reader';
import { relayCache } from '../relay';
import { cacheBody, readCachedAnswer } from './relay-cache';
import { relayReason, switchReason, type RelayReason } from './relay-policy';
import { streamCodex } from './codex-provider';
import { attachmentContent, type UploadReader } from './attachment-turns';
import { ThinkingSplitter, type ReplyChunk } from './thinking';
import { anthropicBody, anthropicEvent, geminiBody, geminiEvent, nativeSearchHeaders, nativeSearchUrl, readEvents, usesNativeSearch, type NativeKind } from './native-search';
import { neverReached, reachErrorMessage, replyCutOffMessage, statusMessage, noImagesMessage } from '../friendly-error';
import { takesEffort } from '../model-notes';
import { UsageMeter } from './usage-meter';
import type { ReplyUsage } from '../shared';
import type { ChatBody } from './fleet/reply-limit';
import { addSource, reportSources, type ReportSources } from './search-sources';
import { isLocalProvider, presets, requiresWebSearch, webSearchProblem, maxDraftUploads, type Attachment, type Connection, type LocalProviderKind, type Message, type ProviderKind, type ToolCall } from '../shared';
import { noteOllama, passedOn, runsElsewhere } from './ollama-cloud';
import { photoModel, strictPhotoNotes } from '../photo-models';

type ToolDefinition = { type: 'function'; function: { name: string; description: string; parameters: object } };
type Signatures = { thought_signature?: string; thoughtSignature?: string };
type GatewayFields = Signatures & { extra_content?: { google?: Signatures }; provider_specific_fields?: Signatures };
type CallDelta = GatewayFields & { index?: number; id?: string; function?: { name?: string; arguments?: string } };
// A symbol follows a call through object spreads but stays out of saved chats, exports and IPC.
const gateway = Symbol('tool signatures');
type GatewayCall = ToolCall & { [gateway]?: { fields: GatewayFields; origin?: string } };

function keepSignatures(call: GatewayCall, item: CallDelta) {
  const fields = call[gateway]?.fields ?? {};
  function collect(from: Signatures | undefined, target: () => Signatures) {
    for (const key of ['thought_signature', 'thoughtSignature'] as const) {
      const value = from?.[key];
      if (typeof value === 'string') target()[key] = value;
    }
  }
  collect(item, () => fields);
  collect(item.extra_content?.google, () => (fields.extra_content ??= {}).google ??= {});
  collect(item.provider_specific_fields, () => fields.provider_specific_fields ??= {});
  if (Object.keys(fields).length) call[gateway] = { fields };
}

function callOrigin(connection: Connection, call: ToolCall) {
  return JSON.stringify([connection.id, providerBinding(connection), connection.model, call.id, call.name]);
}

/** Some servers write "no arguments" as an empty text, or leave out the ID that the answer goes back with. */
function wholeCall(call: GatewayCall, complete: boolean) {
  if (!complete) return call;
  if (!call.arguments.trim()) call.arguments = '{}';
  if (!call.id) call.id = 'call_' + randomUUID();
  return call;
}

export function signedFor(connection: Connection, call: GatewayCall) {
  const stored = call[gateway];
  return !!stored && connection.kind !== 'codex' && stored.origin === callOrigin(connection, call);
}

function chatCall(connection: Connection, call: GatewayCall) {
  return {
    id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments },
    ...(signedFor(connection, call) ? call[gateway]?.fields : {}),
  };
}

type Packet = { choices?: { finish_reason?: unknown; delta?: {
  role?: unknown;
  content?: string | null;
  reasoning_content?: unknown;
  reasoning?: unknown;
  tool_calls?: CallDelta[];
  annotations?: unknown;
}; message?: { annotations?: unknown; tool_calls?: CallDelta[] } }[]; usage?: { total_tokens?: number }; model?: unknown; error?: unknown };

export function providerUrl(kind: ProviderKind, input: string): string {
  const parsed = new URL(kind === 'custom' ? input : presets[kind].url);
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('Enter an HTTP or HTTPS base URL without credentials, a query, or a fragment.');
  }
  if (parsed.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)) {
    throw new Error('Use HTTPS for a remote model server.');
  }
  return parsed.href.replace(/\/+$/, '');
}

export function providerBinding(connection: Pick<Connection, 'kind' | 'url'>) {
  return JSON.stringify([connection.kind, providerUrl(connection.kind, connection.url)]);
}

async function request(connection: Connection, suffix: string, key: string | undefined, signal: AbortSignal, body?: object, relay = false) {
  const base = providerUrl(connection.kind, connection.url);
  return requestAt(base + '/' + suffix, key, signal, body, fetch, body ? connection : undefined, undefined, relay);
}

/** A failed provider response that keeps its HTTP status, so the key pool can schedule around it. */
export class HttpStatusError extends Error {
  constructor(message: string, readonly status: number, readonly retryAfter: string | null = null,
    readonly relay?: RelayReason, readonly interrupted = false,
    /** The broader reason that only an automatic order acts on. */
    readonly automatic?: RelayReason) {
    super(message);
  }
}

/** The connection was never made, so nothing was sent. */
export class UnreachedError extends Error {}

/** Whether a model answers on the owner's own PC, so asking it again costs nothing. An address Pagoda won't use is not on this PC. */
export function onThisPc({ kind, url, model }: Connection) {
  if (kind === 'codex' || runsElsewhere(kind, model)) return false;
  try { return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(providerUrl(kind, url)).hostname); }
  catch { return false; }
}

/** Whether a hosted service may bill a request that ended with this error. A plain refusal is not billed. */
export function mayBeBilled(connection: Connection, error: unknown) {
  // A subscription has no price for one reply, even when it finishes.
  if (connection.kind === 'codex' || onThisPc(connection) || error instanceof UnreachedError) return false;
  if (!(error instanceof HttpStatusError)) return true;
  return error.interrupted || error.status >= 500 && error.status !== 503 && error.status !== 529;
}

const tooLong = /context_length_exceeded|\b(?:context|prompt|input tokens?)\b[^.\n]{0,80}\b(?:too long|too large|exceeds?|longer than)\b|\b(?:exceeds?|maximum|longer than)\b[^.\n]{0,40}\bcontext\b/i;
const noTools = /\btools?\b[^.\n]{0,40}\b(?:not supported|unsupported)\b|\b(?:not support|no endpoints found that support)\b[^.\n]{0,20}\b(?:tools?|function calling)\b/i;

export function providerError(name: string, status?: number, detail = ''): string {
  // Only the cause is named. The service's own words can repeat a key or a part of the chat.
  if ([400, 404, 413, 422].includes(status!)) {
    if (tooLong.test(detail)) return `This chat is too long for the model at ${name}. Summarize it or choose a model with more room.`;
    if (noTools.test(detail)) return `The model at ${name} can’t use tools. Choose another or use Text block fallback in Settings > Models.`;
    if (/no endpoints found that support image/i.test(detail)) return noImagesMessage;
  }
  if (status === 401 || status === 403 || status === 404 || status === 429) return statusMessage(status, name);
  if (/\b(?:imag(?:e|es)|vision|multimodal)\b/i.test(detail)
      && /not support|only supports text|not capable|unavailable|does not accept|cannot (?:read|process)/i.test(detail)) {
    return noImagesMessage;
  }
  // Some providers, such as Gemini, refuse an expired or invalid key with 400 rather than 401.
  if (/\bAPI[ _-]?key\b[^.\n]{0,40}\b(?:expired|not valid|invalid|revoked)\b|\b(?:invalid|expired)[ _-]api[ _-]key\b|API_KEY_INVALID/i.test(detail)) {
    return statusMessage(401, name);
  }
  if (/no models? (?:is |are )?loaded|no loaded models?|load (?:a|the) model|model_not_loaded/i.test(detail)) {
    return `${name} is running, but no model is loaded. Load one, then try again.`;
  }
  if (status === undefined) return `Can’t reach ${name}. Make sure it’s running, then try again.`;
  return statusMessage(status, name);
}

function checkSignal(signal: AbortSignal, name = 'The server') {
  if (!signal.aborted) return;
  if (signal.reason?.name !== 'TimeoutError') throw new Error('Stopped.');
  throw new Error(name + ' took too long to respond. Try again in a moment.');
}

async function errorDetail(response: Response, signal: AbortSignal, relay: boolean) {
  if (!response.body) return '';
  if (response.status === 401 || response.status === 403 || !relay && response.status === 429) {
    void response.body.cancel().catch(() => undefined);
    return '';
  }
  const reader = responseReader(response.body, AbortSignal.any([signal, AbortSignal.timeout(3000)]));
  let result = '';
  const decoder = new TextDecoder('utf-8', { fatal: relay });
  try {
    let bytes = 0;
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return result + decoder.decode();
      if (bytes + chunk.value.length > 8192)
        return relay ? undefined : result + decoder.decode(chunk.value.subarray(0, 8192 - bytes));
      bytes += chunk.value.length;
      result += decoder.decode(chunk.value, { stream: true });
    }
  } catch {
    // A failed, truncated or oversized error body is not a confirmed empty rejection.
    return;
  } finally {
    reader.close();
  }
}

/**
 * OpenRouter's app attribution, so usage shows under Pagoda in its app rankings. Only https requests to
 * openrouter.ai get it, and it names the app and its public repository, nothing about the person or chat.
 */
export function openRouterAppHeaders(url: string): Record<string, string> {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' && parsed.hostname === 'openrouter.ai') {
      return { 'HTTP-Referer': 'https://github.com/orcaonmars/orbit-desktop', 'X-Title': 'Pagoda' };
    }
  } catch { /* An invalid address gets no extra headers. */ }
  return {};
}

async function requestAt(url: string, key: string | undefined, signal: AbortSignal, body?: object,
  fetcher = fetch, connection?: Connection, auth?: Record<string, string>, relay = false) {
  checkSignal(signal, connection?.name);
  let response: Response;
  try {
    response = await fetcher(url, {
      redirect: 'error', signal, method: body ? 'POST' : 'GET',
      headers: { ...(auth ?? (key ? { Authorization: 'Bearer ' + key } : {})), ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...openRouterAppHeaders(url) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    checkSignal(signal, connection?.name);
    // Keep the cause, such as a refused connection, a certificate or a proxy, so each gets its own line.
    if (connection) {
      const message = reachErrorMessage(error, connection.name) ?? providerError(connection.name);
      throw neverReached(error) ? new UnreachedError(message) : new Error(message);
    }
    if (error instanceof Error && (error.cause as { code?: string } | undefined)?.code === 'ECONNREFUSED') {
      throw new Error('Nothing is listening at ' + new URL(url).origin + '. Is your model server running?');
    }
    throw new Error(reachErrorMessage(error, new URL(url).host)
      ?? 'Could not reach the configured model server. Check its address and your network.');
  }
  if (signal.aborted) {
    void response.body?.cancel().catch(() => undefined);
    checkSignal(signal, connection?.name);
  }
  if (!response.ok) {
    if (connection) {
      const detail = await errorDetail(response, signal, relay);
      checkSignal(signal, connection.name);
      throw new HttpStatusError(providerError(connection.name, response.status, detail), response.status,
        response.headers.get('retry-after'), relay && detail !== undefined ? relayReason(response.status, detail) : undefined, false,
        relay ? switchReason(response.status, detail ?? '') : undefined);
    }
    void response.body?.cancel().catch(() => undefined);
    if (response.status === 401) throw new Error('The server rejected the API key.');
    if (response.status === 403) throw new Error('The server denied access to this model.');
    if (response.status === 429) throw new Error('The server is rate limited. Try again later.');
    if (response.status >= 500) throw new Error('The model server is unavailable (' + response.status + ').');
    throw new Error('The server rejected the request (' + response.status + ').');
  }
  return response;
}

type ModelCatalog = { data?: { id?: unknown }[]; models?: { name?: unknown; model?: unknown }[] };

/** Limit the response before parsing, including for a local service with no length header. */
async function readCatalog(response: Response, signal: AbortSignal): Promise<ModelCatalog | undefined> {
  if (!response.body) return;
  const reader = responseReader(response.body, signal);
  const limit = 4 * 1024 * 1024;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0, text = '';
  try {
    if (Number(response.headers.get('content-length')) > limit) return;
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.length;
      if (bytes > limit) return;
      text += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch {
    return undefined;
  } finally {
    reader.close();
  }
}

export async function listModels(connection: Connection, key?: string, timeoutMs = 8000): Promise<string[]> {
  if (connection.kind === 'codex') return [...new Set(['default', connection.model].filter(Boolean))];
  const signal = AbortSignal.timeout(timeoutMs);
  const response = await request(connection, 'models', key, signal);
  const payload = await readCatalog(response, signal);
  checkSignal(signal, connection.name);
  if (!Array.isArray(payload?.data)) throw new Error('The server did not return an OpenAI-compatible model list.');
  return modelNames(payload.data.map(item => item?.id));
}

/** OpenRouter lists its models to anyone, so a list says nothing about the key. This asks about the key itself. */
export async function checkOpenRouterKey(connection: Connection, key: string): Promise<void> {
  const response = await request(connection, 'key', key, AbortSignal.timeout(8000));
  await response.body?.cancel();
}

function modelNames(names: unknown[]): string[] {
  return [...new Set(names.filter((name): name is string =>
    typeof name === 'string' && name.trim().length > 0 && name.length <= 256 && !/[\p{Cc}\p{Cf}]/u.test(name)))].slice(0, 2000);
}

export async function probeLocalModels(kind: LocalProviderKind, fetcher = fetch, parent?: AbortSignal): Promise<string[]> {
  const endpoint = kind === 'lmstudio' ? 'http://127.0.0.1:1234/v1/models' : 'http://127.0.0.1:11434/api/tags';
  const timeout = AbortSignal.timeout(1500);
  const signal = parent ? AbortSignal.any([parent, timeout]) : timeout;
  const response = await requestAt(endpoint, undefined, signal, undefined, fetcher);
  const payload = await readCatalog(response, signal);
  checkSignal(signal, presets[kind].label);
  if (kind === 'lmstudio' && Array.isArray(payload?.data)) return modelNames(payload.data.map(item => item?.id));
  if (kind === 'ollama' && Array.isArray(payload?.models)) {
    const names = modelNames(payload.models.map(item => item?.name ?? item?.model));
    // A list without these fields says nothing, so only a clear answer is kept.
    for (const item of payload.models) { const name = item?.name ?? item?.model; if (typeof name === 'string' && names.includes(name) && passedOn(item)) noteOllama(name, item); }
    return names;
  }
  throw new Error('The local server returned an unreadable model list. Check that the selected server is running.');
}

export async function sendSetupTest(connection: Connection, key?: string): Promise<string> {
  if (!connection.model.trim()) throw new Error('Choose a model before running the test.');
  // The first request to a local model also loads it into memory, which can take a minute.
  const waitMs = isLocalProvider(connection.kind) ? 90_000 : 20_000;
  const result = await streamChat(connection, key, [{
    id: 'first-run-test', role: 'user', text: 'Say hello in one short sentence.',
  }], AbortSignal.timeout(waitMs), () => {});
  const reply = result.content.trim();
  if (!reply) throw new Error('The model returned no text. Choose a chat model and try again.');
  return reply.slice(0, 400);
}

export async function consumeStream(body: ReadableStream<Uint8Array>, onDelta: (text: string) => void,
  onThinking: (text: string) => void = () => {}, requireEnd: boolean | 'stop' = false, report?: ReportSources, meter = new UsageMeter(),
  signal?: AbortSignal, relay = false) {
  const reader = responseReader(body, signal);
  const decoder = new TextDecoder('utf-8', { fatal: relay });
  const calls = new Map<number, GatewayCall>();
  let buffer = '';
  let content = '';
  let thinking = '';
  let finished = false;
  let terminalPacket = false;
  // The provider stopped at its output token limit: a real ending, but not a finished answer.
  let cutOff = false;
  const sources = new Map<string, string>();
  const cite = (annotations: unknown) => {
    if (!Array.isArray(annotations)) return;
    for (const item of annotations.slice(0, 50)) {
      const citation = item && typeof item === 'object' ? (item as { type?: unknown; url_citation?: { url?: unknown; title?: unknown } }) : undefined;
      if (citation?.type !== 'url_citation') continue;
      const { url, title } = citation.url_citation ?? {};
      addSource(sources, url, title);
    }
  };
  const split = new ThinkingSplitter();
  const emit = (chunk: ReplyChunk) => {
    content += chunk.answer;
    thinking += chunk.thinking;
    checkReplySize(content.length + thinking.length);
    if (chunk.thinking) onThinking(chunk.thinking);
    if (chunk.answer) onDelta(chunk.answer);
  };
  const packet = (frame: string, delimited = true) => {
    const value = frame.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
    if (!value) return;
    if (value.trim() === '[DONE]') { finished = true; return; }
    let data: Packet;
    try { data = JSON.parse(value) as Packet; } catch { throw new Error('The server sent an invalid streaming response.'); }
    if (!data || typeof data !== 'object') throw new Error('The server reported an error during streaming.');
    if (relay && Object.keys(data).some(key =>
        !['id', 'object', 'created', 'model', 'system_fingerprint', 'service_tier', 'provider', 'choices', 'usage', 'error'].includes(key))) relay = false;
    if (data.error) {
      // Only a separate, explicit terminal rejection after plain visible text. EOF is not proof of rejection.
      if (relay && delimited && content && !thinking && !calls.size && !terminalPacket && !data.usage &&
          (data.choices === undefined || Array.isArray(data.choices) && data.choices.length === 0)) {
        const code = (data.error as { code?: unknown }).code;
        if (typeof code === 'number') {
          const reason = relayReason(code, value);
          if (reason) throw new HttpStatusError(replyCutOffMessage, code, null, reason, true);
        }
      }
      throw new Error('The server reported an error during streaming.');
    }
    if (typeof data.model === 'string' && data.model) meter.served = data.model;
    if (data.usage) meter.read(data.usage);
    const choice = data.choices?.[0];
    if (requireEnd === 'stop' && ((data.choices?.length ?? 0) > 1 || terminalPacket && choice)) {
      throw new Error('Unexpected photo reply.');
    }
    if (typeof choice?.finish_reason === 'string' && choice.finish_reason) {
      if (requireEnd === 'stop' && (choice.finish_reason !== 'stop' || terminalPacket)) throw new Error('Incomplete photo reply.');
      cutOff = choice.finish_reason === 'length';
      terminalPacket = true;
    }
    const delta = choice?.delta;
    if (relay && (data.usage || !Array.isArray(data.choices) || data.choices.length !== 1 || !delta ||
        Object.keys(choice).some(key => !['index', 'delta', 'finish_reason', 'logprobs'].includes(key)) ||
        delta.role !== undefined && delta.role !== 'assistant' || Object.keys(delta).some(key => key !== 'content' && key !== 'role') ||
        delta.content != null && typeof delta.content !== 'string')) relay = false;
    cite(delta?.annotations);
    cite(choice?.message?.annotations);
    const reasoning = typeof delta?.reasoning_content === 'string' ? delta.reasoning_content
      : typeof delta?.reasoning === 'string' ? delta.reasoning : '';
    emit(split.push(typeof delta?.content === 'string' ? delta.content : '', reasoning));
    for (const [position, item] of (delta?.tool_calls ?? choice?.message?.tool_calls ?? []).entries()) {
      const index = item.index ?? position;
      if (!Number.isSafeInteger(index) || index < 0 || index > 15) throw new Error('The server returned too many tool calls.');
      const call = calls.get(index) ?? { id: '', name: '', arguments: '' };
      call.id += item.id ?? '';
      call.name += item.function?.name ?? '';
      // Some servers send the finished object instead of its text.
      const args: unknown = item.function?.arguments;
      call.arguments += typeof args === 'string' ? args : args ? JSON.stringify(args) : '';
      keepSignatures(call, item);
      if (call.arguments.length > 262_144) throw new Error('Tool arguments exceeded the size limit.');
      calls.set(index, call);
    }
  };
  try {
    for (;;) {
      const part = await reader.read();
      buffer += part.done ? decoder.decode() : decoder.decode(part.value, { stream: true });
      checkReplySize(buffer.length, 2_000_000);
      let separator: RegExpExecArray | null;
      while ((separator = /\r?\n\r?\n/.exec(buffer)) !== null) {
        packet(buffer.slice(0, separator.index).replace(/\r\n/g, '\n'));
        buffer = buffer.slice(separator.index + separator[0].length);
        if (finished) break;
      }
      if (finished) break;
      if (part.done) { if (buffer.trim()) packet(buffer.replace(/\r\n/g, '\n'), false); break; }
    }
  } finally {
    reader.close();
    if (!signal?.aborted) emit(split.finish());
  }
  signal?.throwIfAborted();
  if (requireEnd && !terminalPacket && (requireEnd === 'stop' || !finished)) throw new Error('The stream ended before the model finished.');
  if (report) reportSources(report, sources);
  else if (sources.size) {
    const list = sourceList(sources);
    content += list;
    checkReplySize(content.length + thinking.length);
    onDelta(list);
  }
  return { content, ...(thinking ? { thinking } : {}), calls: [...calls.entries()].sort(([a], [b]) => a - b).map(([, call]) => wholeCall(call, !cutOff && (finished || terminalPacket))), tokens: meter.snapshot().total,
    ...(cutOff ? { cutOff: true as const } : {}) };
}

/** Reads a searched reply from Anthropic's or Gemini's own API, with the cited pages listed after it. */
export async function consumeNativeStream(kind: NativeKind, body: ReadableStream<Uint8Array>, onDelta: (text: string) => void,
  onThinking: (text: string) => void = () => {}, report?: ReportSources, meter = new UsageMeter(kind), signal?: AbortSignal) {
  let content = '', thinking = '', ended = false, cutOff = false;
  const sources = new Map<string, string>(), found = new Map<string, string>();
  const add = (into: Map<string, string>) => (url: unknown, title: unknown) => addSource(into, url, title);
  const sink = {
    text: (text: string) => { content += text; check(); onDelta(text); },
    thinking: (text: string) => { thinking += text; check(); onThinking(text); },
    source: add(sources),
    usage: (value: unknown) => meter.read(value),
    end: () => { ended = true; },
    limit: () => { cutOff = true; },
  };
  function check() { checkReplySize(content.length + thinking.length); }
  await readEvents(body, data => {
    if (kind === 'anthropic') anthropicEvent(data, sink, add(found)); else geminiEvent(data, sink);
    return kind === 'anthropic' && ended;
  }, signal);
  signal?.throwIfAborted();
  if (!ended) throw new Error('The stream ended before the model finished.');
  // Anthropic cites the pages it quotes. Without a citation, the pages it searched are the next best list.
  const cited = sources.size ? sources : found;
  if (report) reportSources(report, sources, found);
  else if (cited.size) {
    const listed = sourceList(cited);
    content += listed;
    check();
    onDelta(listed);
  }
  return { content, ...(thinking ? { thinking } : {}), calls: [] as ToolCall[], tokens: meter.snapshot().total, ...(cutOff ? { cutOff: true as const } : {}) };
}

/** The web pages a searched reply cited, as a Markdown list after the reply. */
export function sourceList(sources: Map<string, string>) {
  const lines = [...sources].map(([url, title]) => {
    const label = (title || new URL(url).hostname).replace(/[[\]]/g, '');
    return '- [' + label + '](<' + url.replace(/[<>\s]/g, encodeURIComponent) + '>)';
  });
  return '\n\n**Sources**\n\n' + lines.join('\n');
}

/** Request fields that ask the provider to search the web. Empty when web search is off or unavailable. */
export function webSearchFields(connection: Connection) {
  if (!connection.webSearch || webSearchProblem(connection.kind, connection.model)) return {};
  if (connection.kind === 'openrouter') return /:online(?:$|:)/i.test(connection.model)
    ? {} : { plugins: [{ id: 'web', max_results: 5 }] };
  return { web_search_options: {} };
}

export function reasoning(connection: Connection) {
  const { kind, effort } = connection;
  if (!effort || !takesEffort(connection)) return {};
  return kind === 'openrouter' ? { reasoning: { effort } } : { reasoning_effort: effort };
}

/** Services that report usage in a stream when asked. Fleet can reach the LM Studio endpoint through a custom connection too. */
const asksUsage = ({ kind, url }: Connection) => ['openai', 'google', 'anthropic', 'ollama', 'xai'].includes(kind) || providerUrl(kind, url) === presets.lmstudio.url;

/** Where a request ends up, for the owner to agree to. Ollama passes some models on, so its address alone would mislead. */
export function recipientOf({ kind, url, model }: Connection) {
  const { origin } = new URL(providerUrl(kind, url));
  return runsElsewhere(kind, model) ? 'ollama.com (via ' + origin + ')' : origin;
}

/** A large model on this PC can write for a long time and costs nothing. A paired phone waits an hour for it too. */
export const replyLimit = (kind: ProviderKind) => (isLocalProvider(kind) ? 60 : 15) * 60_000;

export async function streamChat(connection: Connection, key: string | undefined, messages: Message[], signal: AbortSignal, onDelta: (text: string) => void, system?: string, tools?: ToolDefinition[], onThinking?: (text: string) => void, uploads?: UploadReader,
  wait?: { change: (waiting: boolean) => void; delayMs?: number; sources?: ReportSources; usage?: (value: ReplyUsage) => void; uncounted?: () => void; served?: (model: string | undefined) => void; relay?: boolean; noteLimit?: number; cache?: true;
    /** Sees the whole request just before it is sent. It adds the fields that limit the reply, or throws to send nothing. */
    limit?: (body: ChatBody) => Promise<object> }) {
  // A single turn is bounded even if the enclosing task has a much longer
  // budget. The caller's Stop, setup deadline or silent-reply watch can win first.
  signal = AbortSignal.any([signal, AbortSignal.timeout(replyLimit(connection.kind))]);
  checkSignal(signal, connection.name);
  // A reply stopped before its first word says nothing, and some services refuse an empty turn.
  const visible = messages.filter(message => message.status !== 'error' && !message.displayOnly
    && !(message.role === 'assistant' && message.status === 'cancelled' && !message.text && !message.toolCalls?.length));
  if (!connection.webSearch && requiresWebSearch(connection.kind, connection.model)) {
    throw new Error('This model always searches the web. Turn on web search or choose a different model.');
  }
  if (connection.webSearch) {
    const problem = webSearchProblem(connection.kind, connection.model);
    if (problem) throw new Error(problem);
    const question = visible[0];
    if (uploads || visible.length !== 1 || question.role !== 'user' || !question.id || question.attachments?.length ||
      question.toolId || question.toolCalls?.length) throw new Error('Send a single web search question without files or task context.');
  }
  const content = await attachmentContent(visible, uploads);
  checkSignal(signal, connection.name);
  if (connection.kind === 'codex' && content.some(Array.isArray)) {
    throw new Error('This model accepts text and documents, not images. Choose another model for images.');
  }
  const turns: ChatBody['messages'] = visible.map((message, index) => ({
    role: message.role === 'tool' && !message.toolId ? 'user' : message.role,
    content: content[index],
    ...(message.toolId ? { tool_call_id: message.toolId } : {}),
    ...(message.toolCalls?.length ? { tool_calls: message.toolCalls.map(call => chatCall(connection, call)) } : {}),
  }));
  let waiting = false;
  let hadOutput = false;
  let sent = false;
  const timer = wait && setTimeout(() => {
    waiting = true;
    wait.change(true);
  }, wait.delayMs ?? 20_000);
  const clearWait = () => {
    clearTimeout(timer);
    if (waiting) {
      waiting = false;
      wait?.change(false);
    }
  };
  function progress(emit: ((text: string) => void) | undefined) {
    return (text: string) => {
      hadOutput = true;
      clearWait();
      checkSignal(signal, connection.name);
      emit?.(text);
      checkSignal(signal, connection.name);
    };
  }
  const search = webSearchFields(connection);
  const relay = wait?.relay === true && !tools?.length && !uploads && !connection.webSearch &&
    !visible.some(turn => turn.attachments?.length || turn.role === 'tool' || turn.toolId || turn.toolCalls?.length);
  const native = usesNativeSearch(connection) ? connection.kind : undefined;
  const cache = wait?.cache === true && relay ? relayCache(connection) : undefined;
  try {
    if (wait?.cache !== undefined && (!cache || !visible.length || visible.some(turn => turn.role !== 'user' && turn.role !== 'assistant')))
      throw new Error('Review this model again before requesting a cache.');
    if (connection.kind === 'codex') {
      const plan = await streamCodex(connection.model, turns, signal, progress(onDelta), system, tools);
      wait?.served?.(undefined);
      wait?.usage?.({ total: plan.tokens });
      return plan;
    }
    // An address Pagoda refuses fails here, before anything is sent.
    providerUrl(connection.kind, connection.url);
    sent = true;
    const plain = async (body: ChatBody & Record<string, unknown>) => {
      const fields = await wait?.limit?.(body);
      checkSignal(signal, connection.name);
      return request(connection, 'chat/completions', key, signal, { ...body, ...fields }, relay);
    };
    const response = cache === 'messages'
      ? await requestAt(nativeSearchUrl('anthropic', connection.url, connection.model), key, signal,
        cacheBody(connection, visible, system, wait?.noteLimit), fetch, connection, nativeSearchHeaders('anthropic', key), true)
      : native ? await requestAt(nativeSearchUrl(native, providerUrl(connection.kind, connection.url), connection.model), key, signal,
        native === 'anthropic' ? anthropicBody(connection, nativeTurns(visible, content), system) : geminiBody(nativeTurns(visible, content), system),
        fetch, connection, nativeSearchHeaders(native, key))
      : await plain({
        model: connection.model, stream: true, ...reasoning(connection), ...search,
        // A reasoning-enabled tool follow-up needs the private original reasoning. Pagoda does not replay it.
        ...(connection.kind === 'deepseek' && (tools?.length || visible.some(m => m.role === 'tool' || m.toolCalls?.length))
          ? { thinking: { type: 'disabled' } } : {}),
        ...(cache === 'gateway' ? { cache_control: { type: 'ephemeral' } } : {}),
        ...(relay && wait?.noteLimit ? { max_tokens: wait.noteLimit } : {}),
        ...(asksUsage(connection) ? { stream_options: { include_usage: true } } : {}),
        messages: system ? [{ role: 'system', content: system }, ...turns] : turns,
        // A search can never run a task tool, even through a general model gateway.
        ...(tools?.length && !connection.webSearch ? { tools } : {}),
      });
    if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
      void response.body?.cancel().catch(() => undefined);
      throw new Error("The model sent a reply Pagoda couldn’t read. Check the server and try again.");
    }
    try {
      const meter = new UsageMeter(cache === 'messages' ? 'anthropic' : native);
      const result = cache === 'messages' ? await readCachedAnswer(response.body, progress(onDelta), meter, signal)
        : native ? await consumeNativeStream(native, response.body, progress(onDelta), progress(onThinking), wait?.sources, meter, signal)
        : await consumeStream(response.body, progress(onDelta), progress(onThinking), wait?.noteLimit ? 'stop' : true, wait?.sources, meter, signal, relay);
      checkSignal(signal, connection.name);
      wait?.served?.(meter.served);
      wait?.usage?.(meter.snapshot(connection));
      for (const call of result.calls as GatewayCall[]) {
        const stored = call[gateway];
        if (stored) stored.origin = callOrigin(connection, call);
      }
      return connection.webSearch ? { ...result, calls: [] as ToolCall[] } : result;
    } catch (error) {
      checkSignal(signal, connection.name);
      if (error instanceof ReplyTooLong) throw error;
      if (relay && error instanceof HttpStatusError && error.interrupted) throw error;
      // Words that already arrived stay on screen; the line below them says the reply was cut off.
      if (hadOutput) throw new Error(replyCutOffMessage);
      throw new Error(reachErrorMessage(error, connection.name) ?? "The model sent a reply Pagoda couldn’t read. Check the server and try again.");
    }
  } catch (error) {
    // No receipt came back, which says nothing about what the service charged.
    if (sent && mayBeBilled(connection, error)) wait?.uncounted?.();
    throw error;
  } finally { clearWait(); }
}

/** Exactly one approved request, with no tools, search, retries, or continuation. */
/** Servers without strict structured output are asked for the same JSON object in words. */
function jsonNotes(labels: string[]) {
  return 'Reply with only a JSON object, no code fence, whose keys are exactly ' + labels.map(label => JSON.stringify(label)).join(', ')
    + ' and whose values are the notes as strings.';
}

export async function photoCompletion(connection: Connection, key: string | undefined, text: string, system: string,
  signal: AbortSignal, outputLimit: number, photos?: { files: Attachment[]; labels: string[]; reader: UploadReader }, reviewNotes = false, sending = () => {}) {
  if (!photoModel(connection) ||
    photos && (!photos.files.length || photos.files.length > maxDraftUploads || photos.files.length !== photos.labels.length ||
      photos.files.some(file => file.kind !== 'image'))) throw new Error('Review the photo destination again.');
  const [content] = await attachmentContent([{ role: 'user', id: 'photos', text, attachments: photos?.files }], photos?.reader);
  const strict = strictPhotoNotes(connection);
  if (Array.isArray(content) && strict) {
    for (const part of content) if (part.type === 'image_url') Object.assign(part.image_url, { detail: 'high' });
  }
  const schema = photos && strict && { type: 'object', additionalProperties: false, required: photos.labels,
    properties: Object.fromEntries(photos.labels.map(label => [label, { type: 'string' }])) };
  providerUrl(connection.kind, connection.url);
  sending();
  const response = await request(connection, 'chat/completions', key, signal, {
    model: connection.model, ...reasoning(connection), stream: true,
    ...(asksUsage(connection) ? { stream_options: { include_usage: true } } : {}),
    ...(strict ? { max_completion_tokens: outputLimit } : { max_tokens: outputLimit }),
    messages: [{ role: 'system', content: photos && !strict ? system + ' ' + jsonNotes(photos.labels) : system }, { role: 'user', content }],
    ...(schema ? { response_format: { type: 'json_schema', json_schema: { name: 'photo_notes', strict: true, schema } } } : {}),
  }, !photos && reviewNotes);
  if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
    void response.body?.cancel().catch(() => undefined);
    throw new Error('Incomplete photo reply.');
  }
  const meter = new UsageMeter();
  const result = await consumeStream(response.body, () => {}, undefined, 'stop', undefined, meter, signal);
  if (result.calls.length || !result.content.trim()) throw new Error('Incomplete photo reply.');
  return { content: result.content.trim(), usage: meter.snapshot(connection) };
}

/** Turns for a native searched reply: tool results are read as the owner's text, and tool calls are left out. */
function nativeTurns(messages: readonly Message[], content: Awaited<ReturnType<typeof attachmentContent>>) {
  return messages.map((message, index) => ({ role: message.role === 'assistant' ? 'assistant' as const : 'user' as const, content: content[index] }));
}
