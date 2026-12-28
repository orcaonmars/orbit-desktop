import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { consumeNativeStream, streamChat } from '../src/main/provider';
import { UsageMeter } from '../src/main/usage-meter';
import { searchQuestion } from '../src/main/search-question';
import { decodeHistory, defaultData } from '../src/main/history-codec';
import { contextTurns, compactionCut, estimateContext } from '../src/main/compaction';
import type { Connection, Message, ReplyUsage } from '../src/shared';
import { ChatUsage, ReplyCost, usageSummary } from '../src/ui/chat-usage';

const model: Connection = { id: 'test', kind: 'openai', url: '', model: 'gpt-5-mini', name: 'Test' };
const stream = (...rows: object[]) => new Response(rows.map(row => 'data: ' + JSON.stringify(row) + '\n\n').join('') +
  'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });

describe('one usage receipt per response', () => {
  it('requests usage and records the final cumulative snapshot, counting cached tokens only once', async () => {
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => stream(
      { choices: [{ delta: { content: 'Ready.' } }], usage: { total_tokens: 15 } },
      { choices: [], usage: { prompt_tokens: 1000, completion_tokens: 200, total_tokens: 1200,
        prompt_tokens_details: { cached_tokens: 500 } } },
    ));
    try {
      const reports: ReplyUsage[] = [];
      const result = await streamChat(model, undefined, [{ id: 'q', role: 'user', text: 'Hello' }], new AbortController().signal,
        () => {}, undefined, undefined, undefined, undefined, { change: () => {}, usage: sample => reports.push(sample) });
      expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body)).stream_options).toEqual({ include_usage: true });
      expect(result.tokens).toBe(1200);
      expect(reports).toHaveLength(1);
      expect(reports[0]).toMatchObject({ total: 1200, input: 1000, output: 200, cached: 500 });
      expect(reports[0].estimatedUsd).toBeCloseTo(.0005375, 10);
    } finally { fetcher.mockRestore(); }
  });

  it('separates actual gateway credits from estimates and refuses unpriced models or routes', () => {
    const meter = new UsageMeter();
    meter.read({ prompt_tokens: 30, completion_tokens: 5, cost: .0023, irrelevant: 'ignored' });
    expect(meter.snapshot({ ...model, kind: 'openrouter' })).toEqual({ input: 30, output: 5, total: 35, credits: .0023 });
    for (const change of [{ model: 'gpt-5-mini-something' }, { webSearch: true }, { kind: 'custom' as const },
      { kind: 'ollama' as const }, { kind: 'codex' as const }]) {
      expect(meter.snapshot({ ...model, ...change })).toEqual({ input: 30, output: 5, total: 35 });
    }
    meter.read({ cost: 0 });
    expect(meter.snapshot({ ...model, kind: 'openrouter' }).credits).toBe(0);
    meter.read({ prompt_tokens: 200_001 });
    expect(meter.snapshot(model).estimatedUsd).toBeUndefined();
  });

  it('matches the exact provider, uses the paid standard rate and charges cache writes only once', () => {
    const meter = new UsageMeter();
    meter.read({ prompt_tokens: 1000, completion_tokens: 100, prompt_tokens_details: { cached_tokens: 200 } });
    expect(meter.snapshot({ ...model, kind: 'google', model: 'models/gemini-3.5-flash-lite' }).estimatedUsd).toBeCloseTo(.000496, 10);
    expect(meter.snapshot({ ...model, kind: 'anthropic', model: 'claude-sonnet-4-6' }).estimatedUsd).toBeCloseTo(.00396, 10);
    expect(meter.snapshot({ ...model, model: 'claude-sonnet-4-6' }).estimatedUsd).toBeUndefined();
    meter.read({ prompt_tokens_details: { cache_write_tokens: 500 } });
    expect(meter.snapshot({ ...model, model: 'gpt-6.3-astra' }).estimatedUsd).toBeCloseTo(.01148, 10);
    expect(meter.snapshot(model).estimatedUsd).toBeUndefined();
    meter.read({ prompt_tokens_details: { cache_write_tokens: 900 } });
    expect(meter.snapshot({ ...model, model: 'gpt-6.3-astra' }).estimatedUsd).toBeUndefined();
  });

  it('uses complete later counts when a running total is missing from the final receipt', () => {
    const meter = new UsageMeter();
    meter.read({ total_tokens: 4, cost: .1 });
    meter.read({ prompt_tokens: 7, completion_tokens: 3, cost: -1 });
    expect(meter.snapshot({ ...model, kind: 'openrouter' })).toEqual({ input: 7, output: 3, total: 10 });
  });

  it('drops malformed or conflicting values without pricing missing input, output or invalid cache data', () => {
    for (const raw of [{ total_tokens: 76 }, { prompt_tokens: .5 }, { prompt_tokens: -1 }, { completion_tokens: '93' },
      { prompt_tokens: 20, completion_tokens: 1, prompt_tokens_details: { cached_tokens: 99 } },
      { prompt_tokens: 40, completion_tokens: 80, total_tokens: 90 }]) {
      const meter = new UsageMeter();
      meter.read(raw);
      expect(meter.snapshot(model).estimatedUsd).toBeUndefined();
    }
    const meter = new UsageMeter();
    meter.read({ cost: Infinity, total_tokens: Number.MAX_SAFE_INTEGER });
    expect(meter.snapshot({ ...model, kind: 'openrouter' })).toEqual({});
  });

  it('combines native cache reads and writes, thought tokens and search inputs without double counting', async () => {
    const first = new UsageMeter('anthropic');
    const a = await consumeNativeStream('anthropic', stream(
      { type: 'message_start', message: { usage: { input_tokens: 50, cache_creation_input_tokens: 20, cache_read_input_tokens: 40 } } },
      { type: 'message_delta', usage: { output_tokens: 2 } }, { type: 'message_delta', usage: { output_tokens: 8 } },
      { type: 'message_stop' },
    ).body!, () => {}, undefined, undefined, first);
    expect(a.tokens).toBe(118);
    expect(first.snapshot()).toEqual({ input: 110, cached: 40, output: 8, total: 118 });
    const second = new UsageMeter('google');
    await consumeNativeStream('google', stream({ candidates: [{ finishReason: 'STOP' }], usageMetadata: {
      promptTokenCount: 20, cachedContentTokenCount: 3, toolUsePromptTokenCount: 9, candidatesTokenCount: 10,
      thoughtsTokenCount: 2, totalTokenCount: 41,
    } }).body!, () => {}, undefined, undefined, second);
    expect(second.snapshot()).toEqual({ input: 29, cached: 3, output: 12, total: 41 });
  });
});

