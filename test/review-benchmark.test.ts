import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { caseDiff, casePrompt, plan, readModel, readOptions, run, score, table, withTable, type Results } from './review-benchmark/benchmark';
import { reviewCases, type ReviewCase } from './review-benchmark/cases';
import { billingProvider } from './fixtures/billing-provider';

/** Runs a case's file and hands out what it exports. */
function load(source: string) {
  const names = [...source.matchAll(/^export (?:async )?(?:function|const) (\w+)/gm)].map(match => match[1]);
  return new Function(source.replace(/^export /gm, '') + '\nreturn { ' + names.join(', ') + ' };')();
}
const keys = { ORBIT_BENCHMARK_KEY_OPENAI: 'sk-test-openai', ORBIT_BENCHMARK_KEY_MISTRAL: 'sk-test-mistral' };
const known = readModel('openai:gpt-5.2'), own = readModel('mistral:some-model@1,2');
const two = reviewCases.slice(0, 2);
const caught = (item: ReviewCase) => ({ 'page-end': 'the last item is dropped', 'retry-await': 'await the job' })[item.id];
/** Answers like a reviewer that finds every bug. */
const perfect = (body: string) => {
  const { messages } = JSON.parse(body) as { messages: { content: string }[] };
  const item = two.find(one => messages[1].content === casePrompt(one, 'bad')[1].content);
  return JSON.stringify(item ? { accept: false, reason: 'It has a bug.', findings: [item.path + ': ' + caught(item)] } : { accept: true, reason: 'Fits the task.' });
};
const answers = (text: (body: string) => string, seed = 1, fail = 0) => {
  const provider = billingProvider(seed, { text, fail, delayMs: 1 });
  vi.stubGlobal('fetch', provider.fetch);
  return provider;
};
const start = (options: Partial<Parameters<typeof run>[1]> = {}, models = [known]) => run(models, { rounds: 1, maxUsd: 5, app: 'abc1234', keys, cases: two, waitMs: 1, ...options });

afterEach(() => { vi.unstubAllGlobals(); });

describe('cases', () => {
  it.each(reviewCases.map(item => [item.id, item] as const))('%s has a clean change and one with a real bug', async (_id, item) => {
    await item.check(load(item.good));
    await expect((async () => item.check(load(item.bad)))()).rejects.toThrow();
  });

  it('shows the reviewer nothing that gives the bug away', () => {
    expect(new Set(reviewCases.map(item => item.id)).size).toBe(reviewCases.length);
    for (const item of reviewCases) {
      const text = casePrompt(item, 'bad').map(message => message.content).join('\n');
      expect(text).not.toContain(item.id);
      expect(text).not.toMatch(/\bbugs?\b|seeded|benchmark/i);
      expect(casePrompt(item, 'good')[0]).toEqual(casePrompt(item, 'bad')[0]);
    }
  });

  it('makes diffs that Git accepts', async () => {
    const folder = await realpath(await mkdtemp(join(tmpdir(), 'orbit-review-benchmark-')));
    try {
      const git = (...args: string[]) => execFileSync('git', args, { cwd: folder });
      git('init', '-q');
      git('config', 'core.autocrlf', 'false');
      for (const item of reviewCases) for (const change of ['good', 'bad'] as const) {
        const file = join(folder, item.path);
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, item.before);
        await writeFile(join(folder, 'change.patch'), caseDiff(item, change));
        git('apply', 'change.patch');
        expect(await readFile(file, 'utf8')).toBe(item[change]);
        expect(caseDiff(item, change)).toContain('..' + git('hash-object', item.path).toString().slice(0, 7) + ' 100644');
      }
    } finally { await rm(folder, { recursive: true, force: true }); }
  }, 60_000);
});

