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

// Fetch only the fixed loopback endpoint. Do not send credentials, attachments, tools or chat history.
async function askLocal(model: string, facts: Signals, signal: AbortSignal) {
  const reply = await fetch('http://127.0.0.1:11434/api/chat', {
    method: 'POST', signal, redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, stream: false, format: 'json', options: { num_predict: 24, temperature: 0 },
      messages: [{ role: 'system', content: 'Assess this single interface step. Return only {"level":"run"}, {"level":"count"} or {"level":"key"}. Count requests a cancellable delay. Key requires physical confirmation. If uncertain, choose key.' },
        { role: 'user', content: JSON.stringify(facts) }] }),
  });
  if (!reply.ok || !reply.body) throw new Error();
  const reader = reply.body.getReader(), pieces: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      bytes += next.value.length;
      if (bytes > 8192) throw new Error();
      pieces.push(next.value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  const data: unknown = JSON.parse(Buffer.concat(pieces).toString('utf8'));
  if (!data || typeof data !== 'object' || !('done' in data) || data.done !== true
      || !('message' in data) || !data.message || typeof data.message !== 'object') throw new Error();
  const msg = data.message;
  if (!('role' in msg) || msg.role !== 'assistant' || !('content' in msg) || typeof msg.content !== 'string'
      || 'tool_calls' in msg) throw new Error();
  return msg.content;
}

/** Called only after local policy has validated the proposed action and target. An unavailable reviewer cannot approve. */
export async function decisionFloor(reading: Reading, action: Action, base: Level, signal: AbortSignal,
  model = process.env.ORBIT_DRIVE_REVIEW_MODEL, ask: Ask = askLocal): Promise<Level> {
  signal.throwIfAborted();
  if (!model || base === 'key' || action.op === 'done' || action.op === 'wait') return base;
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,95}$/.test(model) || /(?:^|[-:/])cloud(?:$|[-:/])/i.test(model)) return 'key';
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
