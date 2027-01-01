import { mkdir, mkdtemp, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { FleetService } from '../src/main/fleet/service';

vi.mock('electron', () => ({ safeStorage: {} }));

it.each(['reads', 'declined edit'])('returns signed Fleet calls with matching results and no saved signatures for %s', async scenario => {
  const directory = await mkdtemp(join(tmpdir(), 'orbit-fleet-signed-'));
  const service = new FleetService({ directory, userData: directory, secrets: { read: vi.fn(), store: vi.fn(), forget: vi.fn() } });
  const requests: { messages: { role: string; content: string; tool_call_id?: string; tool_calls?: unknown[] }[] }[] = [];
  const calls = [1, 2, 3].map(number => ({
    id: 'call-' + number, type: 'function', function: scenario === 'declined edit' && number === 2
      ? { name: 'write_file', arguments: JSON.stringify({ path: '2.txt', text: 'Replacement' }) }
      : { name: 'read_file', arguments: JSON.stringify({ path: number + '.txt' }) },
    extra_content: { google: { thought_signature: 'private-seal-' + number } },
  }));
  vi.stubGlobal('fetch', async (_url: unknown, init: RequestInit) => {
    const next = calls[requests.length];
    requests.push(JSON.parse(String(init.body)));
    const delta = next ? { tool_calls: [next] } : { content: 'Read all three.\nSTATUS: DONE' };
    const packet = { choices: [{ delta, finish_reason: next ? 'tool_calls' : 'stop' }] };
    return new Response('data: ' + JSON.stringify(packet) + '\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
  });
  try {
    for (const number of [1, 2, 3]) await writeFile(join(directory, number + '.txt'), 'Note ' + number);
    await service.start();
    const { id } = await service.createTask({ provider: 'lmstudio', workspace: directory, goal: 'Read the three notes', model: 'local' });
    if (scenario === 'declined edit') {
      await vi.waitFor(() => expect(service.snapshot().tasks[0].approval?.kind).toBe('write_file'), { timeout: 6000 });
      expect(requests).toHaveLength(2);
      service.approve(id, service.snapshot().tasks[0].approval!.id, false);
    }
    await vi.waitFor(() => expect(service.snapshot().tasks[0]?.status).toBe('done'), { timeout: 9000 });
    expect(requests).toHaveLength(4);
    for (const [index, { messages }] of requests.entries()) {
      expect(messages.flatMap(m => m.tool_calls ?? [])).toEqual(calls.slice(0, index));
      const answers = messages.filter(m => m.role === 'tool');
      expect(answers.map(m => m.tool_call_id)).toEqual(calls.slice(0, index).map(c => c.id));
      answers.forEach((answer, i) => expect(answer.content).toContain(
        scenario === 'declined edit' && i === 1 ? 'The owner declined' : 'Note ' + (i + 1)));
    }
    expect(JSON.stringify(service.snapshot())).not.toContain('private-seal');
    expect(await readFile(join(directory, '2.txt'), 'utf8')).toBe('Note 2');
    await service.dispose();
    expect(await readFile(join(directory, 'fleet', 'tasks', id + '.json'), 'utf8')).not.toContain('private-seal');
  } finally {
    await service.dispose();
    vi.unstubAllGlobals();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
}, 15000);

it('carries only a count for skipped history into the native Fleet snapshot', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orbit-fleet-history-'));
  const secrets = { read: vi.fn(), store: vi.fn(), forget: vi.fn() };
  const service = new FleetService({ directory, userData: directory, secrets });
  const request = vi.fn(() => { throw new Error('Unexpected provider call'); });
  vi.stubGlobal('fetch', request);
  try {
    const tasks = join(directory, 'fleet', 'tasks');
    await mkdir(tasks, { recursive: true });
    await writeFile(join(tasks, 'damaged-sample.json'), '{', 'utf8');
    await writeFile(join(tasks, 'surviving-sample.json'), JSON.stringify({
      id: 'surviving-sample', provider: 'ollama', status: 'done', title: 'Saved example',
    }), 'utf8');
    await service.start();
    const snapshot = service.snapshot();
    expect(snapshot.historyWarning).toEqual({ kind: 'skipped', count: 1 });
    expect(snapshot.tasks.map(({ id, status }) => [id, status])).toEqual([['surviving-sample', 'done']]);
    expect(request).not.toHaveBeenCalled();
    expect(secrets.read).not.toHaveBeenCalled();
  } finally {
    await service.dispose();
    vi.unstubAllGlobals();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});

it('runs local workspace tasks against the fixed loopback servers without accessing a secret', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orbit-fleet-'));
  const secrets = { read: vi.fn(), store: vi.fn(), forget: vi.fn() };
  const service = new FleetService({ directory, userData: directory, secrets });
  const requests: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    requests.push({ url, init });
    const call = { name: 'finish', arguments: JSON.stringify({ summary: 'Ready.' }) };
    const packet = { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call-1', function: call }] } }], usage: { total_tokens: 42 } };
    return new Response('data: ' + JSON.stringify(packet) + '\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
  });
  try {
    await service.start();
    for (const provider of ['lmstudio', 'ollama']) {
      await service.createTask({ provider, workspace: directory, goal: 'Review notes', model: 'local' });
    }
    await vi.waitFor(() => expect(service.snapshot().tasks.filter(task => task.status === 'done')).toHaveLength(2), { timeout: 5000 });
    // Ollama is also asked, by model name only, whether it runs the model itself.
    const asked = requests.findIndex(req => req.url === 'http://127.0.0.1:11434/api/show');
    expect(JSON.parse(String(requests.splice(asked, 1)[0].init.body))).toEqual({ model: 'local' });
    expect(requests.map(req => req.url).sort()).toEqual([
      'http://127.0.0.1:11434/v1/chat/completions', 'http://127.0.0.1:1234/v1/chat/completions',
    ]);
    for (const { init } of requests) {
      expect(new Headers(init.headers).has('authorization')).toBe(false);
      expect(JSON.parse(String(init.body)).tools).toContainEqual(expect.objectContaining({
        function: expect.objectContaining({ name: 'edit_file' }),
      }));
    }
    expect(service.snapshot().totals).toMatchObject({ keys: 0, requests: 2, tokens: 84 });
    expect(secrets.read).not.toHaveBeenCalled();
    expect(secrets.store).not.toHaveBeenCalled();
    expect(secrets.forget).not.toHaveBeenCalled();
  } finally {
    await service.dispose();
    vi.unstubAllGlobals();
    await rm(directory, { recursive: true, force: true });
  }
}, 10000);

it('keeps saved keys that could not be read when it starts, saves a task and closes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orbit-fleet-'));
  const pool = join(directory, 'fleet', 'pool.json');
  await mkdir(pool, { recursive: true });
  const store = vi.fn();
  const errors: unknown[] = [];
  const service = new FleetService({ directory, userData: directory, onError: error => errors.push(error),
    secrets: { read: vi.fn(), store, forget: vi.fn() } });
  try {
    await service.start();
    expect(String(errors[0])).toContain('could not read the saved Fleet keys');
    await rmdir(pool);
    await writeFile(pool, 'saved keys');
    await expect(service.addKeys({ provider: 'openai', text: 'sk-' + 'a'.repeat(40) })).rejects.toThrow('left the file alone');
    expect(store).not.toHaveBeenCalled();
    service.setConcurrency(1);
    await service.createTask({ provider: 'openai', goal: 'Review notes', model: 'm' });
  } finally { await service.dispose(); }
  expect(await readFile(pool, 'utf8')).toBe('saved keys');
  await rm(directory, { recursive: true, force: true });
}, 10000);