describe('chat usage ledger', () => {
  const reply = (id: string, fields: Partial<Message>): Message => ({ id, role: 'assistant', status: 'done', text: 'Private', ...fields });
  it('separates units, reports incomplete coverage, preserves older totals and excludes unfinished turns', () => {
    const messages = [reply('a', { usedTokens: 22 }), reply('b', { usedTokens: 32, usage: { total: 32, estimatedUsd: .0004 } }),
      reply('c', { usage: { total: 10, credits: .001 } }), reply('d', { usage: {} }),
      reply('x', { status: 'cancelled', usedTokens: 500 }), reply('s', { notice: 'summary', usedTokens: 500 }),
      reply('e', { status: 'error', usedTokens: 500 }), reply('u', { role: 'user', usedTokens: 500 })];
    expect(usageSummary(messages)).toMatchObject({ totals: { total: 64, credits: .001, estimatedUsd: .0004 }, priced: 2, counted: 3 });
    const html = renderToStaticMarkup(<ChatUsage messages={messages}/>);
    expect(html).toContain('64 tokens · Est. US$0.0004 · 0.001 credits');
    expect(html).toContain('Token totals for 3 of 4; costs for 2 of 4.');
    expect(html).not.toContain('Private');
    expect(renderToStaticMarkup(<ChatUsage messages={[]}/>)).toBe('');
  });

  it('says the cost is unknown when a hosted reply stopped or failed, instead of leaving it out', () => {
    const failed = reply('f', { status: 'error', usage: { costUnknown: true } });
    // One reply speaks for itself, so the chat's total appears from the second one on.
    expect(renderToStaticMarkup(<ReplyCost message={failed}/>)).toContain('>Cost unknown</button>');
    expect(renderToStaticMarkup(<ChatUsage messages={[failed]}/>)).toBe('');
    const both = renderToStaticMarkup(<ChatUsage messages={[failed, { ...failed, id: 'g' }]}/>);
    expect(both).toContain('This chat: Cost unknown');
    expect(both).toContain('stopped or failed replies');
    expect(both).not.toContain('0 of 0');
    const mixed = usageSummary([reply('a', { usage: { total: 10, estimatedUsd: .001 } }), { ...failed, status: 'cancelled' }]);
    expect(mixed).toMatchObject({ totals: { total: 10, estimatedUsd: .001, costUnknown: true }, completed: 1, unfinished: 1 });
  });

  it('puts the cost and the size of a reply in one line and leaves out what is not known', () => {
    const last = (fields: Partial<Message>, local?: boolean) => renderToStaticMarkup(<ReplyCost local={local} message={reply('l', { model: 'Gemini 2.5 Flash', ...fields })}/>)
      .replace(/<span class="reply-cost-details.*/, '').replace(/<[^>]*>/g, '');
    const usage = { input: 7000, output: 200, total: 7200, estimatedUsd: .00412 };
    expect(last({ usage, replyMs: 3100 })).toBe('$0.0041 · 7.2k tokens');
    expect(last({ usage: { ...usage, estimatedUsd: .004 } })).toBe('$0.004 · 7.2k tokens');
    expect(last({ usage: { ...usage, estimatedUsd: .0126 } })).toBe('$0.01 · 7.2k tokens');
    expect(last({ usage: { ...usage, estimatedUsd: 1.5 } })).toBe('$1.50 · 7.2k tokens');
    expect(last({ usage: { ...usage, estimatedUsd: .00002 } })).toBe('<$0.0001 · 7.2k tokens'.replace('<', '&lt;'));
    expect(last({ usage: { total: 900, credits: 1.5 } })).toBe('1.5 credits · 900 tokens');
    expect(last({ usage: { total: 5, costUnknown: true } })).toBe('Cost unknown · 5 tokens');
    expect(last({})).toBe('');
    // A model on this PC costs nothing, so its reply says nothing about it.
    expect(last({ usage, replyMs: 3100 }, true)).toBe('');
    // How long it took is in the details. Bad times are left out.
    const details = (replyMs: number) => renderToStaticMarkup(<ReplyCost message={reply('o', { usage, replyMs })}/>);
    expect(details(3100)).toContain('<span>Took 3.1 s</span>');
    expect(details(59_960)).toContain('Took 1 min 0 s');
    expect(details(125_400)).toContain('Took 2 min 5 s');
    expect(details(Number.NaN)).not.toContain('Took');
  });

  it('keeps search usage after reopening the chat but never sends the answer or receipt on the next turn', async () => {
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => stream(
      { choices: [{ delta: { content: 'Chart result.' } }], usage: { total_tokens: 10, cost: .01 } }
    ));
    try {
      const signal = new AbortController().signal;
      const result = await searchQuestion({ ...model, kind: 'openrouter', model: 'reader', webSearch: true }, 'Chart?', undefined, signal, () => {});
      const data = defaultData();
      data.threads = [{ id: 'test', title: 'Chart', updated: 1, mode: 'chat',
        messages: [reply('result', { ...result, displayOnly: true })] }];
      const { messages } = decodeHistory(JSON.stringify(data)).data.threads[0];
      expect(usageSummary(messages).totals).toEqual({ total: 10, credits: .01 });
      await streamChat(model, undefined, [...messages, { id: 'next', role: 'user', text: 'New topic' }], signal, () => {});
      expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body)).messages).toEqual([{ role: 'user', content: 'New topic' }]);
    } finally { fetcher.mockRestore(); }
  });

  it('counts passive search charges without spending context tokens or displacing recent task turns', () => {
    const task = Array.from({ length: 10 }, (_, i) => reply('r' + i, { text: 'Step ' + i }));
    const cards = Array.from({ length: 50 }, (_, i) => reply('s' + i, {
      text: 'Result '.repeat(500), displayOnly: true, usage: { total: 10 }, search: { cited: false, sources: [] },
    }));
    const shown = [...task.slice(0, 4), ...cards, ...task.slice(4)];
    expect(usageSummary(shown).totals).toEqual({ total: 500 });
    expect(estimateContext('', contextTurns(shown))).toBe(estimateContext('', task));
    expect(compactionCut([...task.slice(0, 9), ...cards])).toBeUndefined();
    expect(compactionCut(shown)).toEqual({ from: 0, to: 4, upTo: 'r3' });
    const summary = { upTo: 'r3', text: 'Earlier notes', created: 1, replaced: 4 };
    expect(contextTurns(shown, summary).slice(1)).toEqual(task.slice(4));
    expect(shown).toHaveLength(60);
  });

  it('bounds visible rows, not totals, and ignores bad history values', () => {
    const many = Array.from({ length: 2000 }, (_, i) => reply(String(i), { usage: { total: 2, credits: 0 } }));
    const html = renderToStaticMarkup(<ChatUsage messages={many}/>);
    expect(html).toContain('4,000 tokens');
    expect(html).toContain('costs for 2000 of 2000');
    expect(usageSummary(many).rows).toHaveLength(30);
    // A reply that reported nothing gives no panel to open.
    expect(renderToStaticMarkup(<ChatUsage messages={[reply('n', { usage: {} })]}/>)).toBe('');
    expect(renderToStaticMarkup(<ReplyCost message={reply('p', { usage: { estimatedUsd: .0000002 } })}/>)).toContain('under US$0.000001');
    expect(html.match(/<li>/g)).toHaveLength(30);
    expect(usageSummary([reply('bad', { usage: { total: -30, estimatedUsd: NaN } })]).totals).toEqual({});
  });
});

