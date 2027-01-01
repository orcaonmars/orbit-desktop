import { describe, expect, it } from 'vitest';
import { consumeStream } from '../src/main/provider';

const encoder = new TextEncoder();

/** A body that hands out the given byte chunks one per pull, and records pulls and cancels. */
function chunked(parts: Uint8Array[]) {
  const log = { pulls: 0, cancelled: false };
  let next = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      log.pulls++;
      if (next < parts.length) controller.enqueue(parts[next++]);
      else controller.close();
    },
    cancel() { log.cancelled = true; },
  }, { highWaterMark: 0 });
  return { body, log };
}

function splitAt(text: string, size: number) {
  const bytes = encoder.encode(text);
  const parts: Uint8Array[] = [];
  for (let start = 0; start < bytes.length; start += size) parts.push(bytes.slice(start, start + size));
  return parts;
}

function sse(...packets: object[]) {
  return packets.map(packet => 'data: ' + JSON.stringify(packet) + '\n\n').join('');
}

async function collect(text: string, size = 1, requireEnd = false) {
  const deltas: string[] = [];
  const thoughts: string[] = [];
  const { body, log } = chunked(splitAt(text, size));
  const result = await consumeStream(body, value => deltas.push(value), value => thoughts.push(value), requireEnd);
  return { result, deltas, thoughts, log };
}

describe('consumeStream framing', () => {
  const text = sse(
    { choices: [{ delta: { content: 'Grüße ' } }] },
    { choices: [{ delta: { content: '日本 🙂' } }] },
    { choices: [{ delta: {}, finish_reason: 'stop' }], usage: { total_tokens: 42 } },
  ) + 'data: [DONE]\n\n';

  for (const size of [1, 2, 3, 5, 7, 13, 64, 4096]) {
    it('reassembles frames and multi-byte characters split into ' + size + '-byte chunks', async () => {
      const { result, deltas } = await collect(text, size, true);
      expect(result.content).toBe('Grüße 日本 🙂');
      expect(deltas.join('')).toBe('Grüße 日本 🙂');
      expect(result.tokens).toBe(42);
      expect(result.calls).toEqual([]);
      expect(result).not.toHaveProperty('thinking');
    });
  }

  it('splits a four-byte emoji at every interior byte', async () => {
    const frame = encoder.encode(sse({ choices: [{ delta: { content: 'a🙂b' } }] }));
    const at = frame.indexOf(0xf0);
    for (const cut of [at + 1, at + 2, at + 3]) {
      const { body } = chunked([frame.slice(0, cut), frame.slice(cut)]);
      const result = await consumeStream(body, () => {});
      expect(result.content).toBe('a🙂b');
    }
  });

  it('treats CRLF, LF and mixed separators the same', async () => {
    const packets = [{ choices: [{ delta: { content: 'one ' } }] }, { choices: [{ delta: { content: 'two' } }] }];
    const lf = packets.map(packet => 'data: ' + JSON.stringify(packet) + '\n\n').join('');
    const crlf = packets.map(packet => 'data: ' + JSON.stringify(packet) + '\r\n\r\n').join('');
    const mixed = 'data: ' + JSON.stringify(packets[0]) + '\r\n\n' + 'data: ' + JSON.stringify(packets[1]) + '\n\r\n';
    for (const value of [lf, crlf, mixed]) {
      for (const size of [1, 3, 1000]) expect((await collect(value, size)).result.content).toBe('one two');
    }
  });

  it('ignores comments, keep-alives, event and id lines and blank frames', async () => {
    const text = ': keep-alive\n\n'
      + 'event: message\nid: 1\nretry: 100\ndata: ' + JSON.stringify({ choices: [{ delta: { content: 'hi' } }] }) + '\n\n'
      + ':\n\n\n\n'
      + 'event: ping\n\n'
      + 'data:' + JSON.stringify({ choices: [{ delta: { content: '!' } }] }) + '\n\n';
    const { result, deltas } = await collect(text, 4);
    expect(result.content).toBe('hi!');
    expect(deltas.join('')).toBe('hi!');
  });

  it('joins a JSON value spread over several data lines in one event', async () => {
    const text = 'data: {"choices":[{"delta":\ndata: {"content":"joined"}}]}\n\n';
    expect((await collect(text, 2)).result.content).toBe('joined');
  });

  it('parses a final frame that has no trailing blank line', async () => {
    const text = 'data: ' + JSON.stringify({ choices: [{ delta: { content: 'tail' }, finish_reason: 'stop' }] });
    const { result } = await collect(text, 3, true);
    expect(result.content).toBe('tail');
  });

  it('stops reading at [DONE] and cancels the rest of the body', async () => {
    const parts = [
      encoder.encode(sse({ choices: [{ delta: { content: 'kept' } }] })),
      encoder.encode('data: [DONE]\n\n'),
      encoder.encode(sse({ choices: [{ delta: { content: 'ignored' } }] })),
      encoder.encode(sse({ choices: [{ delta: { content: 'never pulled' } }] })),
    ];
    const { body, log } = chunked(parts);
    const result = await consumeStream(body, () => {}, () => {}, true);
    expect(result.content).toBe('kept');
    expect(log.pulls).toBe(2);
    expect(log.cancelled).toBe(true);
  });

  it('ignores frames after [DONE] inside the same chunk', async () => {
    const text = sse({ choices: [{ delta: { content: 'a' } }] }) + 'data:  [DONE]  \n\n'
      + sse({ choices: [{ delta: { content: 'b' } }] });
    expect((await collect(text, 4096)).result.content).toBe('a');
  });

  it('accepts a stream with no frames at all, unless the end is required', async () => {
    expect((await collect('', 1)).result).toEqual({ content: '', calls: [], tokens: undefined });
    await expect(collect(': only a comment\n\n', 1, true)).rejects.toThrow('ended before the model finished');
  });
});

