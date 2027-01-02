import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import type { FleetAccess } from '../src/fleet-access';
import type { LeadRunView } from '../src/fleet-lead';
import { AccessFacts, readAccess } from '../src/ui/fleet-access';
import { LeadPanel } from '../src/ui/fleet-lead';
import * as en from '../src/ui/locales/en';
import { chooseLanguage, message } from '../src/ui/locale';

const language = (value: 'en' | 'zh-CN') => {
  vi.stubGlobal('localStorage', { getItem: () => value, setItem: () => {} });
  vi.stubGlobal('document', { documentElement: { lang: '' } });
  return chooseLanguage(value);
};
afterEach(async () => { await language('en'); vi.unstubAllGlobals(); });

const temp = { temp: 'C:\\Orbit\\sandbox\\temp' };
const mixed: FleetAccess = { place: 'worker-copy', path: 'C:\\Orbit\\fleet-lead-1', edits: 'sensitive', commands: 'none', checks: temp, web: 'off',
  workers: [{ number: 1, name: 'Find <b>it</b>', scope: 'src', writes: false }, { number: 2, name: 'Cover it', scope: 'test', writes: true }],
  cap: { micros: 2_000_000, workerMicros: 500_000, held: true, open: ['Ollama · reader', 'OpenRouter · router'], unpriced: ['Ollama · reader'] },
  models: [{ provider: 'openai', model: 'gpt-5-mini', billing: 'key', keys: 1, role: 'lead' }, { provider: 'mistral', model: 'devstral', billing: 'key', keys: 3, role: 'workers', workers: [1] },
    { provider: 'lmstudio', model: 'local-7b', billing: 'local', role: 'workers', workers: [2] }, { provider: 'ollama', model: 'reader', billing: 'unknown', role: 'workers', workers: [] }] };
const task: FleetAccess = { place: 'folder', path: 'C:\\Projects\\Receipts', edits: 'ask', commands: temp, checks: 'none', web: 'off', models: [{ provider: 'codex', model: 'default', billing: 'codex' }] };
type About = Partial<Parameters<typeof AccessFacts>[0]>;
const html = (access?: FleetAccess, about: About = {}) => renderToStaticMarkup(<AccessFacts access={access} state="ready" kind="task" {...about}/>);
const text = (markup: string) => markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
const row = (markup: string, name: string) => text(new RegExp('<dt>' + name + '</dt><dd>(.*?)</dd>').exec(markup)![1]);

it('explains that a separate copy is created without running the project’s Git hooks', async () => {
  const copy: FleetAccess = { ...task, place: 'copy' };
  expect(text(html(copy))).toContain('without running the project’s Git hooks');
  await language('zh-CN');
  expect(text(html(copy))).toContain('不会运行项目的 Git 钩子');
});

