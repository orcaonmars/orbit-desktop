import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LeadModel } from '../src/fleet-lead';
import { LeadRests, leadRest } from '../src/main/fleet/lead-relay';
import { SpendCapError } from '../src/main/fleet/reply-limit';
import * as replyLimit from '../src/main/fleet/reply-limit';
import { FleetService } from '../src/main/fleet/service';
import { HttpStatusError, UnreachedError, providerError } from '../src/main/provider';

vi.mock('electron', () => ({ safeStorage: {} }));

describe('why another model may lead', () => {
  const answer = (status: number) => new Error('Nothing was sent.', { cause: Object.assign(new Error('The request failed.', { cause: new HttpStatusError('No.', status) }), { costMicros: 0 }) });

  it.each([[429, 'reached its limit'], [402, 'is out of credits'], [401, 'had its API key refused'], [500, 'is not available'], [503, 'is not available'], [529, 'is not available']])
  ('reads %i through the errors around it', (status, why) => expect(leadRest(answer(status))?.why).toBe(why));

  it.each([400, 403, 404, 408, 413, 422, 501])('never goes around a %i', status => expect(leadRest(answer(status))).toBeUndefined());

  it('knows an unreachable server, a request without an answer and a provider without a key', () => {
    expect(leadRest(new UnreachedError('Offline'))?.why).toBe('could not be reached');
    expect(leadRest(new Error('Aborted', { cause: new DOMException('Too long', 'TimeoutError') }))?.why).toBe('did not answer in time');
    expect(leadRest(Object.assign(new Error('No enabled key for OpenAI.'), { costMicros: 0 }))?.why).toBe('has no working key');
  });

  it('leaves the spending cap, a stop and anything unknown alone', () => {
    expect(leadRest(new Error('No', { cause: new SpendCapError() }))).toBeUndefined();
    expect(leadRest(new DOMException('Stopped', 'AbortError'))).toBeUndefined();
    expect(leadRest(new Error('Odd'))).toBeUndefined();
    expect(leadRest('Odd')).toBeUndefined();
  });

  it('rests one model until its time is over', () => {
    let now = 0;
    const rests = new LeadRests(() => now), use: LeadModel = { provider: 'openai', model: 'a' };
    rests.add(use, { why: 'reached its limit', ms: 100 });
    now = 99;
    expect(rests.of(use)?.why).toBe('reached its limit');
    expect(rests.of({ ...use, model: 'b' })).toBeUndefined();
    now = 100;
    expect(rests.of(use)).toBeUndefined();
  });
});

