import assert from 'node:assert/strict';
import { button, visible } from './launch.mjs';

/** Rests the pointer on controls as a person would and reads what appears. */
export async function tooltips(_client, page) {
  const tip = page.locator('.tooltip');
  const shown = text => page.waitForFunction(wanted => { const tip = document.querySelector('.tooltip:popover-open'); return tip && tip.textContent === wanted; }, text);
  const gone = () => page.waitForFunction(() => !document.querySelector('.tooltip:popover-open'));
  await page.locator('.chat-history-title').first().click();
  await page.locator('.tooltip').waitFor({ state: 'attached' });
  const collapse = button(page, 'Collapse sidebar'), temporary = button(page, 'Temporary chat');
  await visible(collapse);

  // The first one waits half a second. Its text stays off the element meanwhile, so the system draws none of its own.
  await collapse.hover();
  await page.waitForTimeout(250);
  assert.equal(await tip.isVisible(), false, 'Nothing opens while the pointer only passes');
  assert.equal(await collapse.getAttribute('title'), '');
  await shown('Collapse sidebarCtrl+B');
  assert.equal(await tip.locator('kbd').innerText(), 'Ctrl+B');
  const [box, control] = [await tip.boundingBox(), await collapse.boundingBox()];
  assert.ok(box.y >= control.y + control.height && box.x >= 0);

  // Its neighbors follow at once.
  await temporary.hover();
  await page.waitForTimeout(60);
  await shown('Temporary chatCtrl+Shift+T');
  assert.equal(await collapse.getAttribute('title'), 'Collapse sidebar', 'The title comes back when the pointer leaves');

  // A control that is switched off still says what it is.
  const send = button(page, 'Send message');
  assert.equal(await send.isDisabled(), true);
  const spot = await send.boundingBox();
  await page.mouse.move(spot.x + spot.width / 2, spot.y + spot.height / 2);
  await shown('Send message');
  const held = await tip.boundingBox();
  assert.ok(held.y + held.height <= await page.evaluate(() => innerHeight) && (held.y >= spot.y + spot.height || held.y + held.height <= spot.y), 'It stays in the window and off the control');

  // A press hides it. A name that fits has none.
  await page.keyboard.press('Shift');
  await gone();
  await page.waitForTimeout(400);
  await page.locator('.chat-history-title').first().hover();
  await page.waitForTimeout(700);
  assert.equal(await tip.isVisible(), false, 'A chat title that fits is not repeated');

  // The keyboard gets the same tooltips.
  await page.mouse.move(640, 300);
  await page.locator('.sidebar .new-chat').focus();
  await page.keyboard.press('Shift+Tab');
  await shown('Collapse sidebarCtrl+B');
}
