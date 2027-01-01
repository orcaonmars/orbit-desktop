// The ideas in the first empty chat: a click fills the message box and sends nothing.
import assert from 'node:assert/strict';
import { button, launchedHost, stats, visible } from './launch.mjs';

export async function firstIdeas(client, page) {
  await launchedHost(client);
  await page.goto('orbit://app/index.html');
  await button(page, 'Skip setup').click();
  const ideas = page.locator('.empty-list .empty-row');
  await visible(page.getByRole('heading', { name: 'Try one of these' }));
  assert.equal(await ideas.count(), 4);
  if (process.env.ORBIT_FLOW_SHOTS) await page.screenshot({ path: process.env.ORBIT_FLOW_SHOTS });
  await ideas.filter({ hasText: 'Draw a diagram' }).click();
  await page.keyboard.type('a canal lock');
  assert.equal(await page.locator('textarea').first().inputValue(), 'Draw a diagram that shows how this works:\na canal lock');
  assert.equal((await stats(client)).calls.filter(name => name === 'send' || name === 'create').length, 0, 'Nothing is sent');
}
