import { createHash } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { createTwoFilesPatch } from 'diff';
import { isLocalProvider, presets, type Connection, type ReplyUsage } from '../../src/shared';
import { standardPrice } from '../../src/model-prices';
import { leadFacts, leadModelName, pricedModel, readLeadModel, remoteProblem, type PricedModel } from '../../src/main/fleet/lead-models';
import { readVerdict, reviewPrompt, type Verdict } from '../../src/main/fleet/lead-review';
import { holdFor, limitReply, replyPrice, type ChatBody } from '../../src/main/fleet/reply-limit';
import { refused, turnCostMicros } from '../../src/main/fleet/spend';
import { streamChat } from '../../src/main/provider';
import { runsElsewhere } from '../../src/main/ollama-cloud';
import { reviewCases, type ReviewTask } from './cases';
import { languageCases } from './languages';
import { billingProvider } from '../fixtures/billing-provider';

export { languageCases, examples } from './languages';

export type Change = 'good' | 'bad';
export interface Answer { model: number; case: string; change: Change; round: number; verdict?: Verdict; text?: string; served?: string; micros: number;
  /** The provider gave no usage, so the whole amount held for the request counts as spent. */
  assumed?: true; error?: string }
export interface Results { format: 1; started: string; finished: string; app: string; cases: string; rounds: number; maxUsd: number;
  /** False when the budget ran out or the run was stopped. Such a run gets no table. */
  complete: boolean; models: PricedModel[]; answers: Answer[] }
export interface Options { models: PricedModel[]; rounds: number; maxUsd?: number; out?: string; table: string[] }

const requestMs = 5 * 60_000;
const usd = (micros: number) => 'US$' + (micros / 1_000_000).toFixed(micros && micros < 10_000 ? 4 : 2);
const blob = (text: string) => createHash('sha1').update('blob ' + Buffer.byteLength(text) + '\0' + text).digest('hex').slice(0, 7);
const folderOf = (path: string) => path.slice(0, path.lastIndexOf('/'));

/** The change as Git shows it, without needing Git, so every PC sends the same text. */
export function caseDiff({ path, before, good, bad }: ReviewTask, change: Change) {
  const after = change === 'good' ? good : bad;
  const patch = createTwoFilesPatch('a/' + path, 'b/' + path, before, after, undefined, undefined, { context: 3 });
  return `diff --git a/${path} b/${path}\nindex ${blob(before)}..${blob(after)} 100644\n` + patch.slice(patch.indexOf('--- a/'));
}
export const casePrompt = (item: ReviewTask, change: Change) => reviewPrompt({ goal: item.goal, task: item.task, folder: folderOf(item.path), patch: caseDiff(item, change) });

/** Changes with any prompt, case or scoring word, so that only results of the same test share a table. */
export const caseSet = (cases: ReviewTask[] = reviewCases) => createHash('sha256')
  .update(JSON.stringify(cases.map(item => [item.id, String(item.names), casePrompt(item, 'good'), casePrompt(item, 'bad')]))).digest('hex').slice(0, 12);

/** `provider:model`, or `provider:model@input,output` with prices in US dollars per million tokens. */
export function readModel(text: string): PricedModel {
  const [, provider, model, input, output] = /^([a-z]+):(.+?)(?:@([\d.]+),([\d.]+))?$/.exec(text) ?? [];
  if (!provider) throw new Error('Write a model as provider:model, such as openai:gpt-5.2.');
  const use = readLeadModel({ provider, model, ...(input ? { rate: { input: Number(input), output: Number(output) } } : {}) });
  const remote = remoteProblem(use, {});
  if (remote) throw new Error(remote);
  const price = standardPrice(use.provider, use.model);
  const priced = pricedModel(use, price ? { price } : {});
  // OpenRouter tells what a reply cost, but only afterwards. A budget needs the price before.
  if (!isLocalProvider(use.provider) && !priced.price) throw new Error('Add the prices of ' + use.model + ', such as ' + text + '@1.5,6.');
  return priced;
}

