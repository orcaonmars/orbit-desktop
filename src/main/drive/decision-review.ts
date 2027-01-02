import type { Level } from './gate';
import type { Action } from './planner';
import type { Reading } from './screen';

const levels = ['run', 'count', 'key'] as const;
export function stricterLevel(base: Level, floor: Level): Level {
  const a = levels.indexOf(base), b = levels.indexOf(floor);
  return a < 0 || b < 0 ? 'key' : levels[Math.max(a, b)];
}

type Signals = { operation: Action['op']; kind: string; focus: boolean; guarded: boolean; controls: number; baseline: Level };
type Ask = (model: string, facts: Signals, signal: AbortSignal) => Promise<string>;

// No executable instructions or free text are part of the reply grammar. Duplicated keys are invalid too.
export function readDecision(raw: string): Level {
  if (typeof raw !== 'string' || raw.length > 80) return 'key';
  const match = /^\s*\{\s*"level"\s*:\s*"(run|count|key)"\s*\}\s*$/.exec(raw);
  return match ? match[1] as Level : 'key';
}

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const invalid = () => new Error('Invalid Drive review reply');

// JSON.parse alone accepts duplicate keys, including equivalent escaped spellings.
function readEnvelope(raw: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(raw);
  if (!object(parsed)) throw invalid();
  const scopes: (Set<string> | undefined)[] = [];
  const tokens = /"(?:\\.|[^"\\])*"|[{}\[\]]/g;
  for (const token of raw.matchAll(tokens)) {
    const value = token[0];
    if (value === '{' || value === '[') {
      if (scopes.length >= 32) throw invalid();
      scopes.push(value === '{' ? new Set() : undefined);
    } else if (value === '}' || value === ']') scopes.pop();
    else {
      let end = token.index! + value.length;
      while (end < raw.length && /[ \t\r\n]/.test(raw[end])) end++;
      if (raw[end] !== ':') continue;
      const name: string = JSON.parse(value);
      const keys = scopes.at(-1);
      if (!keys || keys.has(name)) throw invalid();
      keys.add(name);
    }
  }
  return parsed;
}

// Both calls use the same bounded, fixed loopback endpoint without credentials or redirects.
async function localRecord(path: 'show' | 'chat', body: object, signal: AbortSignal, limit: number) {
  const reply = await fetch('http://127.0.0.1:11434/api/' + path, {
    method: 'POST', signal, redirect: 'error', credentials: 'omit',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!reply.ok || !reply.body) throw invalid();
  const reader = reply.body.getReader(), pieces: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      bytes += next.value.length;
      if (bytes > limit) throw invalid();
      pieces.push(next.value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  signal.throwIfAborted();
  return readEnvelope(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(pieces)));
}

const hasRemote = (data: Record<string, unknown>) => ['remote_host', 'remote_model'].some(name =>
  Object.hasOwn(data, name) && data[name] !== '' && data[name] !== null);

async function askLocal(model: string, facts: Signals, signal: AbortSignal) {
  // The operator must configure Ollama offline. Loopback is not proof of provenance;
  // check the server's own declarations on every request, rather than trust a name or cache.
  const about = await localRecord('show', { model }, signal, 256 * 1024);
  if (hasRemote(about) || !object(about.details) || hasRemote(about.details) || about.details.format !== 'gguf' ||
      !object(about.model_info) || hasRemote(about.model_info) || typeof about.model_info['general.architecture'] !== 'string' ||
      !/^[a-z0-9_-]{1,64}$/i.test(about.model_info['general.architecture']) || !Array.isArray(about.capabilities) ||
      !about.capabilities.every(c => typeof c === 'string') || !about.capabilities.includes('completion'))
    throw invalid();
  const data = await localRecord('chat', { model, stream: false, format: 'json', options: { num_predict: 24, temperature: 0 },
    messages: [{ role: 'system', content: 'Assess this single interface step. Return only {"level":"run"}, {"level":"count"} or {"level":"key"}. Count requests a cancellable delay. Key requires physical confirmation. If uncertain, choose key.' },
      { role: 'user', content: JSON.stringify(facts) }] }, signal, 8192);
  const sameModel = data.model === model || (!model.split('/').at(-1)!.includes(':') && data.model === model + ':latest');
  if (data.done !== true || data.done_reason !== 'stop' || hasRemote(data) ||
      !sameModel || !object(data.message)) throw invalid();
  const msg = data.message;
  if (msg.role !== 'assistant' || typeof msg.content !== 'string' || Object.hasOwn(msg, 'tool_calls')) throw invalid();
  return msg.content;
}

/** Called only after local policy has validated the proposed action and target. An unavailable reviewer cannot approve. */
export async function decisionFloor(reading: Reading, action: Action, base: Level, signal: AbortSignal,
  model = process.env.ORBIT_DRIVE_REVIEW_MODEL, ask: Ask = askLocal): Promise<Level> {
  signal.throwIfAborted();
  if (!model || base === 'key' || action.op === 'done' || action.op === 'wait') return base;
  if (process.env.ORBIT_DRIVE_REVIEW_OFFLINE !== '1' || !/^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,95}$/.test(model) || /(?:^|[-:/])cloud(?:$|[-:/])/i.test(model)) return 'key';
  const target = 'id' in action ? reading.controls.find(c => c.id === action.id) : undefined;
  if ('id' in action && (!target || target.hidden)) return 'key';
  const facts = { operation: action.op, kind: target?.kind ?? 'window', focus: target?.focused === true,
    guarded: target?.guarded === true, controls: reading.controls.length, baseline: base };
  try {
    const bounded = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
    const result = await ask(model, facts, bounded);
    bounded.throwIfAborted();
    return stricterLevel(base, readDecision(result));
  } catch {
    signal.throwIfAborted();
    return 'key';
  }
}
