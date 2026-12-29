import type { Connection, Message, ToolCall } from '../shared';
import { checkReplySize } from './response-reader';
import { readEvents } from './native-search';
import type { UsageMeter } from './usage-meter';

/** Use a native text-only request. The web-search adapter must not add any tools here. */
export function cacheBody(target: Connection, messages: Message[], system = '', limit = 16_384) {
  const available = (target.contextTokens ?? 200_000) - Buffer.byteLength(system) -
    messages.reduce((n, message) => n + Buffer.byteLength(message.text) + 12, 0);
  if (available < 1) throw new Error('These messages need more context.');
  return { model: target.model, system, stream: true, max_tokens: Math.min(limit, available),
    messages: messages.map(({ role, text }) => ({ role, content: text })), cache_control: { type: 'ephemeral' } };
}

const object = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value)
  ? value as Record<string, unknown> : undefined;
const invalid = () => new Error('Incomplete text reply.');

/** A second refusal is eligible only before streaming begins, never on an ambiguous stream event. */
export async function readCachedAnswer(body: ReadableStream<Uint8Array>, emit: (value: string) => void,
  meter: UsageMeter, signal: AbortSignal) {
  let started = false, complete = false, ended = false, index = 0, content = '';
  let open: 'text' | 'empty' | 'signature' | 'sealed' | undefined;
  await readEvents(body, data => {
    signal.throwIfAborted();
    if (!data) throw invalid();
    if (data.type === 'ping') return;
    if (data.type === 'message_start' && !started) {
      const message = object(data.message);
      if (message?.role !== 'assistant' || !Array.isArray(message.content) || message.content.length) throw invalid();
      meter.read(message.usage);
      started = true;
      return;
    }
    if (!started) throw invalid();
    if (complete && data.type === 'message_stop') { ended = true; return true; }
    if (complete) throw invalid();
    if (!open && data.type === 'message_delta' && object(data.delta)?.stop_reason === 'end_turn') {
      meter.read(data.usage);
      complete = true;
      return;
    }
    if (data.index !== index) throw invalid();
    if (!open && data.type === 'content_block_start') {
      const block = object(data.content_block);
      if (block?.type === 'text' && block.text === '') open = 'text';
      // Some models start with one omitted-thinking envelope. Consume its shape only.
      else if (!index && block?.type === 'thinking' && block.thinking === '' &&
        (block.signature === undefined || block.signature === '') && Object.keys(block).every(k => ['type', 'thinking', 'signature'].includes(k)))
        open = 'empty';
      else throw invalid();
      return;
    }
    if (!open) throw invalid();
    if (data.type === 'content_block_stop' && (open === 'text' || open === 'sealed')) { open = undefined; index++; return; }
    const delta = object(data.delta);
    if (data.type !== 'content_block_delta' || !delta) throw invalid();
    if (open === 'empty' && delta.type === 'thinking_delta' && delta.thinking === '' && Object.keys(delta).length === 2) {
      open = 'signature';
      return;
    }
    if (open === 'signature' && delta.type === 'signature_delta' && typeof delta.signature === 'string' &&
        delta.signature.length > 0 && Object.keys(delta).length === 2) {
      open = 'sealed';
      return;
    }
    if (open !== 'text' || delta.type !== 'text_delta' || typeof delta.text !== 'string') throw invalid();
    content += delta.text;
    checkReplySize(content.length);
    if (delta.text) emit(delta.text);
  }, signal, true);
  signal.throwIfAborted();
  if (!ended || !content.trim()) throw invalid();
  return { content, calls: [] as ToolCall[], tokens: meter.snapshot().total };
}
