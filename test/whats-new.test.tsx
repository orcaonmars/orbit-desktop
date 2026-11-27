import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { defaultData } from '../src/main/history-codec';
import { shouldShowWhatsNew, whatsNewDecision, whatsNewItems, whatsNewTitle } from '../src/whats-new';
import Settings from '../src/ui/settings';
import { WhatsNew } from '../src/ui/whats-new';

it.each([
  [undefined, '0.2.3', false, false],
  [undefined, '0.2.3', true, true],
  ['0.1.0', '0.2.3', true, true],
  ['0.2.3', '0.2.4', true, false],
  ['0.2.4', '0.2.3', true, false],
  ['1.0.0', '0.2.3', true, false],
  ['0.9.9', '0.10.0', true, true],
  ['0.2.3', 'bad', true, false],
  ['bad', '0.2.3', true, true],
] as const)('handles last seen %s, current %s and existing data %s', (last, current, saved, show) => {
  expect(shouldShowWhatsNew(last, current, saved)).toBe(show);
});

it('records immediately for fresh profiles and forward patches', () => {
  expect(whatsNewDecision(undefined, '0.2.3', false, false)).toEqual({ show: false, record: '0.2.3' });
  expect(whatsNewDecision('0.2.3', '0.2.4', true, false)).toEqual({ show: false, record: '0.2.4' });
});

it('records only on dismissal after an update and does not repeat after reopening', () => {
  expect(whatsNewDecision('0.1.0', '0.2.3', true, false)).toEqual({ show: true });
  expect(whatsNewDecision('0.1.0', '0.2.3', true, false, true)).toEqual({ show: false, record: '0.2.3' });
  expect(whatsNewDecision('0.2.3', '0.2.3', true, false)).toEqual({ show: false });
  expect(whatsNewDecision('0.2.3', '0.2.3', true, false, true)).toEqual({ show: false });
});

it('does not show or record in session-only mode and never records a downgrade', () => {
  expect(whatsNewDecision(undefined, '0.2.3', false, true)).toEqual({ show: false });
  expect(whatsNewDecision('0.1.0', '0.2.3', true, true, true)).toEqual({ show: false });
  expect(whatsNewDecision('0.2.4', '0.2.3', true, false)).toEqual({ show: false });
  expect(whatsNewDecision('0.3.0', '0.2.3', true, false, true)).toEqual({ show: false });
});

it('keeps release copy within the house rules and ties the notes to the package minor', () => {
  const manifest: { version: string } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  expect(whatsNewTitle.endsWith(manifest.version.split('.').slice(0, 2).join('.'))).toBe(true);
  expect(whatsNewItems.length).toBeGreaterThanOrEqual(3);
  expect(whatsNewItems.length).toBeLessThanOrEqual(10);
  expect(new Set(whatsNewItems.map(([title]) => title)).size).toBe(whatsNewItems.length);
  expect([whatsNewTitle, ...whatsNewItems.flat()].join(' ')).not.toMatch(/[!—–]|ChatGPT|Claude/);
  for (const [title, body] of whatsNewItems) {
    expect(title.length).toBeLessThanOrEqual(24);
    expect(body.length).toBeLessThanOrEqual(110);
    expect(body.endsWith('.')).toBe(true);
  }
});

it('renders a named dialog and buttons and hides the assurance after recovery', () => {
  const noop = () => undefined;
  const render = (carriedSettings: boolean) => renderToStaticMarkup(<WhatsNew carriedSettings={carriedSettings} close={noop}/>);
  expect(render(true)).toContain('aria-labelledby="whats-new-title"');
  expect(render(true)).toContain('>Start chatting</button>');
  expect(render(true)).toContain('Your chats and settings came with you.');
  expect(render(false)).not.toContain('Your chats and settings came with you.');
  const settings = renderToStaticMarkup(<Settings data={defaultData()} voiceMissing={false} update={noop} close={noop}
    runSetup={noop} unarchive={noop} deleteChat={noop} openWhatsNew={noop}/>);
  expect(settings).toContain('>What&#x27;s new</button>');
});
