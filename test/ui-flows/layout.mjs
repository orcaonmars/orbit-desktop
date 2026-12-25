// Measures the real, rendered layout where a rule in the stylesheet can lose to a later one without anyone noticing.
import assert from 'node:assert/strict';

const wide = { width: 1440, height: 900, zoom: 1 };

async function fleetHasItsOwnWidth(_client, page, show) {
  const width = () => page.evaluate(() => document.querySelector('.settings > .page-inner').getBoundingClientRect().width);
  await show('fleet tasks', wide);
  assert.equal(await width(), 1120, 'Fleet is as wide as its task rows need');
  await show('settings, general', wide);
  assert.equal(await width(), 1040, 'Settings keeps its narrower page');
}

export const layoutChecks = [fleetHasItsOwnWidth];