describe('the lead of a run', () => {
  let directory: string, root: string, service: FleetService;
  const asked: { host: string; key: string; kind: 'plan' | 'review' | 'work' }[] = [];
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  const openai: LeadModel = { provider: 'openai', model: 'gpt-5-mini' }, mistral: LeadModel = { provider: 'mistral', model: 'mistral-large-latest', rate: { input: 1, output: 3 } };
  const local: LeadModel = { provider: 'lmstudio', model: 'local/reader-7b' };
  const run = () => service.snapshot().lead!.run!;
  const phase = (value: string) => vi.waitFor(() => { if (run()?.phase !== value) throw new Error(run()?.phase + ' ' + (run()?.problem ?? '')); }, { timeout: 30_000, interval: 20 });
  const changed = () => run().log.filter(entry => entry.kind === 'model-changed').map(entry => entry.detail);

  /** `refuse` answers with a status for one host and key, or lets the request through. */
  function provider(refuse: (host: string, key: string) => number | undefined) {
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const text = String(init.body), host = new URL(url).hostname, key = new Headers(init.headers).get('authorization') ?? '';
      const kind = text.includes('You lead a small team') ? 'plan' : text.includes('You review one worker') ? 'review' : 'work';
      asked.push({ host, key, kind });
      const status = refuse(host, key);
      if (status) return new Response('{"error":{"message":"Not now"}}', { status, headers: { 'Content-Type': 'application/json' } });
      if (kind === 'work') {
        const [name, input] = asked.filter(item => item.kind === 'work').length === 1 ? ['write_file', { path: 'new.md', text: 'new\n' }] : ['finish', { summary: 'Wrote it.' }];
        return new Response('data: ' + JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call-1', function: { name, arguments: JSON.stringify(input) } }] } }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }) + '\n\ndata: [DONE]\n\n',
          { headers: { 'Content-Type': 'text/event-stream' } });
      }
      const content = JSON.stringify({ tasks: [{ name: 'Add the column', folder: 'src', after: [], model: 1, done: ['It is there'] }] });
      return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content } }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }) + '\n\ndata: [DONE]\n\n',
        { headers: { 'Content-Type': 'text/event-stream' } });
    });
  }
  const start = (lead: LeadModel, models: LeadModel[]) => service.lead.start({ goal: 'Add a column', folder: root, ...lead, models, capUsd: 1 });
  const plans = () => asked.filter(item => item.kind === 'plan').map(item => item.host);

  beforeEach(async () => {
    asked.length = 0;
    directory = await realpath(await mkdtemp(join(tmpdir(), 'orbit-lead-relay-')));
    root = join(directory, 'Receipts');
    await mkdir(join(root, 'src'), { recursive: true });
    await writeFile(join(root, 'src', 'notes.md'), 'first line\n');
    git('init', '--quiet', '--initial-branch=main');
    git('config', 'core.autocrlf', 'false');
    git('add', '-A');
    git('-c', 'user.name=Test', '-c', 'user.email=test@orbit.invalid', 'commit', '--quiet', '-m', 'First');
    const saved = new Map<string, string>();
    service = new FleetService({ directory: join(directory, 'data'), userData: join(directory, 'data'), secrets: {
      store: async (id, secret) => { saved.set(id, secret); }, read: async id => saved.get(id)!, forget: async id => { saved.delete(id); } } });
    await mkdir(join(directory, 'data'));
    await service.start();
    service.lead.picked(root);
    await service.addKeys({ provider: 'openai', text: 'sk-first-00000000000000000001\nsk-second-0000000000000000002' });
    await service.addKeys({ provider: 'mistral', text: 'ms-only-000000000000000000003' });
  });
  afterEach(async () => {
    await service.dispose();
    vi.unstubAllGlobals();
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it.each([429, 401, 402])('tries the provider’s other key after a %i before any other model', async status => {
    const refusedKeys = new Set<string>();
    provider((host, key) => { if (host === 'api.openai.com' && !refusedKeys.size) refusedKeys.add(key); return refusedKeys.has(key) ? status : undefined; });
    await start(openai, [openai, mistral]);
    await phase('plan-review');
    expect(plans()).toEqual(['api.openai.com', 'api.openai.com']);
    expect(new Set(asked.map(item => item.key)).size).toBe(2);
    expect(changed()).toEqual([]);
    // The refused request had no bill.
    expect(run().costs).toMatchObject([{ kind: 'plan', provider: 'openai', unknown: 0 }]);
  });

  it('goes on with the next model on the run’s list, says why and counts its cost apart', async () => {
    provider(host => host === 'api.openai.com' ? 429 : undefined);
    await start(openai, [openai, mistral]);
    await phase('plan-review');
    expect(plans()).toEqual(['api.openai.com', 'api.openai.com', 'api.mistral.ai']);
    expect(changed()).toEqual(['Lead: gpt-5-mini → mistral-large-latest. gpt-5-mini reached its limit.']);
    expect(run().costs?.find(item => item.provider === 'mistral')).toMatchObject({ kind: 'plan', unknown: 0 });
    // The next question doesn't knock on the resting model first, and nothing is logged twice.
    asked.length = 0;
    await service.lead.decline(run().revision, 'owner', 'Split it differently');
    await vi.waitFor(() => { if (!plans().length || run().phase !== 'plan-review') throw new Error('Waiting'); }, { timeout: 30_000 });
    expect(plans()).toEqual(['api.mistral.ai']);
    expect(changed()).toHaveLength(1);
  });

  it('never uses a provider that isn’t on the run’s list', async () => {
    provider(host => host === 'api.openai.com' ? 402 : undefined);
    await start(openai, [openai]);
    await phase('failed');
    expect(plans().every(host => host === 'api.openai.com')).toBe(true);
  });

  it('keeps a lead on this PC from moving to a hosted model', async () => {
    provider(host => host === '127.0.0.1' ? 503 : undefined);
    await start(local, [local, openai]);
    await phase('failed');
    expect(plans().length).toBeGreaterThan(0);
    expect(plans().every(host => host === '127.0.0.1')).toBe(true);
  });

  it.each([400, 403])('stops at a %i instead of asking elsewhere', async status => {
    provider(host => host === 'api.openai.com' ? status : undefined);
    await start(openai, [openai, mistral]);
    await phase('failed');
    expect(plans()).toEqual(['api.openai.com']);
  });

  it.each([400, 403, 404, 413, 422])('stops at a %i even after the lead has already switched', async status => {
    const third: LeadModel = { provider: 'groq', model: 'relay-fixture', rate: { input: 1, output: 1 } };
    await service.addKeys({ provider: 'groq', text: 'third-test-key' });
    provider(host => host === 'api.openai.com' ? 503 : host === 'api.mistral.ai' ? status : undefined);
    await start(openai, [openai, mistral, third]);
    await vi.waitFor(() => expect(['failed', 'plan-review']).toContain(run()?.phase), { timeout: 30_000 });
    expect(plans()).toEqual(['api.openai.com', 'api.mistral.ai']);
    expect(run().phase).toBe('failed');
    expect(run().problem).toBe(providerError('Mistral', status, 'Not now'));
    expect(changed()).toEqual([]);
  });

  it('can still pass over a candidate that cannot fit the remaining cap after an outage', async () => {
    const expensive: LeadModel = { provider: 'mistral', model: 'expensive-fixture', rate: { input: 1000, output: 1000 } };
    const third: LeadModel = { provider: 'groq', model: 'relay-fixture', rate: { input: 1, output: 1 } };
    await service.addKeys({ provider: 'groq', text: 'third-test-key' });
    provider(host => host === 'api.openai.com' ? 503 : undefined);
    await start(openai, [openai, expensive, third]);
    await phase('plan-review');
    // The expensive candidate cannot send even one useful reply inside the cap.
    expect(plans()).toEqual(['api.openai.com', 'api.groq.com']);
    expect(run().spentMicros).toBeLessThanOrEqual(run().capMicros);
  });

  it('can pass over a candidate that fails the final request-size check without sending', async () => {
    const third: LeadModel = { provider: 'groq', model: 'relay-fixture', rate: { input: 1, output: 1 } };
    await service.addKeys({ provider: 'groq', text: 'third-test-key' });
    const realLimitReply = replyLimit.limitReply;
    const limit = vi.spyOn(replyLimit, 'limitReply').mockImplementation((kind, body, price, left) => {
      if (kind === 'mistral') throw new SpendCapError();
      return realLimitReply(kind, body, price, left);
    });
    try {
      provider(host => host === 'api.openai.com' ? 503 : undefined);
      await start(openai, [openai, mistral, third]);
      await phase('plan-review');
      expect(limit.mock.calls.map(([kind]) => kind)).toEqual(['openai', 'mistral', 'groq']);
      expect(plans()).toEqual(['api.openai.com', 'api.groq.com']);
      expect(run().spentMicros).toBeLessThanOrEqual(run().capMicros);
    } finally { limit.mockRestore(); }
  });

  it('never lets the model that wrote a change stand in for its reviewer', async () => {
    provider(host => host === 'api.mistral.ai' ? 429 : undefined);
    await start(openai, [openai, mistral]);
    await phase('plan-review');
    await service.lead.approve(run().revision, 'owner');
    await vi.waitFor(() => { if (!asked.some(item => item.kind === 'review') || run().phase === 'running' && run().tasks[0].state === 'reviewing') throw new Error('Waiting'); }, { timeout: 30_000 });
    expect(new Set(asked.filter(item => item.kind === 'review').map(item => item.host))).toEqual(new Set(['api.mistral.ai']));
  });

  it('keeps the whole run inside its cap when a broken reply may still be billed', async () => {
    provider(host => host === 'api.openai.com' ? 500 : undefined);
    await start(openai, [openai, mistral]);
    await phase('plan-review');
    const { costs = [], spentMicros, capMicros } = run();
    expect(costs.find(item => item.provider === 'openai')).toMatchObject({ unknown: 1 });
    expect(spentMicros).toBeLessThanOrEqual(capMicros);
  });
});