describe('consumeStream deltas', () => {
  it('skips empty, null and non-string content without emitting', async () => {
    const text = sse(
      { choices: [{ delta: { role: 'assistant', content: '' } }] },
      { choices: [{ delta: { content: null } }] },
      { choices: [{ delta: { content: 7 } }] },
      { choices: [{ delta: {} }] },
      { choices: [] },
      {},
      { choices: [{ delta: { content: 'x' } }] },
    );
    const { result, deltas } = await collect(text, 5);
    expect(result.content).toBe('x');
    expect(deltas).toEqual(['x']);
  });

  it('keeps the last usage total and ignores unsafe or missing totals', async () => {
    const text = sse(
      { usage: { total_tokens: 10 } },
      { choices: [{ delta: { content: 'a' } }], usage: { total_tokens: 12 } },
      { usage: { total_tokens: 1.5 } },
      { usage: { total_tokens: '99' } },
      { usage: {} },
      { usage: null },
    );
    expect((await collect(text, 9)).result.tokens).toBe(12);
  });

  it('uses only the first choice of a packet with several', async () => {
    const text = sse({ choices: [
      { index: 0, delta: { content: 'first' } },
      { index: 1, delta: { content: 'second' } },
    ] });
    expect((await collect(text)).result.content).toBe('first');
  });

  for (const reason of ['stop', 'length', 'tool_calls', 'content_filter', 'function_call']) {
    it('counts finish_reason ' + reason + ' as a finished stream', async () => {
      const text = sse({ choices: [{ delta: { content: 'z' } }] }, { choices: [{ delta: {}, finish_reason: reason }] });
      expect((await collect(text, 6, true)).result.content).toBe('z');
    });
  }

  it('does not count null, empty or non-string finish reasons as finished', async () => {
    for (const reason of [null, '', 0, false]) {
      const text = sse({ choices: [{ delta: { content: 'z' }, finish_reason: reason }] });
      await expect(collect(text, 6, true)).rejects.toThrow('ended before the model finished');
      expect((await collect(text, 6, false)).result.content).toBe('z');
    }
  });

  it('rejects error packets and non-object JSON', async () => {
    for (const packet of [{ error: { message: 'overloaded' } }, { error: 'x' }]) {
      await expect(collect(sse(packet))).rejects.toThrow('reported an error during streaming');
    }
    await expect(collect('data: null\n\n')).rejects.toThrow('reported an error during streaming');
    await expect(collect('data: 5\n\n')).rejects.toThrow('reported an error during streaming');
    await expect(collect('data: {"choices":[\n\n')).rejects.toThrow('invalid streaming response');
  });

  it('cancels the body when a frame is invalid', async () => {
    const { body, log } = chunked([encoder.encode('data: nope\n\n'), encoder.encode(sse({}))]);
    await expect(consumeStream(body, () => {})).rejects.toThrow('invalid streaming response');
    expect(log.cancelled).toBe(true);
    expect(log.pulls).toBe(1);
  });
});

