import assert from 'node:assert/strict';
import { stats, visible } from './launch.mjs';

/** Answering a request with the keys, and what keeps a stray key from answering it. */
export async function approvals(client, page) {
  const decided = async () => (await stats(client)).decided;
  const card = page.locator('.review-card'), box = page.locator('#message-box');
  const open = async name => {
    await page.locator('.chat-history-title').filter({ hasText: name }).click();
    await visible(card);
  };
  const settle = () => page.waitForTimeout(550);
  const garden = async () => {
    await page.locator('.chat-history-title').filter({ hasText: 'Garden plan' }).click();
    await visible(page.getByRole('link', { name: 'Fern guide', exact: true }));
  };

  // Revealing the proposal must not depend on the accessible name being English.
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('zh-CN');
  await page.getByRole('button', { name: '关闭设置', exact: true }).click();
  await garden();
  await page.evaluate(() => {
    const original = Element.prototype.scrollIntoView;
    window.reviewReveals = [];
    Element.prototype.scrollIntoView = function (options) {
      if (this.matches('.approval') && this.closest('.thread')) window.reviewReveals.push(options);
      return original.call(this, options);
    };
    window.restoreReviewScroll = () => { Element.prototype.scrollIntoView = original; };
  });
  await open('Run the tests');
  await visible(card.getByRole('group', { name: '审核决定', exact: true }));
  await page.waitForFunction(() => window.reviewReveals.some(options =>
    options?.behavior === 'instant' && ['start', 'nearest'].includes(options.block)));
  assert.equal(await page.locator('.composer-zone').evaluate(zone => getComputedStyle(zone, '::before').content), 'none');
  assert.deepEqual(await decided(), []);
  await page.evaluate(() => window.restoreReviewScroll());
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('combobox', { name: '语言', exact: true }).selectOption('en');
  await page.getByRole('button', { name: 'Close settings', exact: true }).click();
  await garden();

  // The yes has the focus, but an Enter that was on its way doesn't answer.
  await open('Run the tests');
  await visible(card.getByText('Run this command?'));
  await page.waitForFunction(() => document.activeElement?.matches('.approval-actions .primary'));
  await page.keyboard.press('Enter');
  assert.deepEqual(await decided(), []);
  await settle();

  // The arrows stop at the ends.
  await page.keyboard.press('ArrowUp');
  assert.equal(await page.evaluate(() => document.activeElement.className), 'primary');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement.className), 'secondary');

  // Text in the message box keeps the keys, and typing a number there writes it.
  await box.fill('');
  await box.press('1');
  assert.equal(await box.inputValue(), '1');
  await visible(card.getByText('Finish or clear your message to answer with the keys'));
  await box.press('Escape');
  assert.equal(await box.inputValue(), '1');
  assert.deepEqual(await decided(), []);
  await box.fill('');

  // Escape closes a menu first. Only the next one is a no.
  await page.locator('.access-chip').click();
  await page.keyboard.press('Escape');
  await page.locator('.mode-menu[open]').waitFor({ state: 'detached' });
  assert.deepEqual(await decided(), []);
  await page.keyboard.press('1');
  await visible(page.locator('.receipt').filter({ hasText: 'Ran npm test once' }));
  assert.deepEqual(await decided(), [['tests', true, false, null]]);

  // 2 allows the exact command for the project. A chip over the chat ends it, and the offer of Auto-edit goes away for good.
  await open('Check the style');
  await visible(card.getByRole('button', { name: 'Allow npm run lint in this project' }));
  await settle();
  await page.keyboard.press('2');
  await visible(page.locator('.receipt').filter({ hasText: 'Allowed npm run lint in this project' }));
  await page.getByRole('button', { name: 'npm run lint allowed. Select to stop allowing it.' }).click();
  await page.locator('.grant-chip').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Not now' }).click();
  await page.locator('.edit-offer').waitFor({ state: 'detached' });
  assert.deepEqual((await decided()).slice(1), [['lint', 'project'], ['removed', 'g'], ['dismissed', 'lint']]);

  // A risky one: 1 only opens the second question, Escape goes back, and a note goes along with the no.
  await open('Clear the build');
  await visible(card.getByText('Can’t be undone'));
  await settle();
  await page.keyboard.press('1');
  await visible(page.getByRole('alertdialog'));
  await page.keyboard.press('Escape');
  await page.getByRole('alertdialog').waitFor({ state: 'detached' });
  assert.equal((await decided()).length, 4);
  await card.locator('.approval-note').fill('Keep the old build');
  await card.locator('.approval-note').press('Enter');
  await visible(page.locator('.receipt').filter({ hasText: 'Didn’t run Remove-Item build -Recurse' }));
  assert.deepEqual((await decided())[4], ['build', false, false, 'Keep the old build']);
}
