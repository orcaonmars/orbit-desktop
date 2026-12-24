// Interactive visuals in the real, built app: three that work offline, and one that tries every way out.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { button, stats, visible } from './launch.mjs';

const folder = join('.cache', 'qa-screenshots');
const block = page => page.locator('.visual-block');
const row = (page, title) => page.locator('.sidebar').getByText(title, { exact: true });
async function inside(item) {
  await item.scrollIntoViewIfNeeded();
  await item.locator('iframe').waitFor({ timeout: 15_000 });
  const frame = await (await item.locator('iframe').elementHandle()).contentFrame();
  await frame.waitForFunction(() => location.protocol === 'orbit-preview:' && document.readyState === 'complete');
  return frame;
}
const settle = page => page.waitForTimeout(1200);
/** Moves a slider the way a drag does. */
const slide = (frame, id, value) => frame.evaluate(([id, value]) => { const item = document.getElementById(id); item.value = value; item.dispatchEvent(new Event('input', { bubbles: true })); }, [id, value]);

export async function visuals(client, page) {
  await mkdir(folder, { recursive: true });
  const look = async name => {
    // The test browser sets its own color scheme, which the frames follow.
    await page.emulateMedia({ colorScheme: name });
    await client.evaluate(({ nativeTheme }, name) => { nativeTheme.themeSource = name; }, name);
    await page.evaluate(name => { document.documentElement.dataset.theme = name; }, name);
  };
  // With less motion a visual waits for a press.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await row(page, 'Things to try').click();
  await visible(block(page).first().getByText('This visual may move.'));
  assert.equal(await block(page).locator('iframe').count(), 0);
  await block(page).first().getByRole('button', { name: 'Show visual', exact: true }).click();
  await inside(block(page).first());
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await row(page, 'Ways out').click();
  await row(page, 'Things to try').click();
  await visible(block(page).nth(2));
  assert.equal(await block(page).count(), 3);

  const [atom, orbit, pendulum] = [0, 1, 2].map(n => block(page).nth(n));
  await visible(atom.getByText('A helium atom', { exact: true }));
  const first = await inside(atom);
  await settle(page);
  const before = await first.evaluate(() => window.moved);
  await settle(page);
  assert.ok(await first.evaluate(() => window.moved) > before, 'The atom moves');
  assert.equal(await atom.locator('iframe').getAttribute('sandbox'), 'allow-scripts');

  const second = await inside(orbit);
  await settle(page);
  assert.equal(await second.locator('.katex').count() > 0, true);
  assert.match(await second.locator('#result').innerText(), /1\.0\d AU/);
  assert.ok(await second.evaluate(() => document.documentElement.clientWidth === innerWidth), 'No scrollbar on a visual that fits');
  await slide(second, 'speed', 36);
  assert.match(await second.locator('#shown').innerText(), /36 km\/s/);
  assert.match(await second.locator('#result').innerText(), /1\.8\d AU/);

  const third = await inside(pendulum);
  // A harmless note from the browser is no mistake in the visual.
  await third.evaluate(() => { window.dispatchEvent(new ErrorEvent('error', { message: 'ResizeObserver loop completed with undelivered notifications.' })); });
  await slide(third, 'long', 2);
  assert.match(await third.locator('#shown').innerText(), /2\.0 m, one swing 2\.84 s/);
  await settle(page);
  assert.ok(await third.evaluate(() => Chart.getChart('plot').data.labels.length) > 5);
  for (const name of ['light', 'dark']) {
    await look(name);
    for (const [index, item] of [atom, orbit, pendulum].entries()) {
      await inside(item);
      await settle(page);
      assert.equal(await item.locator('[role=alert]').count(), 0);
      await writeFile(join(folder, 'visual-' + index + '-' + name + '.png'), await item.screenshot());
    }
  }

  // A visual can only offer a message. It is shown word for word, and sent by the owner or not at all.
  const messages = () => page.locator('.user-bubble').count();
  const sent = await messages();
  const fresh = await inside(orbit);
  await fresh.locator('#why').click();
  await visible(orbit.getByText('Why is the orbit an ellipse at 36 km/s?'));
  await writeFile(join(folder, 'visual-ask.png'), await orbit.screenshot());
  assert.equal(await messages(), sent);
  await button(page, 'Don’t send').click();
  await fresh.locator('#why').click();
  await page.waitForTimeout(300);
  assert.equal(await orbit.locator('.visual-ask').count(), 0, 'After a no it can’t ask again');
  await row(page, 'Ways out').click();
  await row(page, 'Things to try').click();
  // A chat scrolls to its end first, which can unload a visual that was just loaded.
  await inside(orbit);
  await settle(page);
  await (await inside(orbit)).locator('#why').click();
  await button(page, 'Send this message').click();
  await visible(page.locator('.user-bubble').getByText('Why is the orbit an ellipse at 30 km/s?'));

  // The network, the app and the rest of the chat are out of reach, and the first thing blocked is reported.
  await row(page, 'Ways out').click();
  await visible(block(page).getByText('Ways out', { exact: true }));
  const bad = await inside(block(page));
  await visible(block(page).getByText(/Blocked: https:\/\/outside\.invalid/));
  const found = await bad.evaluate(() => window.tried);
  for (const [name, outcome] of Object.entries(await found)) assert.equal(outcome, 'blocked', name + ' must stay blocked');
  await bad.evaluate(() => { try { top.location = 'https://outside.invalid/'; } catch { /* The sandbox refuses. */ } location.href = 'https://outside.invalid/'; });
  await page.waitForTimeout(500);
  assert.ok(page.url().startsWith('orbit://app/'));
  assert.equal(await page.evaluate(() => window.hit), undefined);
  // Only the owner's press sends the mistake back.
  await button(page, 'Fix visual').click();
  assert.match(await page.locator('.user-bubble').last().innerText(), /^The visual “Ways out” has a mistake\. .*Blocked: https:/);

  await row(page, 'A task with a visual').click();
  await visible(block(page).getByText('Two boxes', { exact: true }));
  const shown = await inside(block(page));
  assert.equal(await shown.locator('#one').innerText(), 'One');
  await visible(page.locator('.messages').getByText('Couldn’t show a visual'));
  assert.deepEqual((await stats(client)).network, [], 'No request left the app');
}
