import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import * as en from '../src/ui/locales/en';
import { localizeIssue } from '../src/ui/locales/zh-CN';
import { interpolate } from '../src/ui/locale';
import { ProposalCard, SettingsAgentView } from '../src/ui/settings-agent';
import type { AgentModel, SettingChange, SettingRisk, SettingsAgentStatus } from '../src/settings-agent';

const models: AgentModel[] = [
  { id: 'a', name: 'LM Studio', provider: 'LM Studio', model: 'gemma', here: true, paid: false },
  { id: 'b', name: 'OpenRouter', provider: 'OpenRouter', model: 'maker/model', here: false, paid: true },
];
const status = (extra: Partial<SettingsAgentStatus> = {}): SettingsAgentStatus => ({ on: true, auto: 'off', models, asks: models[0], log: [], ...extra });
const view = (value: SettingsAgentStatus, compact = false) => renderToStaticMarkup(<SettingsAgentView status={value} busy={false} problem="" act={async () => true} compact={compact}/>);
const card = (changes: SettingChange[], risk: SettingRisk, why?: string, alone?: true) =>
  renderToStaticMarkup(<ProposalCard proposal={{ id: 'p', changes, risk, why, ...(alone ? { alone } : {}), expires: 1 }} models={models} busy={false} decide={() => {}} edit={() => {}}/>);

it('shows only the switch while it is off', () => {
  const html = view(status({ on: false }));
  expect(html).toContain('role="switch"');
  expect(html).not.toContain('checked');
  expect(html).not.toContain('<textarea');
  expect(html).not.toContain('<select');
});

it('offers three levels and says that high risk always asks', () => {
  const html = view(status());
  expect([...html.matchAll(/<option[^>]*>([^<]*)</g)].map(match => match[1])).toEqual(['Nothing', 'Low risk', 'Low and medium risk']);
  expect(html).toContain('More cost or more access always asks.');
});

it('names the model that reads the request, and warns when that can cost money', () => {
  expect(view(status())).toContain('LM Studio reads your words');
  expect(view(status())).not.toContain('cost money');
  expect(view(status({ asks: models[1] }))).toMatch(/OpenRouter reads your words[^<]*This can cost money\./);
  expect(view(status({ asks: undefined }))).toContain('Save a model in Settings first.');
});

it('shows the exact change with Approve, Edit and Decline, and one primary button', () => {
  const html = view(status({ proposal: { id: 'p', risk: 'low', expires: 1, changes: [{ setting: 'theme', before: 'dark', after: 'light' }] } }));
  expect(html).toMatch(/Theme<\/dt>.*Night.*Paper/s);
  expect([...html.matchAll(/<button[^>]*><span>([^<]*)</g)].map(match => match[1])).toEqual(['Approve', 'Edit', 'Decline']);
  expect(html.match(/class="primary"/g)).toHaveLength(1);
  expect(html).not.toContain('<textarea');
});

it('says in Pagoda’s words what a high risk is, and shows the model’s reason as plain text', () => {
  const html = card([{ setting: 'relay', before: null, after: ['a', 'b'] }], 'high', '<b>safe</b>');
  expect(html).toContain('High risk');
  expect(html).toContain('A model you add here can cost money.');
  expect(html).toMatch(/<ol><li><bdi>LM Studio · gemma<\/bdi><\/li><li><bdi>OpenRouter · maker\/model/);
  expect(html).toContain('&lt;b&gt;safe&lt;/b&gt;');
  expect(card([{ setting: 'defaultModel', before: 'a', after: 'b' }], 'high')).toContain('New chats go to OpenRouter. That can cost money.');
});