describe('consumeStream reasoning', () => {
  it('routes reasoning_content and reasoning fields to thinking, preferring reasoning_content', async () => {
    const text = sse(
      { choices: [{ delta: { reasoning_content: 'plan ' } }] },
      { choices: [{ delta: { reasoning: 'more ' } }] },
      { choices: [{ delta: { reasoning_content: 'wins', reasoning: 'loses' } }] },
      { choices: [{ delta: { reasoning: { effort: 'high' } } }] },
      { choices: [{ delta: { content: 'answer' }, finish_reason: 'stop' }] },
    );
    const { result, thoughts, deltas } = await collect(text, 7, true);
    expect(result.thinking).toBe('plan more wins');
    expect(thoughts.join('')).toBe('plan more wins');
    expect(result.content).toBe('answer');
    expect(deltas.join('')).toBe('answer');
  });

  it('splits think tags that arrive across many chunks', async () => {
    const pieces = ['<thi', 'nk>', 'step one', ' and two</th', 'ink>', 'Done.'];
    const text = sse(...pieces.map(content => ({ choices: [{ delta: { content } }] })));
    for (const size of [1, 11, 4096]) {
      const { result, deltas } = await collect(text, size);
      expect(result.thinking).toBe('step one and two');
      expect(result.content).toBe('Done.');
      expect(deltas.join('')).toBe('Done.');
    }
  });

  it('returns unterminated thinking as thinking when the stream ends', async () => {
    const text = sse({ choices: [{ delta: { content: '<thinking>still going' } }] });
    const { result } = await collect(text, 3);
    expect(result.thinking).toBe('still going');
    expect(result.content).toBe('');
  });

  it('flushes a partial opening tag as answer text at the end', async () => {
    const { result } = await collect(sse({ choices: [{ delta: { content: '<thi' } }] }), 2);
    expect(result.content).toBe('<thi');
    expect(result).not.toHaveProperty('thinking');
  });
});

describe('consumeStream tool calls', () => {
  it('assembles ids, names and argument fragments across chunks and indexes', async () => {
    const text = sse(
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_', function: { name: 'read_', arguments: '' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'a1', function: { name: 'file' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 1, id: 'call_b2', function: { name: 'list_files', arguments: '{"pa' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"path":"src/' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 1, function: { arguments: 'th":"."}' } }, { index: 0, function: { arguments: 'ü.ts"}' } }] } }] },
      { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
    ) + 'data: [DONE]\n\n';
    for (const size of [1, 17, 8192]) {
      const { result } = await collect(text, size, true);
      expect(result.calls).toEqual([
        { id: 'call_a1', name: 'read_file', arguments: '{"path":"src/ü.ts"}' },
        { id: 'call_b2', name: 'list_files', arguments: '{"path":"."}' },
      ]);
      expect(JSON.parse(result.calls[0].arguments)).toEqual({ path: 'src/ü.ts' });
      expect(result.content).toBe('');
    }
  });

  it('completes a finished call that came without arguments or ID', async () => {
    const call = (fields: object) => ({ choices: [{ delta: { tool_calls: [{ index: 0, ...fields }] } }] });
    const done = (reason: string) => ({ choices: [{ delta: {}, finish_reason: reason }] });
    for (const fields of [{ function: { name: 'list_files', arguments: '' } }, { id: '', function: { name: 'list_files' } }]) {
      const { result } = await collect(sse(call(fields), done('tool_calls')) + 'data: [DONE]\n\n', 64, true);
      expect(result.calls).toEqual([{ id: expect.stringMatching(/^call_[\w-]{36}$/), name: 'list_files', arguments: '{}' }]);
      // Cut off at the length limit, nobody knows whether arguments were still to come.
      expect((await collect(sse(call(fields), done('length')), 64)).result.calls[0].arguments).toBe('');
    }
    const whole = await collect(sse(call({ id: 'a', function: { name: 'read_file', arguments: { path: 'a.ts' } } }), done('tool_calls')), 64, true);
    expect(whole.result.calls).toEqual([{ id: 'a', name: 'read_file', arguments: '{"path":"a.ts"}' }]);
  });

  it('orders calls by index even when a later index arrives first', async () => {
    const text = sse(
      { choices: [{ delta: { tool_calls: [{ index: 3, id: 'c3', function: { name: 'c', arguments: '{}' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ id: 'c0', function: { name: 'a', arguments: '{}' } }] } }] },
    );
    const { result } = await collect(text, 8);
    expect(result.calls.map(call => call.id)).toEqual(['c0', 'c3']);
  });

  it('keeps text that arrives alongside tool calls', async () => {
    const text = sse({ choices: [{ delta: { content: 'Looking.', tool_calls: [{ index: 0, id: 't', function: { name: 'n', arguments: '{}' } }] } }] });
    const { result } = await collect(text);
    expect(result.content).toBe('Looking.');
    expect(result.calls).toHaveLength(1);
  });

  it('rejects out-of-range tool call indexes', async () => {
    for (const index of [-1, 16, 1.5]) {
      const text = sse({ choices: [{ delta: { tool_calls: [{ index, id: 'x', function: { name: 'n' } }] } }] });
      await expect(collect(text, 4096)).rejects.toThrow('too many tool calls');
    }
    const ok = sse({ choices: [{ delta: { tool_calls: [{ index: 15, id: 'x', function: { name: 'n' } }] } }] });
    expect((await collect(ok, 4096)).result.calls).toHaveLength(1);
  });

  it('caps assembled tool arguments', async () => {
    const piece = 'a'.repeat(100_000);
    const text = sse(...[0, 1, 2].map(() => ({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: piece } }] } }] })));
    await expect(collect(text, 65_536)).rejects.toThrow('Tool arguments exceeded the size limit');
  });
});
