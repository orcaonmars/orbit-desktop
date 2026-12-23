import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ safeStorage: {} }));
import { answerWindow } from '../src/main/drive/question';
import { driveSetup } from '../src/main/drive/setup';
import { FleetService } from '../src/main/fleet/service';
import { turnCostMicros } from '../src/main/fleet/spend';
import { checkCloud, runsElsewhere } from '../src/main/ollama-cloud';
import { probeLocalModels, recipientOf, streamChat } from '../src/main/provider';
import { isCloudModel } from '../src/cloud-model';
import type { Connection, Message } from '../src/shared';
import { ReplyCost } from '../src/ui/chat-usage';
import { CloudNote, LocalStart } from '../src/ui/cloud-note';

afterEach(() => { vi.unstubAllGlobals(); });
const connection = (model: string): Connection => ({ id: 'o', kind: 'ollama', name: 'Ollama', url: '', model });
const reply = () => new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: 'Hi.\nSTATUS: DONE' } }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }) + '\n\ndata: [DONE]\n\n',
  { headers: { 'Content-Type': 'text/event-stream' } });
/** Stands in for Ollama on this PC. `remote` names the models it passes on. */
const ollama = (...remote: string[]) => {
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    calls.push(url);
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:11434\//);
    if (url.endsWith('/api/show')) return Response.json(remote.includes(JSON.parse(String(init!.body)).model) ? { remote_host: 'https://ollama.example', remote_model: 'big' } : { capabilities: [] });
    return reply();
  });
  return calls;
};

it('tells Ollama’s cloud models from downloaded ones by name', () => {
  for (const name of ['gpt-oss:120b-cloud', 'qwen3-coder:cloud', ' X:CLOUD ']) expect(isCloudModel('ollama', name)).toBe(true);
  for (const name of ['llama3.2:3b', 'cloudy:7b', 'soundcloud']) expect(isCloudModel('ollama', name)).toBe(false);
  expect(isCloudModel('lmstudio', 'x:cloud')).toBe(false);
});

it('asks Ollama when the name says nothing, once, and lets a failed check change nothing', async () => {
  const calls = ollama('renamed-a');
  expect(await checkCloud('ollama', 'renamed-a')).toBe(true);
  expect(await checkCloud('ollama', 'renamed-a')).toBe(true);
  expect(calls).toHaveLength(1);
  expect(await checkCloud('ollama', 'local-a')).toBe(false);
  await checkCloud('openai', 'gpt-5-mini');
  await checkCloud('ollama', 'x:cloud');
  expect(calls).toHaveLength(2);
  vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
  expect(await checkCloud('ollama', 'never-seen')).toBe(false);
  expect(runsElsewhere('ollama', 'renamed-a')).toBe(true);
});

it('learns it from the model list too', async () => {
  const fetcher = async () => Response.json({ models: [{ name: 'listed-remote', remote_host: 'https://ollama.example' }, { name: 'listed-local' }] });
  expect(await probeLocalModels('ollama', fetcher as typeof fetch)).toEqual(['listed-remote', 'listed-local']);
  expect(runsElsewhere('ollama', 'listed-remote')).toBe(true);
  expect(runsElsewhere('ollama', 'listed-local')).toBe(false);
});

it('sends a chat as before and marks its cost as unknown', async () => {
  ollama();
  const usageOf = async (model: string) => {
    let usage: Message['usage'];
    const result = await streamChat(connection(model), undefined, [{ id: 'q', role: 'user', text: 'Hi' }], new AbortController().signal, () => {}, undefined, undefined, undefined, undefined,
      { change: () => {}, usage: value => { usage = value; } });
    expect(result.content).toContain('Hi.');
    return usage;
  };
  const cloud = await usageOf('gpt-oss:120b-cloud');
  expect(cloud).toMatchObject({ total: 120, costUnknown: true });
  const local = await usageOf('llama3.2:3b');
  expect(local).not.toHaveProperty('costUnknown');
  const html = (usage: Message['usage']) => renderToStaticMarkup(<ReplyCost message={{ id: 'a', role: 'assistant', text: 'Hi.', status: 'done', model: 'm', usage }}/>);
  expect(html(cloud).match(/Cost unknown/g)).toHaveLength(2);
  expect(html(local)).not.toContain('Cost unknown');
});

it('never prices such a reply at zero', () => {
  expect(turnCostMicros('ollama', { total: 10 }, undefined, true)).toBeUndefined();
  expect(turnCostMicros('ollama', { total: 10 })).toBe(0);
});

it.each([['gpt-oss:20b-cloud', true], ['renamed-b', true], ['llama3.2:3b', false]])('runs an ordinary Fleet task on %s and says what is unknown (%s)', async (model, cloud) => {
  ollama('renamed-b');
  const directory = await mkdtemp(join(tmpdir(), 'orbit-cloud-'));
  const service = new FleetService({ directory, userData: directory, secrets: { store: async () => {}, read: async () => '', forget: async () => {} } });
  try {
    await service.start();
    await service.createTask({ goal: 'Say hi', provider: 'ollama', model });
    const task = () => service.snapshot().tasks[0];
    await vi.waitFor(() => expect(task().turns).toHaveLength(1), { timeout: 10_000 });
    expect(task().spentMicros).toBeUndefined();
    expect(task().unknownReplies).toBe(cloud ? 1 : undefined);
  } finally { await service.dispose(); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

it('names Ollama’s servers, not this PC, before a window is shared', async () => {
  ollama('renamed-c');
  expect(recipientOf(connection('x:cloud'))).toBe('ollama.com (via http://127.0.0.1:11434)');
  expect(recipientOf(connection('llama3.2:3b'))).toBe('http://127.0.0.1:11434');
  expect((await driveSetup(connection('x:cloud'), false, false)).recipient).toContain('ollama.com');
  // The app asks Ollama before it opens the question, so nothing is fetched between here and the owner's answer.
  await checkCloud('ollama', 'renamed-c');
  const consent = vi.fn(async () => false);
  expect(await answerWindow(connection('renamed-c'), async () => '', new AbortController().signal, { consent } as never, async () => ({}) as never, () => ({}) as never)).toBe('Nothing was shared.');
  expect(consent).toHaveBeenCalledWith('renamed-c at ollama.com (via http://127.0.0.1:11434)');
});

it('says it next to the model, and only for these models', () => {
  const html = renderToStaticMarkup(<CloudNote kind="ollama" model="gpt-oss:120b-cloud"/>);
  expect(html).toContain('gpt-oss:120b-cloud runs on Ollama’s servers, not on this PC.');
  expect(renderToStaticMarkup(<CloudNote kind="ollama" model="llama3.2:3b"/>)).toBe('');
  expect(renderToStaticMarkup(<LocalStart kind="ollama" model="x:cloud"/>)).not.toContain('on this computer');
  expect(renderToStaticMarkup(<LocalStart kind="ollama" model="llama3.2:3b"/>)).toContain('Start Ollama on this computer');
  expect(renderToStaticMarkup(<CloudNote kind="openai" model="x:cloud"/>)).toBe('');
});
