// The Phone page while no phone gets through: one click to a code, then what to check.
import assert from 'node:assert/strict';
import { button, launchedHost, stats, visible } from './launch.mjs';

export async function phoneReach(client, page) {
  await launchedHost(client);
  await client.evaluate(({ app }) => app.flowProbe.phoneOff());
  await page.clock.install();
  await page.goto('orbit://app/index.html');
  await button(page, 'Phone').click();
  const calls = async () => (await stats(client)).calls.filter(name => /^phone(?:Settings|Pair|Check|Firewall)$/.test(name));
  await visible(page.getByText(/This also turns on “Let paired phones connect”/));
  await button(page, 'Show pairing code').click();
  await visible(page.getByRole('img', { name: 'Pairing code' }));
  assert.deepEqual(await calls(), ['phoneSettings', 'phonePair'], 'One click turns access on and shows the code');
  assert.equal(await page.getByRole('switch', { name: 'Let paired phones connect' }).isChecked(), true);
  const hint = page.locator('.phone-unreached');
  await page.clock.runFor(20_000);
  assert.equal(await hint.count(), 0, 'A phone gets some time first');
  await page.clock.runFor(6000);
  await visible(hint.getByText(/If your phone can’t connect/));
  await button(page, 'Check the network').click();
  await visible(hint.getByText(/this network is set to Public/));
  assert.deepEqual(await calls(), ['phoneSettings', 'phonePair', 'phoneCheck'], 'Nothing is opened or changed without a click');
  if (process.env.ORBIT_FLOW_SHOTS) await page.screenshot({ path: process.env.ORBIT_FLOW_SHOTS });
  await client.evaluate(({ app }) => app.flowProbe.acceptDemoOffer('DEMO-OFFER'));
  await hint.waitFor({ state: 'detached' });
}