describe('the cost line under a reply', () => {
  const show = (fields: Partial<Message>) => renderToStaticMarkup(<ReplyCost message={{ id: 'a', role: 'assistant', status: 'done', text: 'Hi.', ...fields }}/>);
  const line = (html: string) => /<button[^>]*>([^<]*)<\/button>/.exec(html)?.[1];

  it('shows the cost first and ties the closed details to it', () => {
    const html = show({ usage: { total: 2570, input: 2410, output: 160, estimatedUsd: .00041 } });
    expect(line(html)).toBe('$0.0004 · 2.6k tokens');
    const id = /aria-describedby="([^"]+)"/.exec(html)?.[1];
    expect(html).toContain('role="tooltip" id="' + id + '" hidden=""');
    expect(html).toContain('2,570 tokens · 2,410 in · 160 out · Est. US$0.00041');
    expect(html).toContain('It isn’t your bill.');
  });

  it('says a cost is unknown and never shows it as free', () => {
    for (const usage of [{ costUnknown: true }, { total: 10, costUnknown: true }, { estimatedUsd: 0, costUnknown: true }, { credits: 0, costUnknown: true }] as ReplyUsage[]) {
      expect(line(show({ usage }))).toBe(usage.total ? 'Cost unknown · 10 tokens' : 'Cost unknown');
      expect(show({ usage })).toContain('may still charge');
      // The details add to the line. They never just repeat it.
      expect(show({ usage }).split('Cost unknown')).toHaveLength(usage.total ? 3 : 2);
    }
    expect(line(show({ usage: { estimatedUsd: .01, costUnknown: true } }))).toBe('Est. US$0.01, part unknown');
    const unpriced = show({ usage: { total: 1200 } });
    expect(line(unpriced)).toBe('1.2k tokens');
    expect(unpriced).toContain('No cost was reported');
    expect(show({ usage: { total: NaN, estimatedUsd: -1 } })).toBe('');
  });

  it('leaves task steps and unfinished tokens to the total, and drops a total that only repeats one line', () => {
    const step: Message = { id: 's', role: 'assistant', status: 'done', text: 'Reading.', usage: { total: 5, estimatedUsd: .01 }, toolCalls: [{ id: 'c', name: 'read_file', arguments: '{}' }] };
    expect(renderToStaticMarkup(<ReplyCost message={step}/>)).toBe('');
    expect(renderToStaticMarkup(<ChatUsage messages={[step]}/>)).toContain('This chat: Est. US$0.01');
    expect(show({ status: 'cancelled', usedTokens: 50 })).toBe('');
    expect(renderToStaticMarkup(<ChatUsage messages={[{ ...step, toolCalls: undefined }]}/>)).toBe('');
  });
});