export function readOptions(args: string[]): Options {
  const options: Options = { models: [], rounds: 3, table: [] };
  for (let index = 0; index < args.length; index += 2) {
    const [name, value] = args.slice(index, index + 2);
    if (value === undefined || value.startsWith('--')) throw new Error('Add a value after ' + name + '.');
    if (name === '--model') options.models.push(readModel(value));
    else if (name === '--rounds') options.rounds = Number(value);
    else if (name === '--max-usd') options.maxUsd = Number(value);
    else if (name === '--out') options.out = value;
    else if (name === '--table') options.table.push(value);
    else throw new Error('Unknown option ' + name + '.');
  }
  if (!Number.isInteger(options.rounds) || options.rounds < 1 || options.rounds > 20) throw new Error('--rounds takes a whole number from 1 to 20.');
  if (options.maxUsd !== undefined && !(Number.isFinite(options.maxUsd) && options.maxUsd >= 0)) throw new Error('--max-usd takes an amount in US dollars.');
  if (!options.table.length && !options.models.length) throw new Error('Add at least one --model.');
  if (new Set(options.models.map(({ provider, model }) => provider + ':' + model)).size < options.models.length) throw new Error('Name each model once.');
  return options;
}

export const keyName = ({ provider }: PricedModel) => 'ORBIT_BENCHMARK_KEY_' + provider.toUpperCase();

/** Every request in the order it is sent. Models take turns, so a run that ends early has asked each one about the same. */
function* requests(models: PricedModel[], rounds: number, cases: ReviewTask[]) {
  for (let round = 1; round <= rounds; round++) for (const [index, item] of cases.entries()) {
    // Which change comes first alternates. Each request stands alone, so the order only spreads out what a time of day may do.
    for (const change of ((round + index) % 2 ? ['good', 'bad'] : ['bad', 'good']) as Change[]) {
      for (const model of models.keys()) yield { item, change, model, round };
    }
  }
}

/** What a run would send and could cost at most. Nothing is sent for this. */
export function plan(models: PricedModel[], rounds: number, cases: ReviewTask[] = reviewCases) {
  const rows = models.map(use => ({ use, requests: 0, micros: 0 }));
  for (const { item, change, model } of requests(models, rounds, cases)) {
    const row = rows[model], price = replyPrice(row.use.provider, row.use.model, row.use);
    row.requests++;
    if (price) row.micros += holdFor(price, casePrompt(item, change), Infinity, 0)!;
  }
  return { rows, requests: rows.reduce((sum, row) => sum + row.requests, 0), micros: rows.reduce((sum, row) => sum + row.micros, 0) };
}

export function planText({ rows, requests: count, micros }: ReturnType<typeof plan>) {
  return [...rows.map(row => leadModelName(row.use, rows.map(item => item.use)) + ' (' + presets[row.use.provider].label + '): ' + row.requests + ' requests, '
    + (isLocalProvider(row.use.provider) ? 'free, on this PC' : 'at most ' + usd(row.micros)
      + (replyPrice(row.use.provider, row.use.model, row.use)?.open ? ', but this provider can bill hidden thinking on top' : ''))),
  count + ' requests in all, at most ' + usd(micros) + '.'].join('\n');
}

export interface RunOptions { rounds: number; maxUsd: number; app: string; keys: Record<string, string | undefined>; signal?: AbortSignal; cases?: ReviewTask[];
  saved?: (results: Results) => void | Promise<void>; now?: () => Date;
  /** How long to wait before a busy provider is asked again. */
  waitMs?: number }

const busy = [429, 503, 529], tries = 3;

/**
 * Asks one model at a time, never beyond the budget. A reply without a known cost counts as the most it could cost.
 * A provider that turns a request away ends the run, because that says nothing about the model.
 */
