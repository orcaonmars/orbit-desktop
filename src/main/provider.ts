import { attachmentContent, type UploadReader } from './attachment-turns';
import { ThinkingSplitter, type ReplyChunk } from './thinking';
import { presets, type Connection, type LocalProviderKind, type Message, type ProviderKind, type ToolCall } from '../shared';

type ToolDefinition = { type: 'function'; function: { name: string; description: string; parameters: object } };
type Packet = { choices?: { finish_reason?: unknown; delta?: {
  content?: string | null;
  reasoning_content?: unknown;
  reasoning?: unknown;
  tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[];
} }[]; usage?: { total_tokens?: number }; error?: unknown };

export function providerUrl(kind: ProviderKind, input: string): string {
  const parsed = new URL(kind === 'custom' ? input : presets[kind].url);
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('Enter an HTTP or HTTPS base URL without credentials, a query, or a fragment.');
  }
  return parsed.href.replace(/\/+$/, '');
}

async function request(connection: Connection, suffix: string, key: string | undefined, signal: AbortSignal, body?: object) {
  const base = providerUrl(connection.kind, connection.url);
  return requestAt(base + '/' + suffix, key, signal, body, fetch, body ? connection : undefined);
}

export function providerError(name: string, status?: number, detail = ''): string {
  if (status === 401 || status === 403) return `${name} didn't accept the API key. Check it in Settings.`;
  if (status === 404) return `Couldn't find the model server at that address. Check the address and model in Settings.`;
  if (status === 429) return `${name} says you've hit a limit. Wait a minute, then try again.`;
  if (/\b(?:imag(?:e|es)|vision|multimodal)\b/i.test(detail)
      && /not support|only supports text|not capable|unavailable|does not accept|cannot (?:read|process)/i.test(detail)) {
    return "This model can't read images. Pick a vision model, or remove the image.";
  }
  if (/no models? (?:is |are )?loaded|no loaded models?|load (?:a|the) model|model_not_loaded/i.test(detail)) {
    return `${name} is running, but no model is loaded. Load one, then try again.`;
  }
  if (status === undefined) return `Can't reach ${name}. Make sure it's running, then try again.`;
  return status >= 500 ? `${name} is unavailable. Try again later.` : `${name} rejected the request. Check the model in Settings.`;
}

