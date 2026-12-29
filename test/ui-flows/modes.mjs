import assert from 'node:assert/strict';
import { stats, visible } from './launch.mjs';

/** The mode and permission chips, used as a person would with the pointer and with keys. */
export async function modes(client, page) {
  const chat = name => page.locator('.chat-history-title').filter({ hasText: name });
  const mode = page.locator('.mode-chip'), access = page.locator('.access-chip'), box = page.locator('#message-box');
  const row = name => page.locator('.mode-menu[open] .flyout button').filter({ hasText: name });
  const calls = async () => (await stats(client)).chips ?? [];
  const reads = (chip, text) => visible(chip.filter({ hasText: text }));

  // A task with a folder has both chips. Shift+Tab goes back and forth between Plan and Act and keeps the draft.
  await chat('Harbor survey').click();
  await reads(mode, 'Plan');
  await reads(access, 'Ask first');
  await page.getByRole('button', { name: 'Browse files' }).click();
  await visible(page.getByText('No files to preview. Add a file, then choose Browse files again.'));
  await page.getByRole('button', { name: 'Close preview' }).click();
  await box.fill('@');
  await visible(page.getByText('Check folder access, then type @ again.'));
  await box.fill('');
  await box.fill('@');
  await visible(page.getByText('No match. Check the name or add a file.'));
  await box.fill('');
  await box.fill('@gui');
  await visible(page.locator('.composer-option').filter({ hasText: 'guide.md' }));
  await box.fill('Sort the notes');
  await box.press('Shift+Tab');
  await reads(mode, 'Act');
  await box.press('Shift+Tab');
  await reads(mode, 'Plan');
  assert.equal(await box.inputValue(), 'Sort the notes');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'message-box');

  // The keys open the menu, the numbers pick.
  await page.keyboard.press('Control+Shift+M');
  await visible(row('Reads the folder and writes a plan. Changes nothing.'));
  await page.keyboard.press('3');
  await reads(mode, 'Act');
  assert.equal(await page.locator('.mode-menu[open]').count(), 0);

  // Full access asks first, and Escape or Cancel leaves everything as it was.
  await access.click();
  await row('Auto-edit').click();
  await reads(access, 'Auto-edit');
  for (const leave of ['Escape', 'Cancel']) {
    await access.click();
    await row('Full access').click();
    await visible(page.getByRole('alertdialog'));
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Cancel');
    if (leave === 'Escape') await page.keyboard.press('Escape');
    else await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByRole('alertdialog').waitFor({ state: 'detached' });
    await reads(access, 'Auto-edit');
  }
  assert.deepEqual(await calls(), ['act', 'plan', 'act', 'edit']);
  await access.click();
  await row('Full access').click();
  await page.getByRole('button', { name: 'Allow full access', exact: true }).click();
  await reads(access, 'Full access');
  await access.click();
  await page.keyboard.press('1');
  await reads(access, 'Ask first');
  assert.deepEqual(await calls(), ['act', 'plan', 'act', 'edit', 'full', 'ask']);

  // A chat can't act: the row says why, stays in reach of the keyboard and does nothing.
  await chat('Boat trip').click();
  await reads(mode, 'Chat');
  assert.equal(await access.count(), 0);
  await mode.click();
  await visible(row('Open a folder to use Act'));
  assert.equal(await row('Open a folder to use Act').getAttribute('aria-disabled'), 'true');
  await page.keyboard.press('3');
  await visible(row('Open a folder to use Act'));
  // Shift+Tab in a chat still moves back.
  await page.keyboard.press('Escape');
  await box.focus();
  await box.press('Shift+Tab');
  assert.notEqual(await page.evaluate(() => document.activeElement.id), 'message-box');

  // Going from a used chat to Plan needs a new one, and says so. An empty one takes the typed text along.
  await mode.click();
  await row('Reads the folder').click();
  await visible(page.locator('.toast').filter({ hasText: 'Started a new chat in Plan' }));
  await reads(mode, 'Plan');
  await page.locator('.toast').waitFor({ state: 'detached' });
  await box.fill('Where do we land?');
  await mode.click();
  await row('Answers only').click();
  await reads(mode, 'Chat');
  assert.equal(await box.inputValue(), 'Where do we land?');
  assert.equal(await page.locator('.toast').count(), 0);
}