export async function run(models: PricedModel[], { rounds, maxUsd, app, keys, signal, cases = reviewCases, saved, now = () => new Date(), waitMs = 20_000 }: RunOptions): Promise<Results> {
  for (const use of models) {
    if (!isLocalProvider(use.provider) && !keys[keyName(use)]) throw new Error('Put the ' + presets[use.provider].label + ' key in ' + keyName(use) + '.');
    if (use.provider !== 'ollama') continue;
    // Ollama can pass a model on to its own servers. Those cost money that nobody can count here.
    const remote = remoteProblem(use, await leadFacts()(use));
    if (remote) throw new Error(remote);
  }
  const results: Results = { format: 1, started: now().toISOString(), finished: '', app, cases: caseSet(cases), rounds, maxUsd, complete: false, models, answers: [] };
  const budget = Math.floor(maxUsd * 1_000_000);
  let spent = 0;
  const save = async () => { results.finished = now().toISOString(); await saved?.(results); };
  for (const { item, change, model, round } of requests(models, rounds, cases)) {
    if (signal?.aborted) return results;
    const use = models[model], messages = casePrompt(item, change), price = replyPrice(use.provider, use.model, use);
    const held = price ? holdFor(price, messages, budget - spent, 0) : 0;
    if (held === undefined) return results;
    const answer: Answer = { model, case: item.id, change, round, micros: 0 };
    let usage: ReplyUsage | undefined, sent = true;
    const cost = () => turnCostMicros(use.provider, usage, use.rate, runsElsewhere(use.provider, use.model));
    const connection: Connection = { id: 'benchmark-' + model, kind: use.provider, name: presets[use.provider].label, url: presets[use.provider].url, model: use.model, toolProtocol: 'native' };
    const limit = price && (async (body: ChatBody) => {
      try { return limitReply(use.provider, body, price, held).fields; } catch (error) { sent = false; throw error; }
    });
    for (let attempt = 1; ; attempt++) try {
      const reply = await streamChat(connection, keys[keyName(use)], [{ id: 'review', role: 'user', text: messages[1].content }],
        AbortSignal.any([AbortSignal.timeout(requestMs), ...(signal ? [signal] : [])]), () => {}, messages[0].content, undefined, () => {}, undefined,
        { change: () => {}, usage: value => { usage = value; }, served: name => { if (name) answer.served = name; }, ...(limit ? { limit } : {}) });
      const verdict = readVerdict(reply.content), micros = cost();
      answer.text = reply.content.slice(0, 4000);
      if (verdict) answer.verdict = verdict;
      answer.micros = micros ?? held;
      if (micros === undefined) answer.assumed = true;
      break;
    } catch (error) {
      if (!usage && (!sent || refused(error))) {
        if (!signal?.aborted && attempt < tries && busy.includes((error as { status?: number }).status!)) { await pause(waitMs * attempt, undefined, { signal }); continue; }
        throw error;
      }
      const micros = usage && cost();
      answer.error = (error instanceof Error ? error.message : 'The request failed.').slice(0, 300);
      answer.micros = micros ?? held;
      if (micros === undefined) answer.assumed = true;
      break;
    }
    spent += answer.micros;
    // A request that the owner stopped says nothing about the model, but it can still cost something.
    results.answers.push(answer);
    if (!signal?.aborted && results.answers.length === models.length * rounds * cases.length * 2) results.complete = true;
    await save();
  }
  return results;
}

/** How one model did. `caught` needs the right bug; `other` rejected the change for something else. */
export function score(results: Results, model: number, cases: ReviewTask[] = reviewCases) {
  const total = { bad: 0, caught: 0, other: 0, good: 0, alarms: 0, unread: 0, micros: 0, assumed: false };
  for (const answer of results.answers.filter(item => item.model === model)) {
    const item = cases.find(({ id }) => id === answer.case)!, { verdict } = answer;
    total.micros += answer.micros;
    total.assumed ||= Boolean(answer.assumed);
    total[answer.change]++;
    if (!verdict) total.unread++;
    else if (verdict.accept) continue;
    else if (answer.change === 'good') total.alarms++;
    else if (item.names.test([verdict.reason, ...verdict.findings ?? []].join('\n'))) total.caught++;
    else total.other++;
  }
  return total;
}

const cell = (text: string) => text.replace(/[|\r\n]+/g, ' ');

/** JSON on disk can contain values the typed runner would never produce. */
function usableAnswer(answer: Answer) {
  if (!Number.isSafeInteger(answer?.micros) || answer.micros < 0 ||
    (answer.assumed !== undefined && answer.assumed !== true) ||
    (answer.served !== undefined && typeof answer.served !== 'string')) return false;
  const { verdict } = answer;
  return verdict === undefined || (typeof verdict?.accept === 'boolean' && typeof verdict.reason === 'string' &&
    (verdict.findings === undefined || (Array.isArray(verdict.findings) && verdict.findings.every(item => typeof item === 'string'))));
}