describe('spend per chat', () => {
  it('estimates cache savings against the full input rate', () => {
    const meter = new UsageMeter();
    meter.read({ prompt_tokens: 1000, completion_tokens: 200, total_tokens: 1200, prompt_tokens_details: { cached_tokens: 500 } });
    const usage = meter.snapshot(model);
    expect(usage.estimatedUsd).toBeDefined();
    expect(usage.savedUsd).toBeGreaterThan(0);
    const plain = new UsageMeter();
    plain.read({ prompt_tokens: 1000, completion_tokens: 200, total_tokens: 1200 });
    expect(plain.snapshot(model).savedUsd).toBeUndefined();
    expect(meter.snapshot({ ...model, kind: 'custom' }).savedUsd).toBeUndefined();
  });

  it('names the provider behind each reply and totals the savings', () => {
    const reply = (id: string, provider: string | undefined, usage: ReplyUsage): Message =>
      ({ id, role: 'assistant', text: 'ok', status: 'done', model: 'gpt-5-mini', provider, usage });
    const messages = [reply('a', 'Work OpenAI', { total: 10, estimatedUsd: .01, savedUsd: .002 }),
      reply('b', undefined, { total: 5, estimatedUsd: .005, savedUsd: .001 })];
    const summary = usageSummary(messages);
    expect(summary.totals.savedUsd).toBeCloseTo(.003, 10);
    expect(summary.rows.map(row => row.provider)).toEqual([undefined, 'Work OpenAI']);
    const html = renderToStaticMarkup(<ChatUsage messages={messages}/>);
    expect(html).toContain('Work OpenAI ·');
    expect(html).toContain('Cache saved US$0.003');
  });
});

