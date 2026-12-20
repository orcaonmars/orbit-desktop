const assert = require('node:assert/strict');

const title = 'Observatory reading log';
const size = 1000;
const windowSize = 60;
const id = number => 'observation-' + number;

function longChat() {
  return {
    id: 'observatory', title, updated: 1, mode: 'chat', steps: [],
    messages: Array.from({ length: size }, (_, index) => {
      const number = index + 1;
      return number % 2
        ? { id: id(number), role: 'user', text: `Observation ${number}: Where are the night-sky notes?` }
        : { id: id(number), role: 'assistant', status: 'done',
          text: `Observation ${number}: The notes are in the **north gallery**.\n\nThe map is next to the telescope.` };
    }),
  };
}

async function verifyLongChat(client, page) {
  // Measure layout and rendering work, not the theme's scroll animation duration.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const thread = page.getByRole('button', { name: title, exact: true });
  await thread.focus();
  const opened = await page.evaluate(() => performance.now());
  await page.keyboard.press('Enter');
  const log = page.getByRole('log', { name: 'Messages', exact: true });
  const pane = page.locator('.thread.scroll').filter({ has: log });
  const rows = log.getByRole('article');
  const latest = log.locator(`[data-message-id="${id(size)}"]`);
  await latest.waitFor({ state: 'visible' });
  const openMs = await page.evaluate(start => performance.now() - start, opened);
  assert.equal(await rows.count(), windowSize, 'Opening a long chat must not mount its whole history');
  assert.equal(await rows.first().getAttribute('data-message-id'), id(size - windowSize + 1));
  assert.match(await latest.innerText(), /Observation 1000:/);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await log.locator('[data-formatting]').first().waitFor({ state: 'detached' });

  const composer = page.locator('#message-box');
  const draft = 'Unsent note: bring the star chart.';
  await composer.fill(draft);
  assert.equal(await composer.inputValue(), draft, 'The normal composer contains an unsent draft before scrolling');
  await page.waitForFunction(latestId => {
    const viewport = document.querySelector(`[data-message-id="${latestId}"]`)?.closest('.thread.scroll');
    return viewport && Math.abs(viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop) <= 2;
  }, id(size));
  assert.equal(await rows.count(), windowSize, 'Typing a draft does not load older history');

  const edge = await pane.evaluate(element => {
    const row = element.querySelector('[data-message-id]');
    const reference = row.getBoundingClientRect().top - element.getBoundingClientRect().top + element.scrollTop;
    const gap = element.scrollHeight - element.clientHeight - element.scrollTop;
    const started = performance.now();
    element.scrollTop = 0;
    return { reference, gap, started };
  });
  assert.ok(edge.gap <= 2, 'A reopened chat first shows its latest message');
  await rows.nth(windowSize * 2 - 1).waitFor({ state: 'visible' });
  const olderMs = await page.evaluate(start => performance.now() - start, edge.started);
  assert.equal(await rows.count(), windowSize * 2, 'One top crossing prepends one page');
  assert.equal(await rows.first().getAttribute('data-message-id'), id(size - 2 * windowSize + 1));
  const anchored = await pane.evaluate((element, selector) =>
    element.querySelector(selector).getBoundingClientRect().top - element.getBoundingClientRect().top,
  `[data-message-id="${id(size - windowSize + 1)}"]`);
  assert.ok(Math.abs(anchored - edge.reference) <= 2, 'Prepending older history must preserve the reader’s position');
  assert.equal(await composer.inputValue(), draft, 'Prepending older history preserves the exact draft');

  const jump = page.getByRole('button', { name: 'Jump to latest message', exact: true });
  await jump.focus();
  await page.keyboard.press('Enter');
  await jump.waitFor({ state: 'hidden' });
  assert.ok(await latest.evaluate(row => row === document.activeElement), 'Keyboard jump focuses the latest reply');
  const gap = await pane.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop);
  assert.ok(gap <= 2, 'The latest reply is visible again');
  assert.equal(await rows.count(), windowSize * 2, 'Jumping to latest does not load more history');
  assert.equal(await composer.inputValue(), draft, 'Keyboard Jump to latest preserves the exact draft');
  const { calls } = await client.evaluate(({ app }) => app.flowProbe.stats());
  assert.ok(!calls.includes('send'), 'Reading old messages never sends a new one');

  // Record a baseline for comparing runs. CI assertions above bound work without a hardware-specific timing gate.
  console.log(`1,000-message desktop chat: first page ${openMs.toFixed(1)} ms, prepend ${olderMs.toFixed(1)} ms`);
}

module.exports = { longChat, verifyLongChat };
