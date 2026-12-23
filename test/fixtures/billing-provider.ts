import { standardRate } from '../../src/model-prices';

export interface Billed { model: string; micros: number; inputTokens: number; limit?: number; authorization: string | null; end: 'answered' | 'broken' | 'no-usage' | 'refused' | 'stopped' }
export interface Rate { input: number; output: number }

/** Numbers that look random and repeat for the same seed, so a failing order of events can be run again. */
export function seeded(seed: number) {
  let state = seed + 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/** What a provider writes when nobody told it to stop. */
const unlimited = 60_000;
const pause = (ms: number) => new Promise<void>(done => setTimeout(done, ms));

/**
 * A provider that keeps its own bill, in place of the network. It charges what a real one could charge at most: one token
 * for every byte it was sent, its own hidden instructions, and as much output as the request allows. It answers at
 * different speeds, reports usage last, and sometimes breaks off, forgets the usage or refuses. It bills every request
 * that it didn't refuse, also when nobody is listening any more.
 */
export function billingProvider(seed: number, options: { rate?: Rate; text?: (body: string) => string; fail?: number; delayMs?: number;
  /** Nobody gets an answer before this many requests are waiting at once. */
  together?: number;
  /** Replies stop after their first words until this is done. */
  hold?: Promise<void> } = {}) {
  const random = seeded(seed), bill: Billed[] = [];
  const { fail = 0.4, delayMs = 8, together = 1 } = options;
  let open = 0, most = 0, start!: () => void;
  const started = new Promise<void>(done => { start = done; });
  const fetcher = async (url: string | URL | Request, init?: RequestInit) => {
    const address = String(url);
    if (!init?.body || !address.includes('chat/completions')) return new Response('{}', { status: 404 });
    const body = JSON.parse(String(init.body)) as { model: string; max_tokens?: number; max_completion_tokens?: number; tools?: unknown[] };
    const known = standardRate({ id: '', name: '', url: '', kind: address.includes('openai.com') ? 'openai' : 'mistral', model: body.model });
    const rate = options.rate ?? (known ? { input: known[0], output: known[2] } : { input: 1, output: 1 });
    const limit = body.max_completion_tokens ?? body.max_tokens;
    const row: Billed = { model: body.model, micros: 0, inputTokens: 0, authorization: new Headers(init.headers).get('authorization'), end: 'refused', ...(limit === undefined ? {} : { limit }) };
    bill.push(row);
    most = Math.max(most, ++open);
    if (open >= together) start();
    try {
      await started;
      await pause(random() * delayMs);
      if (random() < fail / 4) return new Response('{}', { status: random() < 0.5 ? 429 : 503, headers: { 'retry-after': '0' } });
      const full = random() < 0.6;
      const input = Buffer.byteLength(String(init.body)) + (body.tools ? 1500 : 300);
      const output = Math.floor((limit ?? unlimited) * (full ? 1 : random()));
      Object.assign(row, { inputTokens: input, micros: Math.ceil(input * rate.input + output * rate.output), end: 'answered' });
      const dice = random();
      if (dice < fail / 4) { row.end = 'broken'; return new Response('{}', { status: 502 }); }
      const usage = { prompt_tokens: input, completion_tokens: output, total_tokens: input + output };
      const content = options.text?.(String(init.body)) ?? 'Checked one more part of the billing service for the report.\nSTATUS: CONTINUE';
      const cut = dice < fail / 2, silent = !cut && dice < fail * 0.75, signal = init.signal;
      row.end = cut ? 'broken' : silent ? 'no-usage' : 'answered';
      const wait = random() * delayMs;
      const line = (value: object) => new TextEncoder().encode('data: ' + JSON.stringify(value) + '\n\n');
      return new Response(new ReadableStream<Uint8Array>({ async start(stream) {
        const stop = () => { if (row.end === 'answered') row.end = 'stopped'; try { stream.error(signal!.reason); } catch { /* It ended already. */ } };
        signal?.addEventListener('abort', stop, { once: true });
        try {
          stream.enqueue(line({ model: body.model, choices: [{ delta: { content: content.slice(0, 20) } }] }));
          await pause(wait);
          await options.hold;
          if (cut) return stream.error(new Error('socket closed'));
          stream.enqueue(line({ choices: [{ delta: { content: content.slice(20) }, finish_reason: 'stop' }] }));
          await pause(wait);
          if (!silent) stream.enqueue(line({ choices: [], usage }));
          stream.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
          stream.close();
        } catch { /* Nobody reads any more. The bill stays. */ } finally { signal?.removeEventListener('abort', stop); }
      } }), { headers: { 'Content-Type': 'text/event-stream' } });
    } finally { open--; }
  };
  return { fetch: fetcher, bill, total: () => bill.reduce((sum, item) => sum + item.micros, 0), get most() { return most; } };
}