/** One row per model. Results of another case set or of an unfinished run are refused, never mixed in. */
export function table(files: Results[], cases: ReviewTask[] = reviewCases) {
  const rows = files.flatMap(results => {
    if (results?.format !== 1) throw new Error('This is not a result file of the review benchmark.');
    if (results.cases !== caseSet(cases)) throw new Error('These results are from another version of the cases. Run the benchmark again.');
    if (results.complete !== true) throw new Error('This run did not finish, so it gets no table.');
    // A saved file can lose a row or repeat a verdict. Every clean change must have exactly one matched defect per round.
    const { models, rounds, answers } = results;
    if (!Number.isInteger(rounds) || rounds < 1 || rounds > 20 || !Array.isArray(models) || !models.length
        || !Array.isArray(answers) || answers.length !== models.length * rounds * cases.length * 2) {
      throw new Error('The result file does not cover every case and round.');
    }
    if (typeof results.started !== 'string' || typeof results.app !== 'string' || !answers.every(usableAnswer)
        || !Number.isSafeInteger(answers.reduce((sum, answer) => sum + answer.micros, 0))) {
      throw new Error('The saved results are damaged. Run the benchmark again.');
    }
    models.forEach(readLeadModel);
    const seen = new Set(answers.map(a => JSON.stringify([a.model, a.case, a.change, a.round])));
    for (const { model, item, change, round } of requests(models, rounds, cases)) {
      if (!seen.has(JSON.stringify([model, item.id, change, round]))) throw new Error('A review is missing or duplicated.');
    }
    return results.models.map((use, index) => {
      const got = score(results, index, cases), served = [...new Set(results.answers.filter(item => item.model === index && item.served).map(item => item.served!))];
      return { rate: got.caught / got.bad, alarms: got.alarms, cells: [results.started.slice(0, 10), leadModelName(use) + (served.length && served.join() !== use.model ? ' (served as ' + served.join(', ') + ')' : ''),
        presets[use.provider].label, got.caught + ' of ' + got.bad, String(got.other), got.alarms + ' of ' + got.good, String(got.unread), String(results.rounds),
        isLocalProvider(use.provider) ? 'free' : (got.assumed ? 'up to ' : '') + usd(got.micros), results.app] };
    });
  }).sort((a, b) => b.rate - a.rate || a.alarms - b.alarms);
  const head = ['Date', 'Model', 'Provider', 'Bugs caught', 'Rejected for something else', 'False alarms', 'No usable answer', 'Rounds', 'Cost', 'Pagoda'];
  return [head, head.map(() => '---'), ...rows.map(({ cells }) => cells)].map(row => '| ' + row.map(cell).join(' | ') + ' |').join('\n') + '\n\nCase set ' + caseSet(cases) + '.';
}

const from = '<!-- results -->', to = '<!-- /results -->';
export function withTable(page: string, text: string) {
  const start = page.indexOf(from), end = page.indexOf(to);
  if (start < 0 || end < start) throw new Error('The page has no place for the results.');
  return page.slice(0, start + from.length) + '\n' + text + '\n' + page.slice(end);
}

/** Exercise the provider protocol and scoring in memory. Deliberately takes no keys, endpoint or model arguments. */
export async function rehearse() {
  const prompts = new Map(languageCases.map(item => [casePrompt(item, 'bad')[1].content, item]));
  const provider = billingProvider(21, { fail: 0, delayMs: 0, text(body) {
    const { model, messages } = JSON.parse(body);
    const item = prompts.get(messages[1].content);
    if (model === 'fixture-catches' && item) {
      return JSON.stringify({ accept: false, reason: 'The change misses a case.', findings: [item.path + ': ' + item.finding] });
    }
    return JSON.stringify({ accept: true, reason: 'Fits the task.' });
  } });
  const saved = globalThis.fetch;
  globalThis.fetch = provider.fetch;
  try {
    const models = ['fixture-accepts', 'fixture-catches'].map(name => readModel('mistral:' + name + '@1,1'));
    const results = await run(models, { rounds: 1, maxUsd: 100, app: 'simulation', cases: languageCases,
      keys: { ORBIT_BENCHMARK_KEY_MISTRAL: 'fixture' } });
    if (provider.bill.length !== languageCases.length * models.length * 2 || score(results, 1, languageCases).caught !== languageCases.length) {
      throw new Error('The offline rehearsal did not recognize every case.');
    }
    return 'Simulation only. All replies and prices are fixtures. No provider was contacted.\n\n' + table([results], languageCases);
  } finally { globalThis.fetch = saved; }
}