it('shows each worker of a lead run, who bills each model and what nobody knows', () => {
  const shown = html(mixed, { kind: 'run' });
  expect(shown).toContain('Find &lt;b&gt;it&lt;/b&gt;');
  const write = row(shown, 'Folders it can write to');
  expect(write).toMatch(/1\. Find .*: reads and changes nothing in src .*2\. Cover it : writes in test/);
  expect(write).toContain('Sensitive files, such as package or build settings, wait for you.');
  expect(row(shown, 'Network access')).toMatch(/^ No\. .*Build and test commands that you start later can use the network\./);
  expect(row(shown, 'Credentials it can see')).toMatch(/^ None given to it\. .*Build and test commands .* sign-in files/);
  const cap = row(shown, 'Spending cap');
  for (const part of ['US$2.00 for the whole run', 'near US$0.50', 'sets aside the most each reply can cost', 'the price of Ollama · reader before a reply, so its last reply can go past the cap', 'the price of OpenRouter · router before', 'may not learn the cost of Ollama · reader']) expect(cap).toContain(part);
  const models = row(shown, 'Models, and who bills them');
  for (const part of ['OpenAI · gpt-5-mini (Lead). OpenAI bills your API key.', 'devstral (Worker 1).', 'whichever of your 3 API keys', 'local-7b (Worker 2). No bill.', 'reader (No worker in this plan). Unknown.']) {
    expect(models.replace(/ (?=[.(])/g, ' ').replace(/\s+/g, ' ').replaceAll(' .', '.')).toContain(part);
  }
});

it('says plainly that commands you allow read other files, use the network and reach sign-ins', () => {
  const shown = html(task);
  expect(row(shown, 'Files it can read')).toMatch(/^ Any file your account can read, through commands you allow\./);
  expect(row(shown, 'Network access')).toMatch(/^ Yes, through commands you allow\. Pagoda doesn’t limit/);
  expect(row(shown, 'Credentials it can see')).toMatch(/^ None given to it, but commands can reach yours\./);
  expect(row(shown, 'Folders it can write to')).toContain('places Windows opens to everyone');
  expect(row(shown, 'Spending cap')).toMatch(/^ None\. Nothing stops the spending/);
  expect(shown).toContain('Your ChatGPT plan, through the official Codex CLI. No API key.');
  // The same task where commands can’t start.
  const elsewhere = html({ ...task, commands: 'unavailable' });
  expect(row(elsewhere, 'Network access')).toMatch(/^ No\. .*commands can’t start on this system/);
  expect(row(elsewhere, 'Files it can read')).toMatch(/^ Only files in the folders above/);
  // Web pages don't hide the commands.
  expect(row(html({ ...task, web: 'open' }), 'Network access')).toMatch(/^ Yes, public web pages without asking\..*through commands you allow/);
});

it('says that a reply can pass the cap only for a model that has no price beforehand', () => {
  const cap = (held: boolean, open: string[], kind: About['kind'] = 'task') => row(html({ ...task, cap: { micros: 1_000_000, held, open, unpriced: [] }, models: [{ provider: 'openai', model: 'm', billing: 'key', keys: 1 }] }, { kind }), 'Spending cap');
  expect(cap(true, [])).toContain('A reply that breaks off stays counted.');
  expect(cap(true, [])).not.toMatch(/past the cap|without counting/);
  expect(cap(false, ['OpenRouter · m'])).toMatch(/OpenRouter · m before a reply, so its last reply can go past the cap\. If such a reply breaks off, it can be billed without counting here\./);
  expect(cap(false, ['OpenRouter · m'])).not.toContain('sets aside');
  const thinking = row(html({ ...task, cap: { micros: 1_000_000, held: false, open: [], thinking: ['xAI · grok'], unpriced: [] } }), 'Spending cap');
  expect(thinking).toContain('The limit on a reply from xAI · grok leaves out its hidden thinking');
  expect(thinking).not.toMatch(/doesn’t know the price|sets aside|may not learn/);
  // In a lead run the worker's whole share stays counted.
  expect(cap(false, ['OpenRouter · m'], 'run')).not.toContain('without counting');
});

it('reads as unknown, never as safe, without facts or with an amount Pagoda refuses', async () => {
  const shown = html(undefined, { state: 'unavailable' });
  expect(shown.match(/<dt>/g)).toHaveLength(6);
  expect(shown.match(/<dd><p>Unknown<\/p><\/dd>/g)).toHaveLength(6);
  // An answer for earlier choices is dropped too once a check fails.
  expect(html(task, { state: 'unavailable' })).toBe(shown);
  expect(html(task, { state: 'checking' })).toMatch(/aria-busy="true".*Checking…/);
  expect(row(html({ ...task, cap: { micros: 'unknown', held: false, open: [], unpriced: [] } }), 'Spending cap')).toMatch(/^ Unknown/);
  const request = { kind: 'task', provider: 'openai', model: 'm' } as const;
  for (const fleetAccess of [undefined, async () => ({ ok: false, error: 'No' }), async () => { throw new Error('Closed'); }]) {
    vi.stubGlobal('window', { orbit: { fleetAccess } });
    expect(await readAccess(request)).toBeUndefined();
  }
});

it('says all of it in Chinese too, with names and paths left alone', async () => {
  const cases: [FleetAccess | undefined, About][] = [[mixed, { kind: 'run' }], [{ ...mixed, workers: undefined, edits: 'auto', cap: undefined }, { kind: 'lead', full: true }], [task, {}], [undefined, { state: 'unavailable' }],
    [{ ...task, place: 'copy', web: 'ask', cap: { micros: 1_000_000, held: true, open: ['m'], unpriced: [] }, models: [{ provider: 'custom', model: 'm', billing: 'custom', keys: 1, server: 'https://models.example/v1' }, { model: 'm', billing: 'no-key' }] }, { repeats: true }]];
  const facts = Object.entries(en).filter(([name]) => name.startsWith('fleet_access_')).map(([, value]) => value as Parameters<typeof message>[0]);
  const english = cases.map(([access, about]) => html(access, about));
  await language('zh-CN');
  for (const value of facts) expect(message(value), value).not.toBe(value);
  for (const [index, [access, about]] of cases.entries()) {
    const shown = html(access, about);
    expect(shown.match(/<(?:dt|p|li)>/g)).toEqual(english[index].match(/<(?:dt|p|li)>/g));
    for (const value of facts) if (!value.includes('{')) expect(text(shown)).not.toContain(value);
  }
  expect(html(mixed, { kind: 'run' })).toContain('C:\\Orbit\\fleet-lead-1');
  expect(html(undefined, { state: 'unavailable' }).match(/<dd><p>未知<\/p><\/dd>/g)).toHaveLength(6);
});

it('is a named region next to the buttons that approve or continue a lead run', () => {
  const run = (phase: LeadRunView['phase']): LeadRunView => ({ id: 'run', phase, goal: 'Add a column', folder: 'C:\\Projects\\Receipts', commit: 'a'.repeat(40), provider: 'openai', model: 'gpt-5-mini', models: [{ provider: 'openai', model: 'gpt-5-mini' }],
    preset: 'balanced', capMicros: 1, spentMicros: 0, parallel: 1, turns: 1, minutes: 1, full: false, createdAt: 1, revision: 'r', log: [], tasks: [{ number: 1, name: 'Add', scope: 'src', after: [], state: 'waiting', attempt: 0, role: 'build', model: 0 }] });
  const panel = (phase: LeadRunView['phase']) => renderToStaticMarkup(<LeadPanel status={{ full: false, run: run(phase) }} keys={[]} stale={false} refresh={async () => {}}/>);
  for (const [phase, button] of [['plan-review', 'Approve and start'], ['interrupted', '>Continue<']] as const) {
    const shown = panel(phase), [, label] = /<section class="fleet-access" aria-labelledby="([^"]+)"/.exec(shown)!;
    expect(shown).toContain(`<h3 id="${label}">What this run can touch`);
    expect(shown.indexOf('fleet-access')).toBeLessThan(shown.indexOf(button));
  }
  for (const phase of ['running', 'ready', 'applied'] as const) expect(panel(phase)).not.toContain('fleet-access');
});

it('says that an agent program is not limited by Pagoda, in both languages', async () => {
  const agent: FleetAccess = { agent: 'Gemini <b>CLI', place: 'copy', path: 'C:\\Orbit\\worktrees', edits: 'sensitive', commands: 'none', checks: 'none', web: 'off', cap: { micros: 2_000_000, held: false, open: ['g'], unpriced: ['g'] },
    models: [{ model: 'Gemini', billing: 'agent' }] };
  const shown = html(agent, { kind: 'agent' });
  expect(shown).toContain('Gemini &lt;b&gt;CLI is a separate program that runs as you');
  for (const part of ['command sandbox doesn’t cover it', 'also without asking', 'Any file your account can read', 'Pagoda doesn’t limit or see it', 'doesn’t read its sign-in', 'US$2.00 doesn’t cover this agent', 'Billed by the agent’s own account']) expect(text(shown)).toContain(part);
  await language('zh-CN');
  expect(text(html(agent, { kind: 'agent' }))).toContain('由代理程序自己的账户付费');
});
