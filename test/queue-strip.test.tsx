import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { Queue } from '../src/shared';
import QueueStrip from '../src/ui/queue-strip';

const noop = () => {};
const show = (queue: Queue, now = true) => renderToStaticMarkup(<QueueStrip queue={queue} sendNow={now ? noop : undefined} edit={noop} remove={noop}/>);

it('shows three rows and says how many more wait', () => {
  const html = show({ queued: ['One', 'Two', 'Three', 'Four', 'Five'] });
  expect(html.match(/<li>/g)).toHaveLength(3);
  expect(html).toContain('2 more');
  expect(html).toContain('5 waiting');
  expect(html.match(/Send now/g)).toHaveLength(3);
});
it('marks the one that could not be sent, and offers no Send now while a step waits for approval', () => {
  const html = show({ queued: ['One', 'Two'], queueHeld: 'One' }, false);
  expect(html.match(/Not sent/g)).toHaveLength(1);
  expect(html).not.toContain('Send now');
  expect(html).not.toContain('more');
});
it('offers Send now only on the unsent row until it is resolved', () => {
  const html = show({ queued: ['Failed', 'Next'], queueHeld: 'Failed' });
  const rows = html.split('</li>');
  expect(rows[0]).toContain('Send now');
  expect(rows[1]).toContain('Next');
  expect(rows[1]).toContain('class="queue-send" disabled=""');
  expect(rows[1]).toContain('Remove');
  expect(rows[1]).toContain('Edit');
});
it('shows nothing when nothing waits', () => {
  expect(show({})).not.toContain('<section');
});
it('says what the phone did in the same strip, within the same height', () => {
  const html = renderToStaticMarkup(<QueueStrip queue={{ queued: ['One', 'Two', 'Three', 'Four'], queuedByPhone: ['Two'] }} phone="approved" edit={noop} remove={noop}/>);
  expect(html).toContain('Your phone allowed a step');
  expect(html.match(/<li>/g)).toHaveLength(2);
  expect(html).toContain('2 more');
  expect(html.match(/aria-label="From your phone"/g)).toHaveLength(1);
  expect(renderToStaticMarkup(<QueueStrip queue={{}} phone="plan" edit={noop} remove={noop}/>)).toContain('Your phone accepted the plan');
});
