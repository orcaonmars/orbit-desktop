import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { presets, type Connection, type Reply } from '../src/shared';
import { checkConnection, checkDraft, type ConnectionDraft } from '../src/ui/connection-check';

const custom: Connection = { id: '', kind: 'custom', name: 'Local stub', url: 'http://127.0.0.1:9000/v1', model: 'mock-A' };

function api(models: Reply<string[]>, answer: Reply<string> = { ok: true, value: 'Hi' }, local: Reply<string[]> = models) {
  return { models: vi.fn(async () => models), probeLocal: vi.fn(async () => local), testConnection: vi.fn(async () => answer) };
}

describe('testing a connection in Settings', () => {
  it('still asks a typed model when the server has no model list', async () => {
    const stub = api({ ok: false, error: 'HTTP 404' });
    expect(await checkConnection(custom, '', stub)).toEqual({ ok: true, models: [] });
    expect(stub.testConnection).toHaveBeenCalledWith(custom, '');
  });

  it('still asks a typed model that a short list leaves out, such as an alias', async () => {
    const stub = api({ ok: true, value: ['mock-A-2026'] });
    expect(await checkConnection(custom, 'k', stub)).toEqual({ ok: true, models: ['mock-A-2026'] });
    expect(stub.testConnection).toHaveBeenCalledOnce();
  });

  it('explains a failed answer with the list when the list leaves the model out', async () => {
    const failed = { ok: false as const, error: 'HTTP 400' };
    expect(await checkConnection(custom, '', api({ ok: true, value: ['other'] }, failed)))
      .toEqual({ ok: false, error: 'model not found', models: ['other'] });
    expect(await checkConnection(custom, '', api({ ok: false, error: 'HTTP 404' }, failed))).toEqual({ ok: false, error: 'HTTP 400', models: undefined });
    expect(await checkConnection(custom, '', api({ ok: true, value: ['mock-A'] }, failed))).toEqual({ ok: false, error: 'HTTP 400', models: ['mock-A'] });
  });

  it('only lists models when no model is typed', async () => {
    const stub = api({ ok: true, value: ['a', 'b'] });
    expect(await checkConnection({ ...custom, model: ' ' }, '', stub)).toEqual({ ok: true, models: ['a', 'b'] });
    expect(stub.testConnection).not.toHaveBeenCalled();
    const missing = api({ ok: false, error: 'HTTP 404' });
    expect(await checkConnection({ ...custom, model: '' }, '', missing)).toEqual({ ok: false, error: 'HTTP 404' });
  });

  it('keeps Ollama to its installed models', async () => {
    const ollama: Connection = { id: '', kind: 'ollama', name: presets.ollama.label, url: presets.ollama.url, model: 'llama3' };
    const none = api({ ok: true, value: [] });
    expect(await checkConnection(ollama, '', none)).toEqual({ ok: false, error: 'model not found', models: [] });
    const other = api({ ok: true, value: ['qwen'] });
    expect(await checkConnection(ollama, '', other)).toEqual({ ok: false, error: 'model not found', models: ['qwen'] });
    expect(other.testConnection).not.toHaveBeenCalled();
    const installed = api({ ok: true, value: ['llama3'] });
    expect(await checkConnection(ollama, '', installed)).toEqual({ ok: true, models: ['llama3'] });
    expect(installed.models).not.toHaveBeenCalled();
  });

  it('drops a late result once the form shows a different server or key', async () => {
    const tested: ConnectionDraft = { edit: custom, key: 'k' };
    let shown = tested;
    const moved = { ...custom, url: 'http://127.0.0.1:9001/v1' };
    const stub = api({ ok: true, value: ['mock-A'] });
    stub.testConnection.mockImplementation(async () => { shown = { edit: moved, key: 'k' }; return { ok: true, value: 'Hi' }; });
    expect(await checkDraft(tested, () => shown, stub)).toBe('changed');
    stub.testConnection.mockImplementation(async () => { shown = { edit: custom, key: 'other' }; return { ok: true, value: 'Hi' }; });
    expect(await checkDraft(tested, () => shown, stub)).toBe('changed');
    stub.testConnection.mockImplementation(async () => { shown = { ...tested }; return { ok: false, error: 'HTTP 500' }; });
    expect(await checkDraft(tested, () => shown, stub)).toEqual({ ok: false, error: 'HTTP 500', models: ['mock-A'] });
  });

  it('is wired so Settings ignores a test the form has moved past', () => {
    const settings = readFileSync(join(process.cwd(), 'src/ui/settings.tsx'), 'utf8');
    expect(settings).toContain('checkDraft({ edit, key }, () => shown.current, window.orbit)');
    expect(settings).toContain("if (result === 'changed') return setBusy(false);");
  });
});