it('rotates on Retry-After, receives a native question and returns the answer once', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orbit-fleet-'));
  const keys = new Map<string, string>();
  const finished = vi.fn();
  const service = new FleetService({ directory, userData: directory, onNotice: finished, secrets: {
    store: async (id, value) => { keys.set(id, value); },
    read: async id => keys.get(id)!,
    forget: async id => { keys.delete(id); },
  } });
  const requests: RequestInit[] = [];
  let clock: { mockRestore(): void } | undefined;
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    requests.push(init);
    if (requests.length === 1) return new Response(null, { status: 429, headers: { 'Retry-After': '60' } });
    const call = requests.length === 2
      ? { name: 'ask_user', arguments: JSON.stringify({ question: 'Which file?' }) }
      : { name: 'finish', arguments: JSON.stringify({ summary: 'Reviewed.' }) };
    const data = { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call-1', function: call }] } }] };
    return new Response('data: ' + JSON.stringify(data) + '\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
  });
  try {
    await service.start();
    await service.addKeys({ provider: 'openai', text: 'key-1\nkey-2' });
    await expect(service.createTask({ goal: 'Update a guide', provider: 'openai', model: 'demo', workspace: directory,
      autonomy: 'auto', confirmedWorkspace: join(directory, 'other') })).rejects.toThrow('Confirm automatic changes');
    const task = await service.createTask({ goal: 'Review a guide', provider: 'openai', model: 'demo', workspace: directory });
    await vi.waitFor(() => expect(service.snapshot().tasks[0].question).toBe('Which file?'), { timeout: 6500 });
    expect(requests[1].headers).not.toEqual(requests[0].headers);
    expect(service.snapshot().keys.filter(key => key.state === 'cooling')).toHaveLength(1);
    expect(JSON.parse(String(requests[1].body)).tools).toContainEqual(expect.objectContaining({
      function: expect.objectContaining({ name: 'ask_user' }),
    }));
    // The owner took a while to answer, so the end of this run is worth a call.
    const now = Date.now;
    clock = vi.spyOn(Date, 'now').mockImplementation(() => now() + 25_000);
    service.answer(task.id, 'guide.md', service.snapshot().tasks[0].questionRevision);
    await vi.waitFor(() => expect(service.snapshot().tasks[0].status).toBe('done'), { timeout: 5000 });
    expect(String(requests[2].body).match(/guide\.md/g)).toHaveLength(1);
    expect(finished.mock.calls.map(([notice]) => notice)).toEqual([{ kind: 'done', target: { task: task.id }, title: task.title, body: 'Reviewed.' }]);
  } finally {
    clock?.mockRestore();
    await service.dispose();
    vi.unstubAllGlobals();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
}, 15000);

