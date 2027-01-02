import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { presets, type Connection } from '../src/shared';
import { relayReasonNames, relayTarget, type RelayAuto, type RelayRoute } from '../src/relay';
import RelaySettings from '../src/ui/relay-settings';
import { RelayLog, RelayNote, RelayWhy } from '../src/ui/relay-note';

const hydrogen: Connection = { id: 'h', name: 'Hydrogen', kind: 'custom', model: 'text', url: 'https://hydrogen.example/v1', keyMask: '••••' };
const desk: Connection = { id: 'd', name: 'Desk', kind: 'ollama', model: 'small', url: presets.ollama.url };
const free: Connection = { id: 'f', name: 'Router', kind: 'openrouter', model: 'maker/model:free', url: presets.openrouter.url, keyMask: '••••' };
const connections = [hydrogen, desk, free];
const route = (auto: RelayAuto, order = connections): RelayRoute => ({ enabled: true, carry: 'balanced', order: order.map(item => relayTarget(item)!), auto });
const html = (saved: RelayRoute, list = connections) => renderToStaticMarkup(<RelaySettings connections={list} saved={saved} disabled={false} commit={vi.fn()}/>);

it('says what each model may cost and keeps the paid choice off until the owner ticks it', () => {
  const page = html(route({}));
  expect(page).toContain('Switch automatically');
  expect(page).toMatch(/hydrogen\.example\/v1<\/bdi> · Can cost money/);
  expect(page).toContain(' · On this PC');
  expect(page).toContain(' · Free');
  expect(page).toMatch(/<input type="checkbox"\/>Allow models that can cost money/);
  expect(page).not.toContain('Most per day');
  expect(page).not.toContain('••••');
});

it('shows the daily amount only with the paid choice, and marks a model that is skipped', () => {
  expect(html(route({ dailyUsd: 2.5 }))).toMatch(/Most per day, in US dollars<input[^>]* value="2.5"/);
  // A warning about money is never folded away.
  expect(html(route({ dailyUsd: 2.5 }))).toMatch(/<p id="relay-daily-note"[^>]*>[^<]*The last one can go over\./);
  const other = { ...hydrogen, id: 'o', name: 'Other', url: 'https://other.example/v1' };
  expect(html(route({}, [hydrogen, other, desk]), [hydrogen, other, desk])).toContain('Pagoda skips this one');
  const local = html(route({ pcOnly: true }));
  expect(local).not.toContain('Allow models that can cost money');
  expect(local.match(/Pagoda skips this one/g)).toHaveLength(1);
});

it('offers two keys of one provider, and says when they may share a limit', () => {
  const pair = [free, { ...free, id: 'g', name: 'Work' }];
  const page = html(route({}, pair), pair);
  expect(page).toContain('Two keys of one account often share the same limit.');
  expect(page).toContain('Save order');
  // Before that choice, the only way to it must not be hidden behind the need for a second provider.
  const off = renderToStaticMarkup(<RelaySettings connections={pair} disabled={false} commit={vi.fn()}/>);
  expect(off).toContain('Save two text models on different servers first.');
  expect(off).toContain('Switch automatically');
  expect(renderToStaticMarkup(<RelaySettings connections={[free]} disabled={false} commit={vi.fn()}/>)).not.toContain('Switch automatically');
});

it('says what went along after an automatic switch, never that it was approved', () => {
  const receipt = { from: 'Hydrogen', to: 'Desk', host: '127.0.0.1:11434', model: 'small', carried: 820, full: 1240, auto: 'quota' as const };
  const note = renderToStaticMarkup(<RelayNote receipt={receipt}/>);
  expect(note).toContain('About 820 tokens of this chat went along.');
  expect(note).not.toContain('approved');
  expect(renderToStaticMarkup(<RelayNote receipt={receipt} live/>)).toBe('Switched to <bdi>Desk</bdi> because <bdi>Hydrogen</bdi> reached its daily limit.');
});

it('names both models and the reason in a whole sentence, as plain text', () => {
  const lines = relayReasonNames.map(reason => renderToStaticMarkup(<RelayWhy from="<b>Hydrogen</b>" to="OpenRouter" reason={reason}/>));
  expect(new Set(lines).size).toBe(relayReasonNames.length);
  for (const line of lines) {
    expect(line).toMatch(/^Switched to <bdi>OpenRouter<\/bdi> because /);
    expect(line).toContain('&lt;b&gt;Hydrogen&lt;/b&gt;');
  }
  expect(renderToStaticMarkup(<RelayLog log={[]}/>)).toContain('No switches yet.');
  expect(renderToStaticMarkup(<RelayLog log={[{ at: 0, from: 'Hydrogen', to: 'Desk', model: 'small', reason: 'quota' }]}/>)).toMatch(/reached its daily limit\..*<time dateTime="1970-01-01/);
});