it('never says that Pagoda asks before a switch when it won’t', () => {
  const order: SettingChange = { setting: 'relay', before: null, after: ['a', 'b'] };
  const html = card([order, { setting: 'relayAuto', before: false, after: true }, { setting: 'relayDailyUsd', before: null, after: 2.5 }], 'high', undefined, true);
  expect(html).not.toContain('asks before each switch');
  for (const text of [en.relay_auto_note, en.relay_auto_never, en.settings_agent_no_paid, 'can cost up to $2.50 a day']) expect(html).toContain(text);
  const moved = card([order], 'high', undefined, true);
  expect(moved).toContain(en.settings_agent_relay_alone);
  expect(moved).not.toContain('asks before each switch');
  const carry: SettingChange = { setting: 'relayCarry', before: 'light', after: 'full' };
  expect(card([carry], 'high', undefined, true)).toContain(en.settings_agent_relay_all);
  expect(card([{ ...carry, after: 'balanced' }], 'high', undefined, true)).toContain(en.settings_agent_relay_more);
  expect(card([carry], 'medium')).not.toContain(en.settings_agent_relay_all);
  // A lower amount allows nothing new.
  expect(card([{ setting: 'relayDailyUsd', before: 5, after: 1 }], 'medium')).not.toContain('can cost up to');
  const off = card([{ setting: 'relayAuto', before: true, after: false }, { setting: 'relayPcOnly', before: true, after: false }], 'medium');
  expect(off).not.toContain(en.settings_agent_relay_away);
});

it('holds Approve back until the Full autonomy warning is read', () => {
  const html = card([{ setting: 'fullAutonomy', before: false, after: true }], 'high');
  expect(html).toContain(en.fleet_autonomy_warning_money);
  expect(html).toMatch(/<button[^>]*class="primary" disabled=""/);
  expect(card([{ setting: 'fullAutonomy', before: true, after: false }], 'medium')).not.toMatch(/class="primary" disabled/);
});

it('offers Undo beside the result and in the change log, once', () => {
  const entry = { id: 'e', at: 1, by: 'auto' as const, changes: [{ setting: 'zoom' as const, before: 1, after: 1.5 }] };
  const html = view(status({ log: [entry], outcome: { kind: 'applied', entry: 'e' } }));
  expect(html).toContain('Changed without asking: Text size.');
  expect(html.match(/>Undo/g)).toHaveLength(2);
  expect(html).toContain('150%');
  const undone = view(status({ log: [{ ...entry, undone: 2 }], outcome: { kind: 'undone', entry: 'e' } }));
  expect(undone).toContain('Put back: Text size.');
  expect(undone).not.toContain('>Undo<');
});

it('says in the change log which answers came from the phone', () => {
  const changes = [{ setting: 'zoom' as const, before: 1, after: 1.5 }];
  expect(view(status({ log: [{ id: 'e', at: 1, by: 'phone', changes }] }))).toMatch(/You approved it on your phone<.*>Undo/s);
  expect(view(status({ log: [{ id: 'e', at: 1, by: 'owner', changes }] }))).not.toContain('phone');
});

it('leaves the one primary action of the lead tab to the lead', () => {
  expect(view(status(), true)).not.toContain('class="primary"');
});

it('has a listed and translated sentence for every refusal', () => {
  const written = Object.entries(en).filter(([name]) => name.startsWith('settings_agent_')).map(([, text]) => text as string);
  const thrown = ['../src/settings-agent.ts', '../src/main/settings-agent.ts'].flatMap(file =>
    [...readFileSync(new URL(file, import.meta.url), 'utf8').matchAll(/(?:new Error\(|const (?:stale|riskier|unusable) = |changes\.map\(.*, )'([^']+)'/g)].map(match => match[1]))
    // The controls only offer valid choices, so nobody reads this one.
    .filter(text => !text.startsWith('Choose on or off'));
  expect(thrown.length).toBeGreaterThan(10);
  for (const text of thrown) {
    expect(written).toContain(text);
    expect(localizeIssue(text, '', interpolate)).not.toBe(text);
  }
});

it('shows lists, numbers and empty values, and says what more access means', () => {
  const html = card([{ setting: 'driveOnly', before: ['Notepad'], after: [] }, { setting: 'blockedCommands', before: ['git push *'], after: ['npm publish'] }, { setting: 'assistant', before: null, after: 'Guide' }, { setting: 'codeSize', before: 0, after: 15 },
    { setting: 'language', before: 'system', after: 'zh-CN' }, { setting: 'phoneAccess', before: false, after: true }, { setting: 'phonePort', before: 18_813, after: 20_000 }], 'high');
  for (const text of ['Drive: only these apps', '<bdi>Notepad</bdi>', 'Any app', '<bdi>npm publish</bdi>', 'None', '<bdi>Guide</bdi>', 'Default', '15 px', 'Simplified Chinese', '20000',
    'Drive can be used in any app that Pagoda doesn’t always refuse.', 'Tasks can ask to run commands that you blocked.', 'Paired phones can reach this PC over your network.', 'have to pair again']) expect(html, text).toContain(text);
});