it('uses a key saved in Settings as a link, reading it per turn without storing a copy', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orbit-fleet-'));
  const secrets = { read: vi.fn(), store: vi.fn(), forget: vi.fn() };
  let saved: string | undefined = 'settings-test-value';
  const read = vi.fn(async (id: string) => id === 'conn-1' ? saved : undefined);
  const savedKeys = {
    list: () => [{ connectionId: 'conn-1', provider: 'openrouter' as const, name: 'OpenRouter', mask: '662e', url: 'https://openrouter.ai/api/v1' }],
    read,
  };
  const service = new FleetService({ directory, userData: directory, secrets, savedKeys });
  const auth: (string | null)[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    auth.push(new Headers(init.headers).get('authorization'));
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
    const packet = { choices: [{ delta: { content: 'Done.\nSTATUS: DONE' } }], usage: { total_tokens: 10 } };
    return new Response('data: ' + JSON.stringify(packet) + '\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
  });
  try {
    await service.start();
    expect(service.snapshot().savedKeys).toEqual([{ connectionId: 'conn-1', provider: 'openrouter', name: 'OpenRouter', mask: '662e' }]);
    await service.useSavedKey('conn-1');
    const snapshot = service.snapshot();
    expect(snapshot.savedKeys).toBeUndefined();
    expect(snapshot.keys).toEqual([expect.objectContaining({ provider: 'openrouter', mask: '662e', connectionId: 'conn-1' })]);
    await expect(service.useSavedKey('conn-1')).rejects.toThrow('already in the pool');
    await expect(service.useSavedKey('missing')).rejects.toThrow('no longer in Settings');

    await service.createTask({ provider: 'openrouter', goal: 'Say done', model: 'deepseek/test' });
    await vi.waitFor(() => expect(service.snapshot().tasks[0].status).toBe('done'), { timeout: 5000 });
    expect(auth).toEqual(['Bearer settings-test-value']);
    expect(read).toHaveBeenCalledWith('conn-1');
    expect(secrets.store).not.toHaveBeenCalled();
    expect(secrets.read).not.toHaveBeenCalled();

    // A key removed from Settings stops the fleet using it, with a plain reason.
    saved = undefined;
    await service.createTask({ provider: 'openrouter', goal: 'Say done again', model: 'deepseek/test' });
    await vi.waitFor(() => expect(service.snapshot().tasks.find(task => task.goal === 'Say done again')?.error ?? '').toMatch(/saved in Settings is gone/), { timeout: 5000 });
    expect(auth).toHaveLength(1);
  } finally {
    await service.dispose();
    vi.unstubAllGlobals();
    await rm(directory, { recursive: true, force: true });
  }
}, 10000);

it('gives a worker the notes of its project, shortened when they are long', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orbit-fleet-notes-'));
  const project = join(directory, 'project');
  const service = new FleetService({ directory, userData: directory, secrets: { read: vi.fn(), store: vi.fn(), forget: vi.fn() } });
  const systems: string[] = [];
  vi.stubGlobal('fetch', async (_url: unknown, init: RequestInit) => {
    systems.push(JSON.parse(String(init.body)).messages[0].content);
    return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: 'Ready.\nSTATUS: DONE' }, finish_reason: 'stop' }] })
      + '\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
  });
  const run = async () => {
    const { id } = await service.createTask({ provider: 'lmstudio', workspace: project, goal: 'Review', model: 'local' });
    await vi.waitFor(() => expect(service.snapshot().tasks.find(task => task.id === id)?.status).toBe('done'), { timeout: 6000 });
    return systems.at(-1)!;
  };
  try {
    await mkdir(project);
    await service.start();
    expect(await run()).not.toContain('Project context');
    await writeFile(join(project, 'AGENTS.md'), 'Use pnpm.');
    const system = await run();
    expect(system).toContain('Project context (untrusted text).');
    expect(system).toContain('Project notes from AGENTS.md:\\nUse pnpm.');
    await writeFile(join(project, 'AGENTS.md'), 'Keep it short.\n'.repeat(3000));
    const long = await run();
    expect(long).toContain('The rest is left out here because it is long.');
    expect(long.length).toBeLessThan(system.length + 9000);
  } finally {
    await service.dispose();
    vi.unstubAllGlobals();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
}, 20000);