it('counts hidden thinking that xAI leaves out of the reply’s tokens', () => {
  const connection = { kind: 'xai', id: 'x', name: 'xAI', url: 'https://api.x.ai/v1', model: 'grok-4.7' } as const;
  const read = (usage: object) => { const meter = new UsageMeter(); meter.read(usage); return meter.snapshot(connection); };
  const details = { completion_tokens_details: { reasoning_tokens: 110 } };
  expect(read({ prompt_tokens: 32, completion_tokens: 9, total_tokens: 151, ...details })).toMatchObject({ input: 32, output: 119, total: 151 });
  expect(read({ prompt_tokens: 32, completion_tokens: 9, ...details })).toMatchObject({ input: 32, output: 119, total: 151 });
  // A report that already includes it isn't counted twice.
  expect(read({ prompt_tokens: 32, completion_tokens: 119, total_tokens: 151, ...details })).toMatchObject({ output: 119, total: 151 });
  expect(read({ prompt_tokens: 32, completion_tokens: 9, total_tokens: 41 })).toMatchObject({ output: 9, total: 41 });
  // More thinking than reply is never part of the reply, whatever the total says.
  expect(read({ prompt_tokens: 32, completion_tokens: 9, total_tokens: 41, ...details })).toMatchObject({ output: 119, total: 151 });
  // A count that can't be read gives no output, so nothing is priced too low.
  expect(read({ prompt_tokens: 32, completion_tokens: 9, completion_tokens_details: { reasoning_tokens: '110' } }).output).toBeUndefined();
});
