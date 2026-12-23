import type { ProviderKind } from '../../src/shared';

export type HttpProvider = Exclude<ProviderKind, 'codex'>;

type Route = {
  base: string;
  requestUsage: boolean;
  // A property of this synthetic reply, not a promise about the live model or provider.
  reportsUsage: boolean;
};

export const httpContracts = {
  openai: { base: 'https://api.openai.com/v1', requestUsage: true, reportsUsage: true },
  anthropic: { base: 'https://api.anthropic.com/v1', requestUsage: true, reportsUsage: true },
  google: { base: 'https://generativelanguage.googleapis.com/v1beta/openai', requestUsage: true, reportsUsage: true },
  openrouter: { base: 'https://openrouter.ai/api/v1', requestUsage: false, reportsUsage: true },
  mistral: { base: 'https://api.mistral.ai/v1', requestUsage: false, reportsUsage: false },
  groq: { base: 'https://api.groq.com/openai/v1', requestUsage: false, reportsUsage: false },
  deepseek: { base: 'https://api.deepseek.com', requestUsage: false, reportsUsage: false },
  xai: { base: 'https://api.x.ai/v1', requestUsage: true, reportsUsage: true },
  custom: { base: 'https://provider-fixture.invalid/v1', requestUsage: false, reportsUsage: false },
  lmstudio: { base: 'http://127.0.0.1:1234/v1', requestUsage: true, reportsUsage: true },
  ollama: { base: 'http://127.0.0.1:11434/v1', requestUsage: true, reportsUsage: true },
} as const satisfies Record<HttpProvider, Route>;

export const fixtureModel = 'orbit-contract-fixture';
export const answerParts = ['路线', '准备好了 🧭'] as const;
export const fixtureUsage = { prompt_tokens: 9, completion_tokens: 4, total_tokens: 13 };
export const toolCall = { id: 'fixture-call', name: 'record_demo', arguments: '{"note":"明天"}' };

const encoder = new TextEncoder();
export const eventStreamHeaders = { 'content-type': 'text/event-stream' };
export const sse = (value: object | '[DONE]') => encoder.encode(
  'data: ' + (value === '[DONE]' ? value : JSON.stringify(value)) + '\r\n\r\n');
export const textDelta = (content: string, finish_reason?: string) => sse({ choices: [{ delta: { content }, finish_reason }] });

export function completionFrames(reportsUsage: boolean) {
  const secondFrame = textDelta(answerParts[1], 'stop');
  const split = secondFrame.indexOf(0xf0) + 2; // Split inside the four-byte compass character.
  return [textDelta(answerParts[0]), secondFrame.slice(0, split), secondFrame.slice(split),
    ...(reportsUsage ? [sse({ choices: [], usage: fixtureUsage })] : []),
    sse('[DONE]')];
}

export function proposalFrames() {
  const pen = toolCall.arguments.indexOf('天');
  return [
    sse({ choices: [{ delta: { tool_calls: [{ index: 0, id: toolCall.id,
      function: { name: toolCall.name, arguments: toolCall.arguments.slice(0, pen) } }] } }] }),
    sse({ choices: [{ delta: { tool_calls: [{ index: 0, function: {
      arguments: toolCall.arguments.slice(pen),
    } }] }, finish_reason: 'tool_calls' }] }),
    sse('[DONE]'),
  ];
}

export function fixtureStream(frames: readonly Uint8Array[]) {
  let pulls = 0;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pulls < frames.length) controller.enqueue(frames[pulls++]);
      else controller.close();
    },
    cancel() { cancelled = true; },
  }, { highWaterMark: 0 });
  return {
    response: new Response(body, { headers: eventStreamHeaders }),
    get pulls() { return pulls; },
    get cancelled() { return cancelled; },
  };
}
