import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { AppData, Message } from '../src/shared';
import { ComparisonView } from '../src/ui/comparison-view';
import { Library, pairingExpired, pairingExpiredNote } from '../src/ui/library';

const noop = () => {};
const reply: Message = { id: 'm1', role: 'assistant', text: 'First answer', status: 'done' };

function compare(candidate: Parameters<typeof ComparisonView>[0]['candidate']) {
  return renderToStaticMarkup(<ComparisonView original={{ model: 'model-a', reply }} candidate={candidate} keep={noop} keeping={false}
    close={noop} save={noop} canvas={noop} stop={noop}/>);
}

it('says when there is nothing to compare yet instead of showing an empty card', () => {
  expect(compare({ model: 'model-b' })).toContain('No reply to compare yet.');
  expect(compare({ model: 'model-b', streaming: true })).not.toContain('No reply to compare yet.');
  expect(compare({ model: 'model-b', reply: { id: '', role: 'assistant', text: '', status: 'cancelled' } })).toContain('Stopped');
});

it('shows a comparison failure in plain words with the raw text behind Details', () => {
  const screen = compare({ model: 'model-b', error: 'connect ECONNREFUSED 127.0.0.1:1234' });
  expect(screen).toContain('Nothing answered at model-b. If it runs on this PC, start it, then try again.');
  expect(screen).toContain('<summary>Details</summary><div><code>connect ECONNREFUSED 127.0.0.1:1234</code></div></details>');
  expect(screen).not.toContain('No reply to compare yet.');
});

it('explains an expired pairing code only after one was shown and ran out', () => {
  expect(pairingExpired(false, 1000, 2000)).toBe(true);
  expect(pairingExpired(true, 1000, 2000)).toBe(false);
  expect(pairingExpired(false, 3000, 2000)).toBe(false);
  expect(pairingExpired(false, undefined, 2000)).toBe(false);
  expect(pairingExpiredNote).toBe('That pairing code expired. Choose Show pairing code to get a new one.');
});

it('explains an empty prompt and persona library', () => {
  const data = { prompts: [], personas: [], activePersona: undefined } as unknown as AppData;
  const prompts = renderToStaticMarkup(<Library data={data} update={noop} close={noop} usePrompt={noop}/>);
  expect(prompts).toContain('No saved prompts yet. Write one and choose Save prompt, or import a prompt pack.');
  const personas = renderToStaticMarkup(<Library data={data} update={noop} close={noop} usePrompt={noop} initial="persona"/>);
  expect(personas).toContain('No assistants yet. Copy an assistant code from Pagoda on Android and import it below.');
});
