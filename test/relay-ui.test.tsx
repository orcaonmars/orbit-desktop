import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { relayTarget, type RelayRoute } from '../src/relay';
import type { Connection } from '../src/shared';
import RelaySettings from '../src/ui/relay-settings';
import RelayDialog from '../src/ui/relay-review';

const choices = ['First', 'Second', 'Third'].map((name): Connection =>
  ({ name, id: name, model: 'Text ' + name, kind: 'custom', url: 'https://' + name.toLowerCase() + '.example/v1', keyMask: '••••' }));
const saved: RelayRoute = { enabled: true, order: choices.map(c => relayTarget(c)!), carry: 'balanced' };

it('starts off and displays only saved, distinct, named text choices, with no key hints', () => {
  const commit = vi.fn();
  const inactive = renderToStaticMarkup(<RelaySettings connections={choices} disabled={false} commit={commit}/>);
  expect(inactive).toContain('Provider relay: off');
  expect(inactive).toContain('Carry into the next provider');
  expect(inactive).toContain('summary and last 4');
  expect(inactive).toContain('summary and last 10');
  expect(inactive).toContain('Full · all chat text');
  expect(inactive).not.toContain('••••');
  expect(inactive).toContain('disabled="">Turn on relay');
  const savedHtml = renderToStaticMarkup(<RelaySettings connections={choices} disabled={false} commit={commit} saved={saved}/>);
  expect(savedHtml).toContain('Provider relay: on');
  expect(savedHtml).toContain('https://second.example/v1');
  expect(savedHtml).toContain('Turn off');
  expect(savedHtml).toContain('Remove choice 3');
  const one = renderToStaticMarkup(<RelaySettings connections={[choices[0], { ...choices[1], url: choices[0].url }]}
    disabled={false} commit={commit} saved={saved}/>);
  expect(one).toContain('Save two text connections');
  expect(one).not.toContain('Turn on relay');
  expect(commit).not.toHaveBeenCalled();
});

it('shows the precise service, controlled labels, billing warning and plain untrusted preview before approval', () => {
  const answer = vi.fn();
  const html = renderToStaticMarkup(<RelayDialog review={{ token: 'local-only', chat: 'local-thread', share: {
    from: saved.order[0], to: saved.order[1], reason: 'Busy', continuing: true, carried: 105, full: 656,
    summarized: 6, carry: 'light', system: 'Be helpful.', messages: [
      { role: 'user', text: 'Earlier context' }, { role: 'assistant', text: '<img src="https://untrusted.example">' },
    ] } }} answer={answer}/>);
  expect(html).toContain('Continue this reply');
  expect(html).toContain('Second');
  expect(html).toContain('https://second.example/v1');
  expect(html).toContain('105 of 656 tokens');
  expect(html).toContain('Be helpful.');
  expect(html).toContain('It may cost money');
  expect(html).toContain('&lt;img src=');
  expect(html).not.toMatch(/<img|<a |local-only|local-thread|••••/);
  expect(html.indexOf('Cancel')).toBeLessThan(html.indexOf('Share once'));
  expect(answer).not.toHaveBeenCalled();
});

it('labels the photo count and displays the actual notes without loading anything mentioned in them', () => {
  const answer = vi.fn();
  const html = renderToStaticMarkup(<RelayDialog review={{ token: 'local-only', chat: 'local-thread', share: {
    from: saved.order[0], to: saved.order[1], reason: 'Busy', continuing: false, carried: 2150, full: 2150,
    summarized: 0, carry: 'full', photoCount: 200, system: 'Read only the notes.', messages: [
      { role: 'user', text: 'Sort them.\nphoto 1: Early\nphoto 200: <img src="https://untrusted.example">' },
    ] } }} answer={answer}/>);
  expect(html).toContain('Share numbered notes');
  expect(html).toContain('notes from 200 photos');
  expect(html).toContain('No images, file metadata or earlier chat');
  expect(html).toContain('Check the notes for private details');
  expect(html).toContain('photo 200: &lt;img src=');
  expect(html).not.toMatch(/<img|<a |local-only|local-thread|••••|Full ·/);
  expect(answer).not.toHaveBeenCalled();
});
