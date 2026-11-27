import { Buffer } from 'node:buffer';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AttachmentStore, validateSize, inputKind } from '../src/main/attachments';
import { fixtureDocx } from '../src/main/docx-fixture';
import { streamChat } from '../src/main/provider';
import type { Connection, Message } from '../src/shared';

const connection: Connection = {
  id: 'fixture', kind: 'custom', name: 'Local fixture',
  url: 'http://127.0.0.1:39999/v1', model: 'synthetic-reader',
};

let directory: string | undefined;
afterEach(async () => {
  vi.unstubAllGlobals();
  if (directory) await rm(directory, { recursive: true, force: true });
  directory = undefined;
});

describe('D2 local attachment -> model request integration', () => {
  it('delivers actual extracted Markdown, JSON, CSV and DOCX content to a mock streamed provider', async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'orbit-provider-d2-'));
    const store = new AttachmentStore(directory, () => { throw new Error('No image expected'); });
    try {
      const docs = [
        await store.add('notes.md', Buffer.from('# Field notes\nThe ocean is cold.'), false),
        await store.add('data.json', Buffer.from('{"tide":"low","sample":7}'), false),
        await store.add('samples.csv', Buffer.from('location,temperature\nbay,12'), false),
        await store.add('checklist.docx', fixtureDocx('<w:p><w:r><w:t>Pack sample jars.</w:t></w:r></w:p>'), false),
      ];
      const request: { body?: any; method?: string; url?: string } = {};
      const sse = 'data: {"choices":[{"delta":{"content":"Parsed four local files."},"finish_reason":"stop"}]}\n\n' +
        'data: [DONE]\n\n';
      vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
        request.url = url;
        request.body = JSON.parse(String(options.body));
        request.method = options.method;
        return new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
      });
      const messages: Message[] = [{ id: 'owner', role: 'user', text: 'Summarize attached files.', attachments: docs }];
      let streamed = '';
      const result = await streamChat(connection, undefined, messages, AbortSignal.timeout(3000),
        text => { streamed += text; }, undefined, undefined, undefined, store);
      expect(request.url).toBe('http://127.0.0.1:39999/v1/chat/completions');
      expect(request.method).toBe('POST');
      expect(request.body.model).toBe('synthetic-reader');
      const text = String(request.body.messages[0].content);
      for (const expected of ['The ocean is cold.', '"tide"', 'location,temperature', 'Pack sample jars.']) {
        expect(text).toContain(expected);
      }
      expect(result.content).toBe('Parsed four local files.');
      expect(streamed).toBe('Parsed four local files.');
      expect(request.body.messages).toHaveLength(1);
    } finally {
      await store.close();
    }
  });

  it('rejects unsupported and oversized files before sending any provider request', () => {
    expect(() => inputKind('payload.exe', Buffer.from('not allowed'), false)).toThrow();
    expect(() => validateSize('huge.json', 'text', 2 * 1024 * 1024 + 1)).toThrow('is too big');
  });
});