async function errorDetail(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) return '';
  let result = '';
  const decoder = new TextDecoder();
  try {
    while (result.length < 8192) {
      const chunk = await reader.read();
      if (chunk.done) break;
      result += decoder.decode(chunk.value.subarray(0, 8192 - result.length), { stream: true });
    }
    return result;
  } catch {
    return '';
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

async function requestAt(url: string, key: string | undefined, signal: AbortSignal, body?: object,
  fetcher = fetch, connection?: Connection) {
  let response: Response;
  try {
    response = await fetcher(url, {
      redirect: 'error', signal, method: body ? 'POST' : 'GET',
      headers: { ...(key ? { Authorization: 'Bearer ' + key } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    if (signal.aborted) throw new Error(signal.reason?.name === 'TimeoutError' ? 'The server took too long to respond.' : 'Stopped.');
    if (connection) throw new Error(providerError(connection.name));
    if (error instanceof Error && (error.cause as { code?: string } | undefined)?.code === 'ECONNREFUSED') {
      throw new Error('Nothing is listening at ' + new URL(url).origin + '. Is your model server running?');
    }
    throw new Error('Could not reach the configured model server. Check its address and connection.');
  }
  if (!response.ok) {
    if (connection) {
      const detail = [401, 403, 429].includes(response.status)
        ? await response.body?.cancel().then(() => '', () => '')
        : await errorDetail(response);
      throw new Error(providerError(connection.name, response.status, detail));
    }
    await response.body?.cancel().catch(() => undefined);
    if (response.status === 401) throw new Error('The server rejected the API key.');
    if (response.status === 403) throw new Error('The server denied access to this model.');
    if (response.status === 429) throw new Error('The server is rate limited. Try again later.');
    if (response.status >= 500) throw new Error('The model server is unavailable (' + response.status + ').');
    throw new Error('The server rejected the request (' + response.status + ').');
  }
  return response;
}

export async function listModels(connection: Connection, key?: string, timeoutMs = 8000): Promise<string[]> {
  const response = await request(connection, 'models', key, AbortSignal.timeout(timeoutMs));
  const payload = await response.json().catch(() => undefined) as { data?: { id?: unknown }[] } | undefined;
  if (!Array.isArray(payload?.data)) throw new Error('The server did not return an OpenAI-compatible model list.');
  return modelNames(payload.data.map(item => item?.id));
}

function modelNames(names: unknown[]): string[] {
  return [...new Set(names.filter((name): name is string =>
    typeof name === 'string' && name.trim().length > 0 && name.length <= 256))].slice(0, 200);
}

export async function probeLocalModels(kind: LocalProviderKind, fetcher = fetch): Promise<string[]> {
  const endpoint = kind === 'lmstudio' ? 'http://127.0.0.1:1234/v1/models' : 'http://127.0.0.1:11434/api/tags';
  const response = await requestAt(endpoint, undefined, AbortSignal.timeout(1500), undefined, fetcher);
  const payload = await response.json().catch(() => undefined) as {
    data?: { id?: unknown }[]; models?: { name?: unknown; model?: unknown }[];
  } | undefined;
  if (kind === 'lmstudio' && Array.isArray(payload?.data)) return modelNames(payload.data.map(item => item?.id));
  if (kind === 'ollama' && Array.isArray(payload?.models)) return modelNames(payload.models.map(item => item?.name ?? item?.model));
  throw new Error('The local server returned an unreadable model list. Check that the selected service is running.');
}

export async function sendSetupTest(connection: Connection, key?: string): Promise<string> {
  if (!connection.model.trim()) throw new Error('Choose a model before running the test.');
  const result = await streamChat(connection, key, [{
    id: 'first-run-test', role: 'user', text: 'Say hello in one short sentence.',
  }], AbortSignal.timeout(20_000), () => {});
  const reply = result.content.trim();
  if (!reply) throw new Error('The model returned no text. Choose a chat model and try again.');
  return reply.slice(0, 400);
}

export async function consumeStream(body: ReadableStream<Uint8Array>, onDelta: (text: string) => void,
  onThinking: (text: string) => void = () => {}, requireEnd = false) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const calls = new Map<number, ToolCall>();
  let buffer = '';
  let content = '';
  let thinking = '';
  let tokens: number | undefined;
  let finished = false;
  let terminalPacket = false;
  const split = new ThinkingSplitter();
  const emit = (chunk: ReplyChunk) => {
    content += chunk.answer;
    thinking += chunk.thinking;
    if (content.length + thinking.length > 1_000_000) throw new Error('The streamed reply exceeded the size limit.');
    if (chunk.thinking) onThinking(chunk.thinking);
    if (chunk.answer) onDelta(chunk.answer);
  };
  const packet = (frame: string) => {
    const value = frame.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
    if (!value) return;
    if (value.trim() === '[DONE]') { finished = true; return; }
    let data: Packet;
    try { data = JSON.parse(value) as Packet; } catch { throw new Error('The server sent an invalid streaming response.'); }
    if (!data || typeof data !== 'object' || data.error) throw new Error('The server reported an error during streaming.');
    if (Number.isSafeInteger(data.usage?.total_tokens)) tokens = data.usage?.total_tokens;
    const choice = data.choices?.[0];
    if (typeof choice?.finish_reason === 'string' && choice.finish_reason) terminalPacket = true;
    const delta = choice?.delta;
    const reasoning = typeof delta?.reasoning_content === 'string' ? delta.reasoning_content
      : typeof delta?.reasoning === 'string' ? delta.reasoning : '';
    emit(split.push(typeof delta?.content === 'string' ? delta.content : '', reasoning));
    for (const item of delta?.tool_calls ?? []) {
      const index = item.index ?? 0;
      if (!Number.isSafeInteger(index) || index < 0 || index > 15) throw new Error('The server returned too many tool calls.');
      const call = calls.get(index) ?? { id: '', name: '', arguments: '' };
      call.id += item.id ?? '';
      call.name += item.function?.name ?? '';
      call.arguments += item.function?.arguments ?? '';
      if (call.arguments.length > 262_144) throw new Error('Tool arguments exceeded the size limit.');
      calls.set(index, call);
    }
  };
  try {
    for (;;) {
      const part = await reader.read();
      buffer += part.done ? decoder.decode() : decoder.decode(part.value, { stream: true });
      if (buffer.length > 2_000_000) throw new Error('The server sent an oversized streaming frame.');
      let separator: RegExpExecArray | null;
      while ((separator = /\r?\n\r?\n/.exec(buffer)) !== null) {
        packet(buffer.slice(0, separator.index).replace(/\r\n/g, '\n'));
        buffer = buffer.slice(separator.index + separator[0].length);
        if (finished) break;
      }
      if (finished) break;
      if (part.done) { if (buffer.trim()) packet(buffer.replace(/\r\n/g, '\n')); break; }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
    emit(split.finish());
  }
  if (requireEnd && !finished && !terminalPacket) throw new Error('The stream ended before the model finished.');
  return { content, ...(thinking ? { thinking } : {}), calls: [...calls.entries()].sort(([a], [b]) => a - b).map(([, call]) => call), tokens };
}

export async function streamChat(connection: Connection, key: string | undefined, messages: Message[], signal: AbortSignal, onDelta: (text: string) => void, system?: string, tools?: ToolDefinition[], onThinking?: (text: string) => void, uploads?: UploadReader,
  wait?: { change: (waiting: boolean) => void; delayMs?: number }) {
  const visible = messages.filter(message => message.status !== 'error' && !message.displayOnly);
  const content = await attachmentContent(visible, uploads);
  const turns: object[] = visible.map((message, index) => ({
    role: message.role === 'tool' && !message.toolId ? 'user' : message.role,
    content: content[index],
    ...(message.toolId ? { tool_call_id: message.toolId } : {}),
    ...(message.toolCalls?.length ? { tool_calls: message.toolCalls.map(call => ({
      id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments },
    })) } : {}),
  }));
  let waiting = false;
  let hadOutput = false;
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
      emit?.(text);
    };
  }
  try {
    const response = await request(connection, 'chat/completions', key, signal, {
      model: connection.model, stream: true,
      messages: system ? [{ role: 'system', content: system }, ...turns] : turns,
      ...(tools?.length ? { tools } : {}),
    });
    if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error("The model sent a reply Orbit couldn't read. Check the server and try again.");
    }
    try {
      return await consumeStream(response.body, progress(onDelta), progress(onThinking), true);
    } catch {
      if (signal.aborted) throw new Error(signal.reason?.name === 'TimeoutError' ? 'The server took too long to respond.' : 'Stopped.');
      throw new Error(hadOutput ? 'The reply stopped early.' : "The model sent a reply Orbit couldn't read. Check the server and try again.");
    }
  } finally { clearWait(); }
}