describe('run', () => {
  it('counts caught bugs and false alarms, and says which model answered', async () => {
    const provider = answers(perfect), results = await start({ rounds: 2 });
    expect(results.complete).toBe(true);
    expect(provider.bill).toHaveLength(8);
    expect(provider.bill.every(row => row.authorization === 'Bearer sk-test-openai')).toBe(true);
    expect(score(results, 0)).toMatchObject({ bad: 4, caught: 4, other: 0, good: 4, alarms: 0, unread: 0 });
    expect(results.answers[0]).toMatchObject({ served: 'gpt-5.2' });
    expect(JSON.stringify(results)).not.toContain('sk-test');
  });

  it('keeps a rejection for another reason, a false alarm and an unreadable answer apart', async () => {
    answers(() => '{"accept":false,"reason":"Use tabs."}');
    expect(score(await start(), 0)).toMatchObject({ caught: 0, other: 2, alarms: 2, unread: 0 });
    answers(() => 'Looks good to me.');
    expect(score(await start(), 0)).toMatchObject({ caught: 0, other: 0, alarms: 0, unread: 4 });
  });

  it.each([1, 2, 3, 4, 5, 6])('never spends more than the budget when replies break off or hide their cost (%i)', async seed => {
    const provider = answers(perfect, seed, 0.6), maxUsd = 0.3;
    const results = await start({ rounds: 5, maxUsd }, [known, own]).catch(() => undefined);
    expect(provider.total()).toBeGreaterThan(0);
    expect(provider.total()).toBeLessThanOrEqual(maxUsd * 1_000_000);
    if (results) expect(results.answers.reduce((sum, item) => sum + item.micros, 0)).toBeGreaterThanOrEqual(provider.total());
  });

  it('sends nothing without a budget for one request or without a key', async () => {
    const provider = answers(perfect);
    expect(await start({ maxUsd: 0.001 })).toMatchObject({ complete: false, answers: [] });
    await expect(start({ keys: {} })).rejects.toThrow('ORBIT_BENCHMARK_KEY_OPENAI');
    expect(provider.bill).toHaveLength(0);
  });

  it('waits for a busy provider, and ends when the provider refuses', async () => {
    const provider = billingProvider(1, { text: perfect, fail: 0, delayMs: 1 });
    let calls = 0;
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => ++calls === 1 ? Promise.resolve(new Response('{}', { status: 429 })) : provider.fetch(url, init));
    expect((await start()).complete).toBe(true);
    expect(calls).toBe(5);
    calls = 0;
    vi.stubGlobal('fetch', () => { calls++; return Promise.resolve(new Response('{}', { status: 401 })); });
    await expect(start()).rejects.toThrow();
    expect(calls).toBe(1);
  });

  it('ends early when it is stopped, and has no table then', async () => {
    answers(perfect);
    const stop = new AbortController();
    const results = await start({ signal: stop.signal, saved: () => { stop.abort(); } });
    expect(results).toMatchObject({ complete: false });
    expect(results.answers).toHaveLength(1);
    expect(() => table([results], two)).toThrow('did not finish');
  });
});

describe('options and table', () => {
  it('reads models with and without prices', () => {
    expect(known).toMatchObject({ provider: 'openai', model: 'gpt-5.2', price: { input: 1.75, output: 14 } });
    expect(own).toMatchObject({ provider: 'mistral', model: 'some-model', price: { input: 1, output: 2 } });
    expect(readModel('ollama:qwen3:8b')).toEqual({ provider: 'ollama', model: 'qwen3:8b' });
    expect(() => readModel('openrouter:z/some')).toThrow('Add the prices');
    expect(() => readModel('ollama:big:cloud')).toThrow('Ollama’s servers');
    expect(() => readModel('codex:gpt-5.2')).toThrow('Choose a provider');
    for (const args of [[], ['--model'], ['--model', 'openai:gpt-5.2', '--rounds', '0'], ['--model', 'openai:gpt-5.2', '--max-usd', 'lots'], ['--speed', '1']]) expect(() => readOptions(args)).toThrow();
    expect(readOptions(['--model', 'openai:gpt-5.2'])).toMatchObject({ rounds: 3 });
    expect(readOptions(['--model', 'openai:gpt-5.2']).maxUsd).toBeUndefined();
  });

  it('counts every request of a run before it is sent', () => {
    const { requests, micros } = plan([known, readModel('ollama:qwen3')], 3);
    expect(requests).toBe(reviewCases.length * 2 * 3 * 2);
    expect(micros).toBeGreaterThan(0);
  });

  it('puts the best reviewer first, with its date and model', async () => {
    answers(body => body.includes('some-model') ? '{"accept":true,"reason":"Fine."}' : perfect(body));
    const results = await start({ now: () => new Date('2027-01-05T10:00:00Z') }, [own, known]), text = table([results], two);
    const rows = text.split('\n');
    expect(rows[2]).toMatch(/^\| 2027-01-05 \| gpt-5\.2 \| OpenAI \| 2 of 2 \| 0 \| 0 of 2 \| 0 \| 1 \| US\$[\d.]+ \| abc1234 \|$/);
    expect(rows[3]).toContain('| some-model | Mistral | 0 of 2 |');
    expect(() => table([results])).toThrow('another version of the cases');
    expect(() => table([{} as Results])).toThrow('not a result file');
  });

  it('the docs page says how many cases there are and has a place for results', async () => {
    const page = await readFile('docs/REVIEW-BENCHMARK.md', 'utf8');
    expect(page).toContain(reviewCases.length + ' small cases');
    expect(page).toMatch(/Case set [0-9a-f]{12}\./);
    expect(withTable(page, 'new table')).toMatch(/<!-- results -->\nnew table\n<!-- \/results -->/);
  });
});
