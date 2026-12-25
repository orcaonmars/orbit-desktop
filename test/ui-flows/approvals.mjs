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

  // A risky one: 1 only opens the second question, Escape goes back, and a note goes along with the no.
  await open('Clear the build');
  await visible(card.getByText('Can’t be undone'));
  await settle();
  await page.keyboard.press('1');
  await visible(page.getByRole('alertdialog'));
  await page.keyboard.press('Escape');
  await page.getByRole('alertdialog').waitFor({ state: 'detached' });
  assert.equal((await decided()).length, 1);
  await card.locator('.approval-note').fill('Keep the old build');
  await card.locator('.approval-note').press('Enter');
  await visible(page.locator('.receipt').filter({ hasText: 'Didn’t run Remove-Item build -Recurse' }));
  assert.deepEqual((await decided())[1], ['build', false, false, 'Keep the old build']);
}
